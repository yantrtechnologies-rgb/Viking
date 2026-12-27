/**
 * The tracker inventory (every registered tracker, with where it is in its life), what is
 * recorded about each tracker, and who agreed that a truck's position may be shared.
 */
import { randomBytes } from 'node:crypto';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { enqueueEvent, schema, withScope, writeAudit, type Tx } from '@viking/db';
import {
  AppError,
  dataConsentSchema,
  dataConsentWithdrawSchema,
  DEVICE_OFFLINE_MINUTES_DEFAULT,
  DEVICE_STALE_MINUTES_DEFAULT,
  deviceDetailsSchema,
  deviceLifecycle,
  deviceThresholdsSchema,
  mayShareVehicleData,
  registerDeviceSchema,
  type DeviceThresholds,
} from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requireOperator, requirePermission, scopeOf, tenantOf } from '../middleware.js';
import { hashDeviceToken } from './tracking.js';
import { relayOutbox } from '../outbox.js';

export const deviceRoutes = new Hono<AppEnv>();

async function thresholds(tx: Tx): Promise<DeviceThresholds> {
  const [s] = await tx
    .select({ deviceStaleMinutes: schema.alertSettings.deviceStaleMinutes, deviceOfflineMinutes: schema.alertSettings.deviceOfflineMinutes })
    .from(schema.alertSettings);
  return s ?? { deviceStaleMinutes: DEVICE_STALE_MINUTES_DEFAULT, deviceOfflineMinutes: DEVICE_OFFLINE_MINUTES_DEFAULT };
}

/** Every tracker the company has registered, newest first, with its truck and when it was last heard. */
deviceRoutes.get('/devices', requirePermission('device:write'), async (c) => {
  const p = c.get('principal');
  requireOperator(p);
  const tenantId = tenantOf(p);
  const deps = c.get('deps');
  const { rows, limits } = await withScope(deps.db, scopeOf(p), async (tx) => ({
    limits: await thresholds(tx),
    rows: await tx
      .select({
        id: schema.gpsDevice.id,
        deviceId: schema.gpsDevice.deviceId,
        protocol: schema.gpsDevice.protocol,
        label: schema.gpsDevice.label,
        status: schema.gpsDevice.status,
        manufacturer: schema.gpsDevice.manufacturer,
        model: schema.gpsDevice.model,
        serialNo: schema.gpsDevice.serialNo,
        firmware: schema.gpsDevice.firmware,
        simProvider: schema.gpsDevice.simProvider,
        simIccid: schema.gpsDevice.simIccid,
        installedOn: schema.gpsDevice.installedOn,
        reportingSeconds: schema.gpsDevice.reportingSeconds,
        createdAt: schema.gpsDevice.createdAt,
        retiredAt: schema.gpsDevice.retiredAt,
        vehicleId: schema.gpsDevice.vehicleId,
        registrationNo: schema.vehicle.registrationNo,
      })
      .from(schema.gpsDevice)
      // A tracker in stock has no truck yet.
      .leftJoin(schema.vehicle, eq(schema.vehicle.id, schema.gpsDevice.vehicleId))
      .orderBy(desc(schema.gpsDevice.createdAt)),
  }));
  const latest = new Map((deps.tracking ? await deps.tracking.positions(tenantId) : []).map((x) => [x.vehicleId, x]));
  const now = Date.now();
  const items = rows.map((d) => {
    const pos = d.vehicleId ? latest.get(d.vehicleId) : undefined;
    // The truck's latest position counts for this tracker only if this tracker sent it.
    const mine = d.status === 'ACTIVE' && pos && pos.deviceId === d.deviceId ? pos : null;
    const lastSeenAt = mine?.deviceTs ?? null;
    return {
      ...d,
      lastSeenAt,
      lastPosition: mine ? { lat: mine.lat, lng: mine.lng } : null,
      lifecycle: deviceLifecycle({ status: d.status, lastSeenAt }, limits, now),
    };
  });
  return c.json({ items, thresholds: limits });
});

/**
 * Records a tracker that is not on a truck yet: bought, on the shelf. It has no token and
 * cannot report until it is fitted.
 */
deviceRoutes.post('/devices', requirePermission('device:write'), async (c) => {
  const p = c.get('principal');
  requireOperator(p);
  const tenantId = tenantOf(p);
  const input = await parseBody(c, registerDeviceSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [same] = await tx
      .select({ id: schema.gpsDevice.id, status: schema.gpsDevice.status })
      .from(schema.gpsDevice)
      .where(and(eq(schema.gpsDevice.deviceId, input.deviceId), inArray(schema.gpsDevice.status, ['IN_STOCK', 'ACTIVE'])));
    if (same) throw new AppError('CONFLICT', same.status === 'ACTIVE' ? 'This tracker is already fitted to a truck' : 'This tracker is already in stock');
    const [d] = await tx.insert(schema.gpsDevice).values({ ...input, tenantId, vehicleId: null, tokenHash: null, status: 'IN_STOCK', createdBy: p.userId }).returning();
    const made = assertFound(d, 'Device');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'device.stocked', entity: 'gps_device', entityId: made.id, after: { deviceId: made.deviceId, protocol: made.protocol } });
    return made;
  });
  const { tokenHash: _omit, ...safe } = row;
  return c.json({ device: safe }, 201);
});

