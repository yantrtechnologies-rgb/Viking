import { createHash, randomBytes } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { enqueueEvent, schema, withScope, writeAudit, type Tx } from '@viking/db';
import { AppError, applyMapping, fieldMappingSchema, integrationSchema, normaliseIdentifier } from '@viking/domain';
import { sealSecret } from '@viking/domain/envelope';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';
import { relayOutbox } from '../outbox.js';

export const integrationRoutes = new Hono<AppEnv>();

const publicView = {
  id: schema.gpsIntegration.id,
  name: schema.gpsIntegration.name,
  provider: schema.gpsIntegration.provider,
  kind: schema.gpsIntegration.kind,
  mapping: schema.gpsIntegration.mapping,
  pullConfig: schema.gpsIntegration.pullConfig,
  fleetOwnerId: schema.gpsIntegration.fleetOwnerId,
  status: schema.gpsIntegration.status,
  createdAt: schema.gpsIntegration.createdAt,
  version: schema.gpsIntegration.version,
};

/** The registry copy the ingestion side needs; carries the sealed key and token hash, never plaintext. */
async function publishIntegration(tx: Tx, tenantId: string, id: string) {
  const [row] = await tx.select().from(schema.gpsIntegration).where(eq(schema.gpsIntegration.id, id));
  const i = assertFound(row, 'Integration');
  await enqueueEvent(tx, tenantId, 'integration.upserted', {
    id: i.id,
    tenantId,
    fleetOwnerId: i.fleetOwnerId,
    name: i.name,
    kind: i.kind,
    mapping: i.mapping,
    pullConfig: i.pullConfig,
    secretSealed: i.secretSealed,
    tokenHash: i.tokenHash,
    status: i.status,
  });
}

integrationRoutes.get('/integrations', requirePermission('integration:write'), async (c) => {
  const p = c.get('principal');
  const items = await withScope(c.get('deps').db, scopeOf(p), (tx) =>
    tx.select(publicView).from(schema.gpsIntegration).orderBy(asc(schema.gpsIntegration.name)),
  );
  return c.json({ items });
});

integrationRoutes.post('/integrations', requirePermission('integration:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, integrationSchema);
  const deps = c.get('deps');
  // A fleet owner's connection always feeds only their own trucks.
  const fleetOwnerId = p.fleetOwnerId ?? input.fleetOwnerId ?? null;
  if (p.fleetOwnerId && input.fleetOwnerId && input.fleetOwnerId !== p.fleetOwnerId) {
    throw new AppError('FORBIDDEN', 'You can only connect your own trucks');
  }
  let secretSealed: string | null = null;
  let token: string | null = null;
  if (input.kind === 'PULL_API') {
    if (!deps.sealKey) throw new AppError('VALIDATION', 'Secret storage is not configured');
    secretSealed = sealSecret(input.secret!, deps.sealKey);
  } else {
    token = randomBytes(24).toString('base64url');
  }
  const row = await withScope(deps.db, scopeOf(p), async (tx) => {
    if (fleetOwnerId) {
      const [o] = await tx.select({ id: schema.fleetOwner.id }).from(schema.fleetOwner).where(eq(schema.fleetOwner.id, fleetOwnerId));
      assertFound(o, 'Fleet owner');
    }
    const [i] = await tx
      .insert(schema.gpsIntegration)
      .values({
        tenantId,
        fleetOwnerId,
        name: input.name,
        provider: input.provider,
        kind: input.kind,
        mapping: input.mapping as never,
        pullConfig: (input.pull ?? null) as never,
        secretSealed,
        tokenHash: token ? createHash('sha256').update(token).digest('hex') : null,
        createdBy: p.userId,
      })
      .returning(publicView);
    const created = assertFound(i, 'Integration');
    await publishIntegration(tx, tenantId, created.id);
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'integration.created',
      entity: 'gps_integration',
      entityId: created.id,
      after: { name: input.name, provider: input.provider, kind: input.kind, fleetOwnerId, url: input.pull?.url ?? null },
    });
    return created;
  });
  await relayOutbox(deps, { tenantId }).catch(() => undefined);
  return c.json({ integration: row, token }, 201);
});

integrationRoutes.patch('/integrations/:id/status', requirePermission('integration:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { status } = await parseBody(c, z.object({ status: z.enum(['ACTIVE', 'PAUSED']) }));
  const deps = c.get('deps');
  await withScope(deps.db, scopeOf(p), async (tx) => {
    const [i] = await tx
      .update(schema.gpsIntegration)
      .set({ status, updatedAt: new Date() })
      .where(eq(schema.gpsIntegration.id, id))
      .returning({ id: schema.gpsIntegration.id });
    assertFound(i, 'Integration');
    await publishIntegration(tx, tenantId, id);
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: `integration.${status.toLowerCase()}`, entity: 'gps_integration', entityId: id, after: { status } });
  });
  await relayOutbox(deps, { tenantId }).catch(() => undefined);
  return c.body(null, 204);
});

/** Last poll / push result, kept by the ingestion side. */
integrationRoutes.get('/integrations/:id/health', requirePermission('integration:write'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [i] = await tx.select({ id: schema.gpsIntegration.id }).from(schema.gpsIntegration).where(eq(schema.gpsIntegration.id, id));
    assertFound(i, 'Integration');
  });
  const health = (await c.get('deps').integrationHealth?.(id)) ?? null;
  return c.json({ health });
});

/**
 * Runs a sample payload through a mapping and shows which trucks it would update, so a
 * connection can be checked before any real data flows. Writes nothing.
 */
integrationRoutes.post('/integrations/preview', requirePermission('integration:write'), async (c) => {
  const p = c.get('principal');
  const { mapping, sample } = await parseBody(c, z.object({ mapping: fieldMappingSchema, sample: z.unknown() }));
  const result = applyMapping(sample, mapping);
  const vehicles = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const v = await tx
      .select({ id: schema.vehicle.id, registrationNo: schema.vehicle.registrationNo, chassisNo: schema.vehicle.chassisNo })
      .from(schema.vehicle);
    const d = await tx
      .select({ vehicleId: schema.gpsDevice.vehicleId, deviceId: schema.gpsDevice.deviceId })
      .from(schema.gpsDevice)
      .where(and(eq(schema.gpsDevice.status, 'ACTIVE')));
    return { v, d };
  });
  const index = new Map<string, { id: string; registrationNo: string }>();
  for (const v of vehicles.v) {
    if (mapping.identifierType === 'REGISTRATION') index.set(normaliseIdentifier('REGISTRATION', v.registrationNo), v);
    if (mapping.identifierType === 'CHASSIS' && v.chassisNo) index.set(normaliseIdentifier('CHASSIS', v.chassisNo), v);
  }
  if (mapping.identifierType === 'DEVICE_ID') {
    for (const d of vehicles.d) {
      const v = vehicles.v.find((x) => x.id === d.vehicleId);
      if (v) index.set(d.deviceId, v);
    }
  }
  return c.json({
    positions: result.positions.slice(0, 50).map((pos) => ({
      ...pos,
      time: new Date(pos.point.ts).toISOString(),
      matchedVehicle: index.get(pos.identifier)?.registrationNo ?? null,
    })),
    total: result.positions.length,
    matched: result.positions.filter((pos) => index.has(pos.identifier)).length,
    errors: result.errors.slice(0, 20),
  });
});
