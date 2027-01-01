import { createHash, randomBytes } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { enqueueEvent, schema, withScope, writeAudit, type Tx } from '@viking/db';
import { AppError, applyMapping, fieldMappingSchema, integrationSchema, integrationUpdateSchema, normaliseIdentifier, PROVIDER_CATALOGUE, SIMULATED_MAPPING } from '@viking/domain';
import { sealSecret } from '@viking/domain/envelope';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requireFeature, requirePermission, scopeOf, tenantHas, tenantOf } from '../middleware.js';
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
    provider: i.provider,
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

integrationRoutes.post('/integrations', requirePermission('integration:write'), requireFeature('GPS_CONNECTIONS'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, integrationSchema);
  const deps = c.get('deps');
  // A fleet owner's connection always feeds only their own trucks.
  const fleetOwnerId = p.fleetOwnerId ?? input.fleetOwnerId ?? null;
  if (p.fleetOwnerId && input.fleetOwnerId && input.fleetOwnerId !== p.fleetOwnerId) {
    throw new AppError('FORBIDDEN', 'You can only connect your own trucks');
  }
  const entry = PROVIDER_CATALOGUE[input.provider];
  // Connections made before the catalogue carry older provider names; new ones must be listed.
  if (!entry) throw new AppError('VALIDATION', 'Choose a provider from the list');
  // A provider may push or be fetched, whichever it offers; only the simulated provider is its own kind.
  if ((entry.kind === 'SIMULATED') !== (input.kind === 'SIMULATED')) throw new AppError('VALIDATION', `${entry.label} does not connect that way`);
  let secretSealed: string | null = null;
  let token: string | null = null;
  if (input.kind === 'SIMULATED') {
    // No outside provider: nothing to call and nothing to authenticate.
  } else if (input.kind === 'PULL_API') {
    if (!deps.sealKey) throw new AppError('VALIDATION', 'Secret storage is not configured');
    secretSealed = sealSecret(input.secret!, deps.sealKey);
  } else {
    token = randomBytes(24).toString('base64url');
  }
  const row = await withScope(deps.db, scopeOf(p), async (tx) => {
    // One GPS provider on most plans; a second and further ones need the plan that includes them.
    if (!(await tenantHas(tx, tenantId, 'MULTI_GPS'))) {
      const [one] = await tx.select({ id: schema.gpsIntegration.id }).from(schema.gpsIntegration).where(eq(schema.gpsIntegration.tenantId, tenantId)).limit(1);
      if (one) throw new AppError('LIMIT_REACHED', 'Your plan includes one GPS connection. Ask Xolnet about a plan with more than one GPS provider.');
    }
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
        mapping: (input.kind === 'SIMULATED' ? SIMULATED_MAPPING : input.mapping) as never,
        pullConfig: (input.kind === 'PULL_API' ? input.pull : null) as never,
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

/** Change a connection's name, field mapping, address or key. A new key replaces the old one; it is never shown again. */
integrationRoutes.put('/integrations/:id', requirePermission('integration:write'), requireFeature('GPS_CONNECTIONS'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, integrationUpdateSchema);
  const deps = c.get('deps');
  const row = await withScope(deps.db, scopeOf(p), async (tx) => {
    const [before] = await tx.select().from(schema.gpsIntegration).where(eq(schema.gpsIntegration.id, id));
    const b = assertFound(before, 'Integration');
    const changes: Partial<typeof schema.gpsIntegration.$inferInsert> = { name: input.name };
    if (b.kind !== 'SIMULATED' && input.mapping) changes.mapping = input.mapping as never;
    if (b.kind === 'PULL_API') {
      if (input.pull) {
        // The stored key is sent to this address. Whoever moves the address must know the key,
        // or the key would go to a host of their choosing.
        const old = (b.pullConfig ?? {}) as { url?: string; authHeader?: string; authPrefix?: string };
        const moved = input.pull.url !== old.url || input.pull.authHeader !== old.authHeader || (input.pull.authPrefix ?? '') !== (old.authPrefix ?? '');
        if (moved && !input.secret) throw new AppError('VALIDATION', 'Enter the provider key again when you change the address or the way the key is sent');
        changes.pullConfig = input.pull as never;
      }
      if (input.secret) {
        if (!deps.sealKey) throw new AppError('VALIDATION', 'Secret storage is not configured');
        changes.secretSealed = sealSecret(input.secret, deps.sealKey);
      }
    }
    const [i] = await tx
      .update(schema.gpsIntegration)
      .set({ ...changes, version: input.version + 1, updatedAt: new Date() })
      .where(and(eq(schema.gpsIntegration.id, id), eq(schema.gpsIntegration.version, input.version)))
      .returning(publicView);
    if (!i) throw new AppError('CONFLICT', 'This connection was changed by someone else; reload and try again');
    await publishIntegration(tx, tenantId, id);
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'integration.updated',
      entity: 'gps_integration',
      entityId: id,
      before: { name: b.name, url: (b.pullConfig as { url?: string } | null)?.url ?? null },
      // The key itself is never written anywhere readable: only that it was replaced.
      after: { name: input.name, url: input.pull?.url ?? (b.pullConfig as { url?: string } | null)?.url ?? null, keyReplaced: Boolean(input.secret && b.kind === 'PULL_API') },
    });
    return i;
  });
  await relayOutbox(deps, { tenantId }).catch(() => undefined);
  return c.json({ integration: row });
});

