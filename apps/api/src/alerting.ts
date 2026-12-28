/**
 * The minute checker: turns new GPS points into alerts for every active company.
 * Runs inside the VPC (it needs the database); reads positions and trails from DynamoDB.
 */
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { schema, withScope, type Database, type Tx } from '@viking/db';
import {
  DEFAULT_ALERT_SETTINGS,
  FIRST_LOOKBACK_MINUTES,
  FUEL_EVENT_WINDOW_MINUTES,
  analyseFuel,
  evaluateTruck,
  freshMemory,
  hasFeature,
  ALERT_KIND_FEATURE,
  lateDeliveries,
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
/** Stages before the goods reach the customer: a delivery can still be late. */
const LATE_STAGES = ['ASSIGNED', 'TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT'] as const;
/** A trail request covers at most this much (the trail API's own limit is 24 hours). */
const MAX_WINDOW_MS = 6 * 3600_000;

export async function loadAlertSettings(tx: Tx, tenantId: string): Promise<AlertSettings> {
  const [row] = await tx.select().from(schema.alertSettings).where(eq(schema.alertSettings.tenantId, tenantId));
  return row ? { overspeedKmph: row.overspeedKmph, stoppageMinutes: row.stoppageMinutes, noSignalMinutes: row.noSignalMinutes, idlingMinutes: row.idlingMinutes, delayMinutes: row.delayMinutes, unplannedMovement: row.unplannedMovement, fuelDropAlert: row.fuelDropAlert, powerCutAlert: row.powerCutAlert } : DEFAULT_ALERT_SETTINGS;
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
    // Late deliveries are measured against what was promised, so they are checked even for a
    // company whose trucks have sent no position.
    await withScope(deps.db, { tenantId }, async (tx) => {
      const settings = await loadAlertSettings(tx, tenantId);
      if (settings.delayMinutes === null || settings.delayMinutes === undefined) return;
      const pending = await tx
        .select({ tripId: schema.trip.id, vehicleId: schema.trip.vehicleId, stopId: schema.tripStop.id, stopName: schema.tripStop.name, plannedAt: schema.tripStop.plannedAt })
        .from(schema.tripStop)
        .innerJoin(schema.trip, eq(schema.trip.id, schema.tripStop.tripId))
        .where(
          and(
            eq(schema.tripStop.kind, 'DELIVERY'),
            isNotNull(schema.tripStop.plannedAt),
            isNull(schema.tripStop.arrivedAt),
            isNotNull(schema.trip.vehicleId),
            inArray(schema.trip.status, [...LATE_STAGES]),
          ),
        );
      // Running-late alerts are part of the speeding and stop alerts a plan may leave out.
      const [latePlan] = await tx.select({ features: schema.tenant.features }).from(schema.tenant).where(eq(schema.tenant.id, tenantId));
      if (!hasFeature(latePlan?.features, 'DRIVING_ALERTS')) return;
      const late = lateDeliveries(
        pending.map((d) => ({ tripId: d.tripId, stopId: d.stopId, stopName: d.stopName, vehicleId: d.vehicleId!, plannedAt: d.plannedAt!.toISOString() })),
        settings.delayMinutes,
        nowIso,
      );
      if (!late.length) return;
      const inserted = await tx
        .insert(schema.alert)
        .values(late.map((a) => ({ tenantId, kind: a.kind, vehicleId: a.vehicleId, tripId: a.tripId, geofenceId: null, occurredAt: new Date(a.occurredAt), lat: null, lng: null, details: a.details, dedupKey: a.dedupKey })))
        .onConflictDoNothing()
        .returning({ id: schema.alert.id });
      result.alerts += inserted.length;
    });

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
        shape: g.shape,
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
      // A truck may carry a speed limit of its own.
      const ownLimit = new Map(
        (await tx.select({ id: schema.vehicle.id, limit: schema.vehicle.speedLimitKmph, tank: schema.vehicle.fuelTankLitres }).from(schema.vehicle).where(inArray(schema.vehicle.id, vehicleIds))).map((v) => [v.id, v]),
      );
      const [plan] = await tx.select({ features: schema.tenant.features }).from(schema.tenant).where(eq(schema.tenant.id, tenantId));
      const watchFuel = settings.fuelDropAlert !== false && hasFeature(plan?.features, 'FUEL_SENSOR');
      // Assigned counts too: a truck driving to the pickup point is on its trip.
      const assigned = new Set(
        (await tx.select({ vehicleId: schema.trip.vehicleId }).from(schema.trip).where(and(inArray(schema.trip.vehicleId, vehicleIds), eq(schema.trip.status, 'ASSIGNED')))).map((t) => t.vehicleId),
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
        const out = evaluateTruck({ vehicleId: pos.vehicleId, memory, points, fences, settings: ownLimit.get(pos.vehicleId)?.limit ? { ...settings, overspeedKmph: ownLimit.get(pos.vehicleId)!.limit! } : settings, engaged: Boolean(trip) || assigned.has(pos.vehicleId), now: nowIso, onTrip: Boolean(trip && ROAD_STAGES.has(trip.status)), route: trip?.plannedRouteId && ROAD_STAGES.has(trip.status) ? routes.get(trip.plannedRouteId) ?? null : null });
        result.vehicles++;
        // A sudden fall in the tank needs the last half hour, not just the newest minute, so it
        // is read again only for a truck whose new positions carry a fuel reading.
        if (watchFuel && points.some((x) => typeof x.fuelLitres === 'number' || typeof x.fuelLevelPct === 'number')) {
          const since = new Date(now.getTime() - (FUEL_EVENT_WINDOW_MINUTES + 15) * 60_000).toISOString();
          const fuel = analyseFuel(await deps.tracking.trail(tenantId, pos.vehicleId, since, nowIso), ownLimit.get(pos.vehicleId)?.tank);
          for (const d of fuel.drops) {
            // A fall already reported, or the tail of one whose start has slid out of the window.
            if (out.memory.fuelDropUntil && d.at <= out.memory.fuelDropUntil) continue;
            out.memory.fuelDropUntil = d.until;
            out.alerts.push({
              kind: 'FUEL_DROP',
              occurredAt: d.at,
              lat: d.lat,
              lng: d.lng,
              geofenceId: null,
              details: { amount: d.amount, unit: fuel.unit, from: d.from, to: d.to, minutes: Math.max(1, Math.round((Date.parse(d.until) - Date.parse(d.at)) / 60_000)) },
              // The same fall is seen on every run for half an hour: its start time makes it one alert.
              dedupKey: `FUEL_DROP:${pos.vehicleId}:-:${d.at}`,
            });
          }
        }
        // Raise only the kinds of alert the company's plan includes.
        const allowed = out.alerts.filter((a) => !ALERT_KIND_FEATURE[a.kind] || hasFeature(plan?.features, ALERT_KIND_FEATURE[a.kind]!));
        out.alerts.splice(0, out.alerts.length, ...allowed);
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