/**
 * Fits a tracker from stock to a truck. This is when it gets its secret token, shown once, and
 * when the tracking side learns about it, exactly as for a tracker registered on a truck.
 */
deviceRoutes.post('/devices/:id/fit', requirePermission('device:write'), async (c) => {
  const p = c.get('principal');
  requireOperator(p);
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { vehicleId } = await parseBody(c, z.object({ vehicleId: z.uuid() }));
  const token = randomBytes(24).toString('base64url');
  const deps = c.get('deps');
  const device = await withScope(deps.db, scopeOf(p), async (tx) => {
    const [v] = await tx.select().from(schema.vehicle).where(eq(schema.vehicle.id, vehicleId));
    const vehicle = assertFound(v, 'Vehicle');
    const [busy] = await tx.select({ id: schema.gpsDevice.id }).from(schema.gpsDevice).where(and(eq(schema.gpsDevice.vehicleId, vehicleId), eq(schema.gpsDevice.status, 'ACTIVE')));
    if (busy) throw new AppError('CONFLICT', `${vehicle.registrationNo} already has a tracker. Retire it first.`);
    const [d] = await tx
      .update(schema.gpsDevice)
      .set({ vehicleId, tokenHash: hashDeviceToken(token), status: 'ACTIVE' })
      .where(and(eq(schema.gpsDevice.id, id), eq(schema.gpsDevice.status, 'IN_STOCK')))
      .returning();
    const fitted = assertFound(d, 'Tracker in stock');
    await enqueueEvent(tx, tenantId, 'device.registered', { deviceId: fitted.deviceId, tenantId, vehicleId, ownerId: vehicle.ownerId, registrationNo: vehicle.registrationNo, tokenHash: fitted.tokenHash, protocol: fitted.protocol });
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'device.fitted', entity: 'gps_device', entityId: id, after: { deviceId: fitted.deviceId, vehicleId } });
    return fitted;
  });
  await relayOutbox(deps, { tenantId }).catch(() => undefined);
  const { tokenHash: _omit, ...safe } = device;
  return c.json({ device: safe, token }, 201);
});

/** What is recorded about a tracker: maker, model, SIM, firmware. Does not change how it reports. */
deviceRoutes.patch('/devices/:id', requirePermission('device:write'), async (c) => {
  const p = c.get('principal');
  requireOperator(p);
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, deviceDetailsSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [d] = await tx.update(schema.gpsDevice).set(input).where(eq(schema.gpsDevice.id, id)).returning();
    const device = assertFound(d, 'Device');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'device.details_updated', entity: 'gps_device', entityId: id, after: input });
    return device;
  });
  const { tokenHash: _omit, ...safe } = row;
  return c.json({ device: safe });
});

deviceRoutes.get('/tracking/device-thresholds', requirePermission('device:write'), async (c) => {
  const p = c.get('principal');
  return c.json(await withScope(c.get('deps').db, scopeOf(p), thresholds));
});

/** How long a tracker may be quiet before it is shown as quiet, then offline. */
deviceRoutes.put('/tracking/device-thresholds', requirePermission('device:write'), async (c) => {
  const p = c.get('principal');
  requireOperator(p);
  const tenantId = tenantOf(p);
  const input = await parseBody(c, deviceThresholdsSchema);
  await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    await tx
      .insert(schema.alertSettings)
      .values({ tenantId, ...input, updatedBy: p.userId })
      .onConflictDoUpdate({ target: schema.alertSettings.tenantId, set: { ...input, updatedBy: p.userId, updatedAt: new Date() } });
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'device.thresholds_updated', entity: 'alert_settings', entityId: tenantId, after: input });
  });
  return c.json(input);
});

// ------------------------------------------------------------------ consent to share a truck's position

/** Tells the ingest side whether a provider connection may feed this truck. */
export async function publishVehicleIndex(tx: Tx, tenantId: string, vehicleId: string, previousChassisNo?: string | null) {
  const [v] = await tx.select().from(schema.vehicle).where(eq(schema.vehicle.id, vehicleId));
  const vehicle = assertFound(v, 'Vehicle');
  const [consent] = await tx
    .select({ id: schema.vehicleDataConsent.id })
    .from(schema.vehicleDataConsent)
    .where(and(eq(schema.vehicleDataConsent.vehicleId, vehicleId), isNull(schema.vehicleDataConsent.withdrawnAt)));
  await enqueueEvent(tx, tenantId, 'vehicle.indexed', {
    tenantId,
    vehicleId,
    ownerId: vehicle.ownerId,
    registrationNo: vehicle.registrationNo,
    chassisNo: vehicle.chassisNo,
    ...(previousChassisNo !== undefined ? { previousChassisNo } : {}),
    consent: mayShareVehicleData(vehicle, Boolean(consent)),
  });
}

