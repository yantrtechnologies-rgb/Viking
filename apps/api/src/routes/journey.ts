/**
 * A trip's journey from GPS: how far the truck went, how long it drove and stood, where it
 * stopped, and the line it took beside the planned route. For review only: nothing here
 * changes the trip or any charge.
 */
import { asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { schema, withScope, writeAudit } from '@viking/db';
import { AppError, JOURNEY_MAX_DAYS, hasFeature, analyseFuel, roughEta, summariseJourney, thinTrack } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam } from '../http.js';
import { historyFloor, requireFeature, requirePermission, scopeOf, tenantOf } from '../middleware.js';

export const journeyRoutes = new Hono<AppEnv>();

/** The truck is with the trip from when it reaches the pickup until the goods are off. */
const STARTS = ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT'];
const ENDS = ['UNLOADED', 'DELIVERED', 'POD_VERIFIED', 'INVOICED', 'CLOSED', 'CANCELLED'];

journeyRoutes.get('/trips/:id/journey', requirePermission('tracking:history'), requireFeature('LOCATION_HISTORY'), async (c) => {
  const p = c.get('principal');
  if (!p.permissions.has('trip:read')) throw new AppError('FORBIDDEN', 'Missing permission trip:read');
  const tenantId = tenantOf(p);
  const tripId = idParam(c);
  const deps = c.get('deps');
  if (!deps.tracking) throw new AppError('NOT_FOUND', 'Tracking is not configured');
  const now = Date.now();

  const found = await withScope(deps.db, scopeOf(p), async (tx) => {
    const [t] = await tx.select().from(schema.trip).where(eq(schema.trip.id, tripId));
    const trip = assertFound(t, 'Trip');
    const history = await tx
      .select({ toStatus: schema.tripStatusHistory.toStatus, at: schema.tripStatusHistory.createdAt })
      .from(schema.tripStatusHistory)
      .where(eq(schema.tripStatusHistory.tripId, tripId))
      .orderBy(asc(schema.tripStatusHistory.createdAt));
    const [vehicle] = trip.vehicleId
      ? await tx.select({ id: schema.vehicle.id, registrationNo: schema.vehicle.registrationNo, fuelTankLitres: schema.vehicle.fuelTankLitres }).from(schema.vehicle).where(eq(schema.vehicle.id, trip.vehicleId))
      : [];
    const [route] = trip.plannedRouteId
      ? await tx
          .select({ name: schema.plannedRoute.name, distanceKm: schema.plannedRoute.distanceKm, durationMinutes: schema.plannedRoute.durationMinutes, line: schema.plannedRoute.line })
          .from(schema.plannedRoute)
          .where(eq(schema.plannedRoute.id, trip.plannedRouteId))
      : [];
    const started = history.find((h) => STARTS.includes(h.toStatus))?.at ?? null;
    const ended = history.find((h) => ENDS.includes(h.toStatus))?.at ?? null;
    if (vehicle && started) {
      // Where a truck has been says where its driver has been: every look is on the record.
      await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'tracking.history_viewed', entity: 'trip', entityId: tripId, after: { vehicleId: vehicle.id } });
    }
    const [plan] = await tx.select({ features: schema.tenant.features }).from(schema.tenant).where(eq(schema.tenant.id, tenantId));
    return { trip, vehicle: vehicle ?? null, route: route ?? null, started, ended, fuelIncluded: hasFeature(plan?.features, 'FUEL_SENSOR') };
  });

  const planned = found.route ? { name: found.route.name, distanceKm: found.route.distanceKm, durationMinutes: found.route.durationMinutes, line: found.route.line } : null;
  if (!found.vehicle || !found.started) {
    return c.json({ started: false, ongoing: false, vehicle: found.vehicle, planned, reason: found.vehicle ? 'The truck has not reached the pickup point yet' : 'No truck is assigned yet' });
  }

  const to = found.ended ? found.ended.getTime() : now;
  // A trip left open for weeks is read from its last JOURNEY_MAX_DAYS only.
  const floor = await historyFloor(deps.db, tenantId, now);
  // Not further back than the trip's own start, the longest journey read, or what the plan keeps.
  const from = Math.max(found.started.getTime(), to - JOURNEY_MAX_DAYS * 86_400_000, floor.from.getTime());
  if (from >= to) return c.json({ started: false, ongoing: false, vehicle: found.vehicle, planned, reason: `This trip ended more than ${floor.days} days ago, which is as far back as your plan keeps location history` });
  const points = await deps.tracking.trail(tenantId, found.vehicle.id, new Date(from).toISOString(), new Date(to).toISOString());
  const summary = summariseJourney(points);
  const ongoing = !found.ended;
  const fuel = analyseFuel(points, found.vehicle.fuelTankLitres, summary.distanceKm);
  const track = thinTrack(
    [...points].sort((a, b) => a.ts.localeCompare(b.ts)).filter((x) => x.accuracy === null || x.accuracy <= 200),
    1500,
  ).map((x) => ({ ts: x.ts, lat: x.lat, lng: x.lng, speed: x.speed }));

  return c.json({
    started: true,
    ongoing,
    vehicle: found.vehicle,
    window: { from: new Date(from).toISOString(), to: new Date(to).toISOString(), clipped: from > found.started.getTime() },
    summary,
    /** From the tracker's tank readings; null when it sends none. */
    fuel: fuel.hasData && found.fuelIncluded ? { unit: fuel.unit, usedLitres: fuel.usedLitres, kmPerLitre: fuel.kmPerLitre, fills: fuel.fills.length, filledLitres: fuel.unit === 'LITRES' ? Math.round(fuel.fills.reduce((a, f) => a + f.amount, 0) * 10) / 10 : null, drops: fuel.drops.length } : null,
    track,
    planned,
    /** Positive: the truck drove further than the planned route. Null without a planned route or once the trip is still running. */
    differenceKm: planned && !ongoing ? Math.round((summary.distanceKm - planned.distanceKm) * 10) / 10 : null,
    eta: ongoing && found.trip.status === 'IN_TRANSIT' ? roughEta({ plannedKm: planned?.distanceKm ?? null, travelledKm: summary.distanceKm, averageMovingKmph: summary.averageMovingKmph }, now) : null,
  });
});