/** Disconnect: Viking stops collecting from this provider. Positions already stored are kept. */
integrationRoutes.delete('/integrations/:id', requirePermission('integration:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const deps = c.get('deps');
  await withScope(deps.db, scopeOf(p), async (tx) => {
    const [gone] = await tx.delete(schema.gpsIntegration).where(eq(schema.gpsIntegration.id, id)).returning({ name: schema.gpsIntegration.name, provider: schema.gpsIntegration.provider });
    const g = assertFound(gone, 'Integration');
    await enqueueEvent(tx, tenantId, 'integration.deleted', { id, tenantId });
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'integration.deleted', entity: 'gps_integration', entityId: id, before: { name: g.name, provider: g.provider } });
  });
  await relayOutbox(deps, { tenantId }).catch(() => undefined);
  return c.body(null, 204);
});

/**
 * Test now: the fetcher calls the provider on its next round (within a minute), whether or
 * not the connection is paused or waiting after failures, and the result appears in the
 * sync log. A paused connection is tested without storing anything.
 */
integrationRoutes.post('/integrations/:id/test', requirePermission('integration:write'), requireFeature('GPS_CONNECTIONS'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const deps = c.get('deps');
  await withScope(deps.db, scopeOf(p), async (tx) => {
    const [i] = await tx.select({ kind: schema.gpsIntegration.kind }).from(schema.gpsIntegration).where(eq(schema.gpsIntegration.id, id));
    const found = assertFound(i, 'Integration');
    if (found.kind === 'PUSH_WEBHOOK') throw new AppError('VALIDATION', 'This connection receives data from the provider; send a position from their side to test it');
  });
  if (!deps.integrationControl) throw new AppError('NOT_FOUND', 'Connection tests are not configured');
  await deps.integrationControl.requestTest(id);
  return c.json({ requested: true }, 202);
});

/** The last runs of a connection: what arrived, what was stored, and what went wrong. */
integrationRoutes.get('/integrations/:id/sync-log', requirePermission('integration:write'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const deps = c.get('deps');
  await withScope(deps.db, scopeOf(p), async (tx) => {
    const [i] = await tx.select({ id: schema.gpsIntegration.id }).from(schema.gpsIntegration).where(eq(schema.gpsIntegration.id, id));
    assertFound(i, 'Integration');
  });
  return c.json({ items: (await deps.integrationControl?.syncLog(id)) ?? [] });
});

/**
 * What a connection is doing: the trucks whose latest position came from it, and how many
 * times it ran in the last day and the last 14 days. A provider's bill often depends on calls.
 */
integrationRoutes.get('/integrations/:id/usage', requirePermission('integration:write'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const deps = c.get('deps');
  const found = await withScope(deps.db, scopeOf(p), async (tx) => {
    const [i] = await tx.select({ name: schema.gpsIntegration.name, kind: schema.gpsIntegration.kind }).from(schema.gpsIntegration).where(eq(schema.gpsIntegration.id, id));
    const connection = assertFound(i, 'Integration');
    return { connection, vehicles: await tx.select({ id: schema.vehicle.id, registrationNo: schema.vehicle.registrationNo }).from(schema.vehicle) };
  });
  const reg = new Map(found.vehicles.map((v) => [v.id, v.registrationNo]));
  // Positions carry the name of the connection that supplied them.
  const tag = `integration:${found.connection.name}`;
  const trucks = (deps.tracking ? await deps.tracking.positions(tenantOf(p)) : [])
    .filter((x) => x.deviceId === tag && reg.has(x.vehicleId))
    .map((x) => ({ vehicleId: x.vehicleId, registrationNo: reg.get(x.vehicleId)!, lastAt: x.deviceTs }))
    .sort((a, b) => a.registrationNo.localeCompare(b.registrationNo));
  const log = ((await deps.integrationControl?.syncLog(id)) ?? []) as Array<{ at: string; ok?: boolean; received?: number; stored?: number; test?: boolean }>;
  const since = (hours: number) => {
    const from = new Date(Date.now() - hours * 3_600_000).toISOString();
    const runs = log.filter((l) => l.at >= from);
    return { runs: runs.length, failed: runs.filter((l) => !l.ok).length, received: runs.reduce((a, l) => a + (l.received ?? 0), 0), stored: runs.reduce((a, l) => a + (l.stored ?? 0), 0) };
  };
  return c.json({
    trucks,
    last24Hours: since(24),
    last14Days: since(14 * 24),
    /** For a webhook only the notable batches are logged, so its runs are not a count of calls. */
    runsAreCalls: found.connection.kind !== 'PUSH_WEBHOOK',
  });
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
