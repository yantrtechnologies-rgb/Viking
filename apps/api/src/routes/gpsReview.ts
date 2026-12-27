/**
 * GPS figures beside what a trip is billed on: waiting time at loading and unloading, and
 * distance. For review before invoicing; it changes nothing.
 */
import { and, asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { schema, withScope, writeAudit } from '@viking/db';
import { AppError, JOURNEY_MAX_DAYS, distanceCheck, summariseJourney, waitingCheck, type StageSpan } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam } from '../http.js';
import { requireFeature, requirePermission, scopeOf, tenantOf } from '../middleware.js';

export const gpsReviewRoutes = new Hono<AppEnv>();

const STARTS = ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT'];
const ENDS = ['UNLOADED', 'DELIVERED', 'POD_VERIFIED', 'INVOICED', 'CLOSED', 'CANCELLED'];

gpsReviewRoutes.get('/trips/:id/gps-review', requirePermission('tracking:history'), requireFeature('BILLING_CHECK'), async (c) => {
  const p = c.get('principal');
  // Billing is the office's business, as detention is.
  if (!p.permissions.has('invoice:read')) throw new AppError('FORBIDDEN', 'Missing permission invoice:read');
  if (p.fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  const tenantId = tenantOf(p);
  const tripId = idParam(c);
  const deps = c.get('deps');
  const now = new Date();

  const found = await withScope(deps.db, scopeOf(p), async (tx) => {
    const [t] = await tx.select().from(schema.trip).where(eq(schema.trip.id, tripId));
    const trip = assertFound(t, 'Trip');
    const history = await tx
      .select({ toStatus: schema.tripStatusHistory.toStatus, at: schema.tripStatusHistory.createdAt })
      .from(schema.tripStatusHistory)
      .where(eq(schema.tripStatusHistory.tripId, tripId))
      .orderBy(asc(schema.tripStatusHistory.createdAt));
    const visits = await tx
      .select({ geofenceName: schema.geofence.name, enteredAt: schema.geofenceVisit.enteredAt, leftAt: schema.geofenceVisit.leftAt })
      .from(schema.geofenceVisit)
      .innerJoin(schema.geofence, eq(schema.geofence.id, schema.geofenceVisit.geofenceId))
      .where(and(eq(schema.geofenceVisit.tripId, tripId)))
      .orderBy(asc(schema.geofenceVisit.enteredAt));
    const [lane] = trip.rateLaneId ? await tx.select({ basis: schema.rateLane.basis, distanceKm: schema.rateLane.distanceKm }).from(schema.rateLane).where(eq(schema.rateLane.id, trip.rateLaneId)) : [];
    const [route] = trip.plannedRouteId ? await tx.select({ distanceKm: schema.plannedRoute.distanceKm }).from(schema.plannedRoute).where(eq(schema.plannedRoute.id, trip.plannedRouteId)) : [];
    if (trip.vehicleId) await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'tracking.history_viewed', entity: 'trip', entityId: tripId, after: { vehicleId: trip.vehicleId, what: 'billing review' } });
    return { trip, history, visits, lane: lane ?? null, route: route ?? null };
  });

  // The same spans detention is charged on: first arrival to last "loaded" / "unloaded".
  const first = (s: string) => found.history.find((h) => h.toStatus === s)?.at ?? null;
  const last = (s: string) => [...found.history].reverse().find((h) => h.toStatus === s)?.at ?? null;
  const spans: StageSpan[] = [];
  for (const [place, from, to] of [['LOADING', first('TRUCK_ARRIVED'), last('LOADED')], ['UNLOADING', first('ARRIVED'), last('UNLOADED')]] as const) {
    if (from && to && to >= from) spans.push({ place, from: from.toISOString(), to: to.toISOString() });
  }
  const visits = found.visits.map((v) => ({ geofenceName: v.geofenceName, enteredAt: v.enteredAt.toISOString(), leftAt: v.leftAt?.toISOString() ?? null }));

  const started = found.history.find((h) => STARTS.includes(h.toStatus))?.at ?? null;
  const ended = found.history.find((h) => ENDS.includes(h.toStatus))?.at ?? null;
  let gpsKm: number | null = null;
  if (deps.tracking && found.trip.vehicleId && started) {
    const to = ended ? ended.getTime() : now.getTime();
    const from = Math.max(started.getTime(), to - JOURNEY_MAX_DAYS * 86_400_000);
    const points = await deps.tracking.trail(tenantId, found.trip.vehicleId, new Date(from).toISOString(), new Date(to).toISOString());
    const s = summariseJourney(points);
    gpsKm = s.pointsUsed >= 2 ? s.distanceKm : null;
  }

  return c.json({
    waiting: spans.map((s) => waitingCheck(s, visits, now.toISOString())),
    visits,
    distance: distanceCheck({
      billedKm: found.lane?.basis === 'PER_KM' ? found.lane.distanceKm : null,
      plannedKm: found.route?.distanceKm ?? null,
      gpsKm,
      finished: Boolean(ended),
    }),
  });
});
