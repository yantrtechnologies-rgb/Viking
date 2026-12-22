import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { schema, withScope } from '@viking/db';
import { AppError, gpsBatchSchema, gpsPointSchema, TRACKER_PRIORITY_MINUTES, type GpsPoint } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { scopeOf, tenantOf } from '../middleware.js';

/**
 * GPS from the driver app, for trucks without a working tracker. Only the trip's own crew
 * can send, only while the trip is under way, and only for the truck on that trip. A
 * tracker that reported in the last few minutes wins: phone points are then not used.
 */
export const phoneGpsRoutes = new Hono<AppEnv>();

const SHARING_STAGES = ['ASSIGNED', 'TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING'];

phoneGpsRoutes.post('/trips/:id/positions', async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const tripId = idParam(c);
  const deps = c.get('deps');
  if (!p.permissions.has('trip:progress') || p.fleetOwnerId || !p.userId) throw new AppError('FORBIDDEN', 'Only the trip crew can share their location');
  if (!deps.phoneGps) throw new AppError('NOT_FOUND', 'Phone location is not configured');
  const batch = await parseBody(c, gpsBatchSchema);

  const target = await withScope(deps.db, scopeOf(p), async (tx) => {
    const [t] = await tx.select().from(schema.trip).where(eq(schema.trip.id, tripId));
    const trip = assertFound(t, 'Trip');
    const [crew] = await tx
      .select({ u: schema.tripCrew.userId })
      .from(schema.tripCrew)
      .where(and(eq(schema.tripCrew.tripId, tripId), eq(schema.tripCrew.userId, p.userId!)));
    if (!crew) throw new AppError('NOT_FOUND', 'Trip not found');
    if (!SHARING_STAGES.includes(trip.status) || !trip.vehicleId) return null;
    const [v] = await tx.select({ id: schema.vehicle.id, ownerId: schema.vehicle.ownerId }).from(schema.vehicle).where(eq(schema.vehicle.id, trip.vehicleId));
    return v ? { vehicleId: v.id, ownerId: v.ownerId } : null;
  });
  // Not under way any more: the app stops sending.
  if (!target) return c.json({ sharing: false, reason: 'TRIP_NOT_ACTIVE', stored: 0 });

  const current = (await deps.tracking?.positions(tenantId))?.find((x) => x.vehicleId === target.vehicleId);
  if (current?.source === 'DEVICE' && Date.now() - new Date(current.deviceTs).getTime() < TRACKER_PRIORITY_MINUTES * 60_000) {
    return c.json({ sharing: false, reason: 'TRACKER_ACTIVE', stored: 0 });
  }

  const points: GpsPoint[] = [];
  let invalid = 0;
  for (const raw of batch.points) {
    const r = gpsPointSchema.safeParse(raw);
    if (r.success) points.push(r.data);
    else invalid++;
  }
  const result = points.length ? await deps.phoneGps({ tenantId, vehicleId: target.vehicleId, ownerId: target.ownerId, userId: p.userId }, points) : { stored: 0, duplicates: 0, rejected: 0 };
  return c.json({ sharing: true, ...result, rejected: result.rejected + invalid }, 202);
});
