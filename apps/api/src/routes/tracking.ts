import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { enqueueEvent, schema, withScope, writeAudit } from '@viking/db';
import { AppError, DEVICE_OFFLINE_MINUTES_DEFAULT, freshness, LOW_ACCURACY_METRES, MOTION_STATES, motionState, registerDeviceSchema } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { historyFloor, requireFeature, requireOperator, requirePermission, scopeOf, tenantOf } from '../middleware.js';
import { relayOutbox } from '../outbox.js';

export const trackingRoutes = new Hono<AppEnv>();

export const hashDeviceToken = (token: string) => createHash('sha256').update(token).digest('hex');

// ------------------------------------------------------------------ device registry
trackingRoutes.get('/vehicles/:id/devices', requirePermission('vehicle:read'), async (c) => {
  const p = c.get('principal');
  const vehicleId = idParam(c);
  const items = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [v] = await tx.select({ id: schema.vehicle.id }).from(schema.vehicle).where(eq(schema.vehicle.id, vehicleId));
    assertFound(v, 'Vehicle');
    return tx
      .select({
        id: schema.gpsDevice.id,
        deviceId: schema.gpsDevice.deviceId,
        protocol: schema.gpsDevice.protocol,
        label: schema.gpsDevice.label,
        status: schema.gpsDevice.status,
        createdAt: schema.gpsDevice.createdAt,
        retiredAt: schema.gpsDevice.retiredAt,
      })
      .from(schema.gpsDevice)
      .where(eq(schema.gpsDevice.vehicleId, vehicleId))
      .orderBy(desc(schema.gpsDevice.createdAt));
  });
  return c.json({ items });
});

/**
 * Registers a tracker on a truck and returns its secret token once. The registration is
 * copied to DynamoDB through the outbox so the ingestion function (outside the VPC) can
 * authenticate the device without touching PostgreSQL.
 */
trackingRoutes.post('/vehicles/:id/devices', requirePermission('device:write'), async (c) => {
  const p = c.get('principal');
  requireOperator(p);
  const tenantId = tenantOf(p);
  const vehicleId = idParam(c);
  const input = await parseBody(c, registerDeviceSchema);
  const token = randomBytes(24).toString('base64url');
  const deps = c.get('deps');
  const device = await withScope(deps.db, scopeOf(p), async (tx) => {
    const [v] = await tx.select().from(schema.vehicle).where(eq(schema.vehicle.id, vehicleId));
    const vehicle = assertFound(v, 'Vehicle');
    const [d] = await tx
      .insert(schema.gpsDevice)
      .values({ ...input, tenantId, vehicleId, tokenHash: hashDeviceToken(token), createdBy: p.userId })
      .returning();
    const created = assertFound(d, 'Device');
    await enqueueEvent(tx, tenantId, 'device.registered', {
      deviceId: created.deviceId,
      tenantId,
      vehicleId,
      ownerId: vehicle.ownerId,
      registrationNo: vehicle.registrationNo,
      tokenHash: created.tokenHash,
      protocol: created.protocol,
    });
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'device.registered',
      entity: 'gps_device',
      entityId: created.id,
      after: { deviceId: created.deviceId, vehicleId, protocol: created.protocol },
    });
    return created;
  });
  await relayOutbox(deps, { tenantId }).catch(() => undefined);
  const { tokenHash: _omit, ...safe } = device;
  return c.json({ device: safe, token }, 201);
});

trackingRoutes.post('/devices/:id/retire', requirePermission('device:write'), async (c) => {
  const p = c.get('principal');
  requireOperator(p);
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const deps = c.get('deps');
  await withScope(deps.db, scopeOf(p), async (tx) => {
    const [d] = await tx
      .update(schema.gpsDevice)
      .set({ status: 'RETIRED', retiredAt: new Date() })
      .where(and(eq(schema.gpsDevice.id, id), inArray(schema.gpsDevice.status, ['ACTIVE', 'IN_STOCK'])))
      .returning();
    const device = assertFound(d, 'Active device');
    // A tracker that was only ever in stock was never known to the tracking side.
    if (device.vehicleId) await enqueueEvent(tx, tenantId, 'device.retired', { deviceId: device.deviceId, tenantId, vehicleId: device.vehicleId });
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'device.retired', entity: 'gps_device', entityId: id, after: { deviceId: device.deviceId } });
  });
  await relayOutbox(deps, { tenantId }).catch(() => undefined);
  return c.body(null, 204);
});