deviceRoutes.get('/vehicles/:id/data-consent', requirePermission('integration:write'), async (c) => {
  const p = c.get('principal');
  const vehicleId = idParam(c);
  const out = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [v] = await tx.select({ id: schema.vehicle.id, ownerId: schema.vehicle.ownerId }).from(schema.vehicle).where(eq(schema.vehicle.id, vehicleId));
    const vehicle = assertFound(v, 'Vehicle');
    const history = await tx
      .select({
        id: schema.vehicleDataConsent.id,
        basis: schema.vehicleDataConsent.basis,
        givenByFleetOwner: schema.vehicleDataConsent.givenByFleetOwner,
        givenAt: schema.vehicleDataConsent.givenAt,
        givenByName: schema.appUser.fullName,
        withdrawnAt: schema.vehicleDataConsent.withdrawnAt,
        withdrawnReason: schema.vehicleDataConsent.withdrawnReason,
      })
      .from(schema.vehicleDataConsent)
      .leftJoin(schema.appUser, eq(schema.appUser.id, schema.vehicleDataConsent.givenBy))
      .where(eq(schema.vehicleDataConsent.vehicleId, vehicleId))
      .orderBy(desc(schema.vehicleDataConsent.givenAt));
    const active = history.find((h) => !h.withdrawnAt) ?? null;
    return {
      /** The company's own trucks need nobody else's agreement. */
      needed: vehicle.ownerId !== null,
      sharing: mayShareVehicleData(vehicle, Boolean(active)),
      active,
      history,
    };
  });
  return c.json(out);
});

/** Records that the truck's owner agreed. A fleet owner records their own; the company records how the owner agreed. */
deviceRoutes.post('/vehicles/:id/data-consent', requirePermission('integration:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const vehicleId = idParam(c);
  const input = await parseBody(c, dataConsentSchema);
  const deps = c.get('deps');
  // Consent is a person's act: it is always recorded against a signed-in user of this company.
  const givenBy = p.userId;
  if (!givenBy) throw new AppError('FORBIDDEN', 'Sign in as a user of this company to record consent');
  const row = await withScope(deps.db, scopeOf(p), async (tx) => {
    const [v] = await tx.select({ id: schema.vehicle.id, ownerId: schema.vehicle.ownerId }).from(schema.vehicle).where(eq(schema.vehicle.id, vehicleId));
    const vehicle = assertFound(v, 'Vehicle');
    if (vehicle.ownerId === null) throw new AppError('VALIDATION', 'This truck belongs to the company; no consent is needed');
    const [active] = await tx
      .select({ id: schema.vehicleDataConsent.id })
      .from(schema.vehicleDataConsent)
      .where(and(eq(schema.vehicleDataConsent.vehicleId, vehicleId), isNull(schema.vehicleDataConsent.withdrawnAt)));
    if (active) throw new AppError('CONFLICT', 'Consent is already recorded for this truck');
    const [made] = await tx
      .insert(schema.vehicleDataConsent)
      .values({ tenantId, vehicleId, fleetOwnerId: vehicle.ownerId, givenBy, givenByFleetOwner: Boolean(p.fleetOwnerId), basis: input.basis })
      .returning();
    const consent = assertFound(made, 'Consent');
    await publishVehicleIndex(tx, tenantId, vehicleId);
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'vehicle.data_consent_given',
      entity: 'vehicle',
      entityId: vehicleId,
      after: { basis: input.basis, byFleetOwner: Boolean(p.fleetOwnerId) },
    });
    return consent;
  });
  await relayOutbox(deps, { tenantId }).catch(() => undefined);
  return c.json({ consent: row }, 201);
});

/** Withdraws consent: provider connections stop feeding the truck. Positions already stored are kept. */
deviceRoutes.post('/vehicles/:id/data-consent/withdraw', requirePermission('integration:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const vehicleId = idParam(c);
  const input = await parseBody(c, dataConsentWithdrawSchema);
  const deps = c.get('deps');
  await withScope(deps.db, scopeOf(p), async (tx) => {
    const [v] = await tx.select({ id: schema.vehicle.id }).from(schema.vehicle).where(eq(schema.vehicle.id, vehicleId));
    assertFound(v, 'Vehicle');
    const [gone] = await tx
      .update(schema.vehicleDataConsent)
      .set({ withdrawnAt: new Date(), withdrawnBy: p.userId, withdrawnReason: input.reason })
      .where(and(eq(schema.vehicleDataConsent.vehicleId, vehicleId), isNull(schema.vehicleDataConsent.withdrawnAt)))
      .returning({ id: schema.vehicleDataConsent.id });
    assertFound(gone, 'Consent');
    await publishVehicleIndex(tx, tenantId, vehicleId);
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'vehicle.data_consent_withdrawn', entity: 'vehicle', entityId: vehicleId, after: { reason: input.reason } });
  });
  await relayOutbox(deps, { tenantId }).catch(() => undefined);
  return c.body(null, 204);
});
