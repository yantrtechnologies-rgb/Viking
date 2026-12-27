/**
 * The minute checker: turns new GPS points into alerts for every active company.
 * Runs inside the VPC (it needs the database); reads positions and trails from DynamoDB.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { schema, withScope, type Database, type Tx } from '@viking/db';
import {
  DEFAULT_ALERT_SETTINGS,
  FIRST_LOOKBACK_MINUTES,
  evaluateTruck,
  freshMemory,
  type AlertSettings,
  type Fence,
  type GeofencePurpose,
  type RouteToFollow,
  type TruckMemory,
} from '@viking/domain';
import type { TrackingStore } from './context.js';

/** Trip stages during which the truck is engaged; alerts are linked to that trip. */
export const ENGAGED_STAGES = ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING'] as const;
/** Stages where the truck should be moving and reporting (silence matters). */
const ROAD_STAGES = new Set(['LOADED', 'IN_TRANSIT']);
/** A trail request covers at most this much (the trail API's own limit is 24 hours). */
const MAX_WINDOW_MS = 6 * 3600_000;

export async function loadAlertSettings(tx: Tx, tenantId: string): Promise<AlertSettings> {
  const [row] = await tx.select().from(schema.alertSettings).where(eq(schema.alertSettings.tenantId, tenantId));
  return row ? { overspeedKmph: row.overspeedKmph, stoppageMinutes: row.stoppageMinutes, noSignalMinutes: row.noSignalMinutes, idlingMinutes: row.idlingMinutes } : DEFAULT_ALERT_SETTINGS;
}

export interface CheckResult {
  tenants: number;
  vehicles: number;
  alerts: number;
}

export async function runAlertCheck(deps: { db: Database; tracking: TrackingStore }, now = new Date()): Promise<CheckResult> {
  const nowIso = now.toISOString();
  const tenants = await withScope(deps.db, { tenantId: null, platformAdmin: true }, (tx) =>
    tx.select({ id: schema.tenant.id }).from(schema.tenant).where(eq(schema.tenant.status, 'ACTIVE')),
  );
  const result: CheckResult = { tenants: tenants.length, vehicles: 0, alerts: 0 };

  for (const { id: tenantId } of tenants) {
    const positions = await deps.tracking.positions(tenantId);
    if (!positions.length) continue;
    await withScope(deps.db, { tenantId }, async (tx) => {
      const settings = await loadAlertSettings(tx, tenantId);
      const fences: Fence[] = (await tx.select().from(schema.geofence).where(eq(schema.geofence.active, true))).map((g) => ({
        id: g.id,
        name: g.name,
        purpose: g.purpose as GeofencePurpose,
        lat: g.lat,
        lng: g.lng,
        radiusMetres: g.radiusMetres,
        alertOnEnter: g.alertOnEnter,
        alertOnExit: g.alertOnExit,
      }));
      const vehicleIds = positions.map((p) => p.vehicleId);
      const trips = await tx
        .select({ id: schema.trip.id, vehicleId: schema.trip.vehicleId, status: schema.trip.status, plannedRouteId: schema.trip.plannedRouteId })
        .from(schema.trip)
        .where(and(inArray(schema.trip.vehicleId, vehicleIds), inArray(schema.trip.status, [...ENGAGED_STAGES])));
      const tripOf = new Map(trips.map((t) => [t.vehicleId, t]));
      // Routes to follow, only for trucks on the road (not while loading or unloading).
      const routeIds = [...new Set(trips.filter((t) => t.plannedRouteId && ROAD_STAGES.has(t.status)).map((t) => t.plannedRouteId!))];
      const routes = new Map<string, RouteToFollow>(
        routeIds.length
          ? (await tx.select().from(schema.plannedRoute).where(inArray(schema.plannedRoute.id, routeIds))).map((r) => [r.id, { id: r.id, name: r.name, line: r.line, corridorMetres: r.corridorMetres }])
          : [],
      );
      const memories = new Map(
        (await tx.select().from(schema.vehicleAlertState).where(inArray(schema.vehicleAlertState.vehicleId, vehicleIds))).map((r) => [r.vehicleId, r.memory as TruckMemory]),
      );

      for (const pos of positions) {
        const memory = memories.get(pos.vehicleId) ?? freshMemory();
        const trip = tripOf.get(pos.vehicleId);
        const hasNew = !memory.lastTs || pos.deviceTs > memory.lastTs;
        let points: Awaited<ReturnType<TrackingStore['trail']>> = [];
        if (hasNew) {
          const fromMs = Math.max(memory.lastTs ? Date.parse(memory.lastTs) : now.getTime() - FIRST_LOOKBACK_MINUTES * 60_000, now.getTime() - MAX_WINDOW_MS);
          points = await deps.tracking.trail(tenantId, pos.vehicleId, new Date(fromMs).toISOString(), nowIso);
          // A truck with no stored trail yet still has its latest position.
          if (!points.length) points = [{ ts: pos.deviceTs, lat: pos.lat, lng: pos.lng, speed: pos.speed, accuracy: pos.accuracy, source: pos.source, ignition: pos.ignition ?? null }];
        }
        const out = evaluateTruck({ vehicleId: pos.vehicleId, memory, points, fences, settings, now: nowIso, onTrip: Boolean(trip && ROAD_STAGES.has(trip.status)), route: trip?.plannedRouteId && ROAD_STAGES.has(trip.status) ? routes.get(trip.plannedRouteId) ?? null : null });
        result.vehicles++;
        if (out.alerts.length) {
          const inserted = await tx
            .insert(schema.alert)
            .values(
              out.alerts.map((a) => ({
                tenantId,
                kind: a.kind,
                vehicleId: pos.vehicleId,
                tripId: trip?.id ?? null,
                geofenceId: a.geofenceId,
                occurredAt: new Date(a.occurredAt),
                lat: a.lat,
                lng: a.lng,
                details: a.details,
                dedupKey: a.dedupKey,
              })),
            )
            .onConflictDoNothing()
            .returning({ id: schema.alert.id });
          result.alerts += inserted.length;
        }
        // Every arrival and departure is kept, whether or not the place raises an alert.
        for (const v of out.visits) {
          if (v.type === 'ENTER') {
            await tx
              .insert(schema.geofenceVisit)
              .values({ tenantId, vehicleId: pos.vehicleId, geofenceId: v.geofenceId, tripId: trip?.id ?? null, enteredAt: new Date(v.at) })
              .onConflictDoNothing();
          } else if (v.enteredAt) {
            const minutes = Math.max(0, Math.round((Date.parse(v.at) - Date.parse(v.enteredAt)) / 60_000));
            await tx
              .update(schema.geofenceVisit)
              .set({ leftAt: new Date(v.at), minutes })
              .where(
                and(
                  eq(schema.geofenceVisit.vehicleId, pos.vehicleId),
                  eq(schema.geofenceVisit.geofenceId, v.geofenceId),
                  eq(schema.geofenceVisit.enteredAt, new Date(v.enteredAt)),
                  isNull(schema.geofenceVisit.leftAt),
                ),
              );
          }
        }
        if (JSON.stringify(out.memory) !== JSON.stringify(memory) || !memories.has(pos.vehicleId)) {
          await tx
            .insert(schema.vehicleAlertState)
            .values({ tenantId, vehicleId: pos.vehicleId, memory: out.memory, updatedAt: now })
            .onConflictDoUpdate({ target: [schema.vehicleAlertState.tenantId, schema.vehicleAlertState.vehicleId], set: { memory: out.memory, updatedAt: now } });
        }
      }
    });
  }
  return result;
}