// ------------------------------------------------------------------ live positions
/** Latest position of every vehicle the caller may see, labelled live / delayed / stale. */
trackingRoutes.get('/tracking/positions', requirePermission('vehicle:read'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const deps = c.get('deps');
  if (!deps.tracking) throw new AppError('NOT_FOUND', 'Tracking is not configured');
  // Vehicles visible to this caller (row-level security also limits fleet owners to their trucks).
  const { vehicles, offlineMinutes } = await withScope(deps.db, scopeOf(p), async (tx) => {
    const [s] = await tx.select({ m: schema.alertSettings.deviceOfflineMinutes }).from(schema.alertSettings);
    return {
      offlineMinutes: s?.m ?? DEVICE_OFFLINE_MINUTES_DEFAULT,
      vehicles: await tx
        .select({ id: schema.vehicle.id, registrationNo: schema.vehicle.registrationNo, status: schema.vehicle.status, vehicleType: schema.vehicle.vehicleType, branchId: schema.vehicle.branchId })
        .from(schema.vehicle),
    };
  });
  const visible = new Map(vehicles.map((v) => [v.id, v]));
  const now = Date.now();
  const items = (await deps.tracking.positions(tenantId))
    .filter((pos) => visible.has(pos.vehicleId))
    .map((pos) => ({
      ...pos,
      ...visible.get(pos.vehicleId)!,
      vehicleId: pos.vehicleId,
      freshness: freshness(pos.deviceTs, now),
      lowAccuracy: pos.accuracy !== null && pos.accuracy > LOW_ACCURACY_METRES,
      motion: motionState(pos, offlineMinutes, now),
    }));
  const located = new Set(items.map((i) => i.vehicleId));
  const unlocated = vehicles.filter((v) => !located.has(v.id) && v.status !== 'INACTIVE');
  // What the fleet is doing right now. Retired trucks are left out of every count.
  const counted = items.filter((i) => i.status !== 'INACTIVE');
  const summary = {
    ...(Object.fromEntries(MOTION_STATES.map((m) => [m, counted.filter((i) => i.motion === m).length])) as Record<(typeof MOTION_STATES)[number], number>),
    NO_POSITION: unlocated.length,
    total: counted.length + unlocated.length,
    offlineMinutes,
  };
  return c.json({ items, unlocated, summary, serverTime: new Date(now).toISOString() });
});

/**
 * Route history for playback, up to 24 hours at a time. Where a truck has been says where its
 * driver has been, so it needs its own right and every look is written to the audit trail.
 */
trackingRoutes.get('/tracking/vehicles/:id/trail', requirePermission('tracking:history'), requireFeature('LOCATION_HISTORY'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const vehicleId = idParam(c);
  const deps = c.get('deps');
  if (!deps.tracking) throw new AppError('NOT_FOUND', 'Tracking is not configured');
  const q = z
    .object({ from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional() })
    .safeParse({ from: c.req.query('from'), to: c.req.query('to') });
  if (!q.success) throw new AppError('VALIDATION', 'from and to must be ISO date-times');
  const to = q.data.to ? new Date(q.data.to) : new Date();
  const from = q.data.from ? new Date(q.data.from) : new Date(to.getTime() - 6 * 3600_000);
  if (from >= to) throw new AppError('VALIDATION', 'from must be before to');
  if (to.getTime() - from.getTime() > 24 * 3600_000) throw new AppError('VALIDATION', 'Ask for at most 24 hours at a time');
  const floor = await historyFloor(deps.db, tenantId);
  if (from < floor.from) throw new AppError('LIMIT_REACHED', `Your plan keeps ${floor.days} days of location history. Ask for a later period, or ask Xolnet to extend it.`);
  await withScope(deps.db, scopeOf(p), async (tx) => {
    const [v] = await tx.select({ id: schema.vehicle.id }).from(schema.vehicle).where(eq(schema.vehicle.id, vehicleId));
    assertFound(v, 'Vehicle');
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'tracking.history_viewed',
      entity: 'vehicle',
      entityId: vehicleId,
      after: { from: from.toISOString(), to: to.toISOString() },
    });
  });
  const points = await deps.tracking.trail(tenantId, vehicleId, from.toISOString(), to.toISOString());
  return c.json({ from: from.toISOString(), to: to.toISOString(), points });
});
