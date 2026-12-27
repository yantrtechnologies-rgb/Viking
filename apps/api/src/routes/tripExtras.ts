/**
 * Smaller trip features that lean on GPS: a stage offered from where the truck is, the expected
 * time of a delivery, and the GPS distance kept on a trip once it has unloaded.
 */
import { and, asc, desc, eq, gte } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { schema, withScope, writeAudit, type Database } from '@viking/db';
import { AppError, JOURNEY_MAX_DAYS, suggestStage, summariseJourney, type GeofencePurpose } from '@viking/domain';
import type { AppEnv, TrackingStore } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requireFeature, requirePermission, scopeOf, tenantOf } from '../middleware.js';

export const tripExtraRoutes = new Hono<AppEnv>();

/** The next stage, offered from GPS for a person to confirm. Null when GPS has nothing to offer. */
tripExtraRoutes.get('/trips/:id/stage-suggestion', requirePermission('tracking:history'), requireFeature('LOCATION_HISTORY'), async (c) => {
  const p = c.get('principal');
  if (!p.permissions.has('trip:read')) throw new AppError('FORBIDDEN', 'Missing permission trip:read');
  const tripId = idParam(c);
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [t] = await tx.select().from(schema.trip).where(eq(schema.trip.id, tripId));
    const trip = assertFound(t, 'Trip');
    if (!trip.vehicleId || !['ASSIGNED', 'LOADED', 'IN_TRANSIT'].includes(trip.status)) return null;
    const [latest] = await tx
      .select({ at: schema.tripStatusHistory.createdAt })
      .from(schema.tripStatusHistory)
      .where(eq(schema.tripStatusHistory.tripId, tripId))
      .orderBy(desc(schema.tripStatusHistory.id))
      .limit(1);
    if (!latest) return null;
    // A day before the stage began is far enough back to find the place the truck is standing in.
    const visits = await tx
      .select({ geofenceName: schema.geofence.name, purpose: schema.geofence.purpose, enteredAt: schema.geofenceVisit.enteredAt, leftAt: schema.geofenceVisit.leftAt })
      .from(schema.geofenceVisit)
      .innerJoin(schema.geofence, eq(schema.geofence.id, schema.geofenceVisit.geofenceId))
      .where(and(eq(schema.geofenceVisit.vehicleId, trip.vehicleId), gte(schema.geofenceVisit.enteredAt, new Date(latest.at.getTime() - 86_400_000))))
      .orderBy(asc(schema.geofenceVisit.enteredAt));
    const s = suggestStage(
      trip.status,
      latest.at.toISOString(),
      visits.map((v) => ({ geofenceName: v.geofenceName, purpose: v.purpose as GeofencePurpose, enteredAt: v.enteredAt.toISOString(), leftAt: v.leftAt?.toISOString() ?? null })),
    );
    return s ? { ...s, version: trip.version } : null;
  });
  return c.json({ suggestion: out });
});

const expectedSchema = z.object({ plannedAt: z.iso.datetime({ offset: true }).nullable() });
const FINISHED = ['UNLOADED', 'POD_VERIFIED', 'INVOICED', 'PAID', 'CLOSED', 'CANCELLED'];

/** Sets, changes or clears when a delivery is expected, while the trip is still running. */
tripExtraRoutes.put('/trips/:id/stops/:stopId/expected', requirePermission('trip:write'), async (c) => {
  const p = c.get('principal');
  if (p.fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  const tenantId = tenantOf(p);
  const tripId = idParam(c);
  const stopId = z.uuid().safeParse(c.req.param('stopId'));
  if (!stopId.success) throw new AppError('NOT_FOUND', 'Stop not found');
  const { plannedAt } = await parseBody(c, expectedSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [t] = await tx.select({ status: schema.trip.status }).from(schema.trip).where(eq(schema.trip.id, tripId));
    const trip = assertFound(t, 'Trip');
    if (FINISHED.includes(trip.status)) throw new AppError('CONFLICT', 'This trip has finished; its expected times can no longer be changed');
    const [before] = await tx.select().from(schema.tripStop).where(and(eq(schema.tripStop.id, stopId.data), eq(schema.tripStop.tripId, tripId)));
    const stop = assertFound(before, 'Stop');
    if (stop.kind !== 'DELIVERY') throw new AppError('VALIDATION', 'Only a delivery stop has an expected time');
    const [saved] = await tx.update(schema.tripStop).set({ plannedAt: plannedAt ? new Date(plannedAt) : null }).where(eq(schema.tripStop.id, stop.id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'trip.expected_time_changed', entity: 'trip', entityId: tripId, before: { stop: stop.name, plannedAt: stop.plannedAt }, after: { stop: stop.name, plannedAt } });
    return saved;
  });
  return c.json(row);
});

const STARTS = ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT'];

/**
 * Works out the distance and driving time the trip covered by GPS and keeps them on the trip.
 * Called once the goods are unloaded. A trip without positions keeps nothing.
 */
export async function recordGpsDistance(deps: { db: Database; tracking?: TrackingStore }, tenantId: string, tripId: string): Promise<void> {
  if (!deps.tracking) return;
  const found = await withScope(deps.db, { tenantId }, async (tx) => {
    const [t] = await tx.select({ vehicleId: schema.trip.vehicleId, actualEnd: schema.trip.actualEnd }).from(schema.trip).where(eq(schema.trip.id, tripId));
    const history = await tx
      .select({ toStatus: schema.tripStatusHistory.toStatus, at: schema.tripStatusHistory.createdAt })
      .from(schema.tripStatusHistory)
      .where(eq(schema.tripStatusHistory.tripId, tripId))
      .orderBy(asc(schema.tripStatusHistory.createdAt));
    return { trip: t, started: history.find((h) => STARTS.includes(h.toStatus))?.at ?? null };
  });
  if (!found.trip?.vehicleId || !found.started) return;
  const to = (found.trip.actualEnd ?? new Date()).getTime();
  const from = Math.max(found.started.getTime(), to - JOURNEY_MAX_DAYS * 86_400_000);
  const s = summariseJourney(await deps.tracking.trail(tenantId, found.trip.vehicleId, new Date(from).toISOString(), new Date(to).toISOString()));
  if (s.pointsUsed < 2) return;
  await withScope(deps.db, { tenantId }, (tx) =>
    tx.update(schema.trip).set({ gpsKm: s.distanceKm, gpsDrivingMinutes: s.drivingMinutes, gpsComputedAt: new Date() }).where(eq(schema.trip.id, tripId)),
  );
}
