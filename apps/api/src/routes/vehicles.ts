import { and, asc, count, eq, lte, ne, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { enqueueEvent, schema, withScope, writeAudit } from '@viking/db';
import { AppError, vehicleDocumentSchema, vehicleSchema, vehicleUpdateSchema } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';
import { relayOutbox } from '../outbox.js';
import { publishVehicleIndex } from './devices.js';

export const vehicleRoutes = new Hono<AppEnv>();

vehicleRoutes.get('/', requirePermission('vehicle:read'), async (c) => {
  const tenantId = tenantOf(c.get('principal'));
  const status = c.req.query('status');
  const items = await withScope(c.get('deps').db, scopeOf(c.get('principal')), (tx) =>
    tx
      .select()
      .from(schema.vehicle)
      .where(status ? eq(schema.vehicle.status, status) : undefined)
      .orderBy(asc(schema.vehicle.registrationNo)),
  );
  return c.json({ items });
});

vehicleRoutes.post('/', requirePermission('vehicle:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, vehicleSchema);
  const row = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    // Subscription fleet limit (spec section 3). The tenant row lock serialises concurrent creates.
    const [t] = await tx
      .select({ fleetLimit: schema.tenant.fleetLimit })
      .from(schema.tenant)
      .where(eq(schema.tenant.id, tenantId))
      .for('update');
    const [active] = await tx
      .select({ n: count() })
      .from(schema.vehicle)
      .where(ne(schema.vehicle.status, 'INACTIVE'));
    if (t && active && active.n >= t.fleetLimit) {
      throw new AppError('LIMIT_REACHED', `Your plan allows ${t.fleetLimit} active vehicles`);
    }
    if (input.ownerId) {
      const [owner] = await tx
        .select({ status: schema.fleetOwner.status })
        .from(schema.fleetOwner)
        .where(eq(schema.fleetOwner.id, input.ownerId));
      if (assertFound(owner, 'Fleet owner').status !== 'ACTIVE') {
        throw new AppError('VALIDATION', 'This fleet owner is inactive');
      }
    }
    const [v] = await tx.insert(schema.vehicle).values({ tenantId, ...input }).returning();
    const created = assertFound(v, 'Vehicle');
    // Lets GPS connections match this truck by registration or chassis number.
    await publishVehicleIndex(tx, tenantId, created.id);
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'vehicle.created',
      entity: 'vehicle',
      entityId: created.id,
      after: input,
    });
    return created;
  });
  // So a new truck can be matched by GPS connections straight away.
  await relayOutbox(c.get('deps'), { tenantId }).catch(() => undefined);
  return c.json(row, 201);
});

/** Documents expiring within N days (default 30), for alerts and the dashboard. */
vehicleRoutes.get('/documents/expiring', requirePermission('vehicle:read'), async (c) => {
  const tenantId = tenantOf(c.get('principal'));
  const days = z.coerce.number().int().min(0).max(365).catch(30).parse(c.req.query('days'));
  const until = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const items = await withScope(c.get('deps').db, scopeOf(c.get('principal')), (tx) =>
    tx
      .select({
        documentId: schema.vehicleDocument.id,
        vehicleId: schema.vehicle.id,
        registrationNo: schema.vehicle.registrationNo,
        docType: schema.vehicleDocument.docType,
        validTo: schema.vehicleDocument.validTo,
      })
      .from(schema.vehicleDocument)
      .innerJoin(
        schema.vehicle,
        and(
          eq(schema.vehicle.id, schema.vehicleDocument.vehicleId),
          eq(schema.vehicle.tenantId, schema.vehicleDocument.tenantId),
        ),
      )
      .where(lte(schema.vehicleDocument.validTo, until))
      .orderBy(asc(schema.vehicleDocument.validTo)),
  );
  return c.json({ until, items });
});

vehicleRoutes.get('/:id', requirePermission('vehicle:read'), async (c) => {
  const tenantId = tenantOf(c.get('principal'));
  const id = idParam(c);
  const result = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const [v] = await tx.select().from(schema.vehicle).where(eq(schema.vehicle.id, id));
    const vehicle = assertFound(v, 'Vehicle');
    const documents = await tx
      .select()
      .from(schema.vehicleDocument)
      .where(eq(schema.vehicleDocument.vehicleId, id))
      .orderBy(asc(schema.vehicleDocument.validTo));
    return { ...vehicle, documents };
  });
  return c.json(result);
});

vehicleRoutes.patch('/:id', requirePermission('vehicle:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { version, ...changes } = await parseBody(c, vehicleUpdateSchema);
  if (changes.status === 'INACTIVE' && !p.permissions.has('vehicle:delete')) {
    throw new AppError('FORBIDDEN', 'Missing permission vehicle:delete');
  }
  const row = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const [before] = await tx.select().from(schema.vehicle).where(eq(schema.vehicle.id, id));
    assertFound(before, 'Vehicle');
    if (before!.status === 'INACTIVE' && changes.status && changes.status !== 'INACTIVE') {
      // Bringing a truck back counts against the plan exactly as adding one does.
      const [t] = await tx.select({ fleetLimit: schema.tenant.fleetLimit }).from(schema.tenant).where(eq(schema.tenant.id, tenantId)).for('update');
      const [active] = await tx.select({ n: count() }).from(schema.vehicle).where(ne(schema.vehicle.status, 'INACTIVE'));
      if (t && active && active.n >= t.fleetLimit) {
        throw new AppError('LIMIT_REACHED', `Your plan allows ${t.fleetLimit} active vehicles`);
      }
    }
    const [v] = await tx
      .update(schema.vehicle)
      .set({ ...changes, version: version + 1, updatedAt: new Date() })
      .where(and(eq(schema.vehicle.id, id), eq(schema.vehicle.version, version)))
      .returning();
    if (!v) throw new AppError('CONFLICT', 'This vehicle was changed by someone else; reload and try again');
    if ('chassisNo' in changes || 'ownerId' in changes) {
      // A truck that changes hands needs its new owner's consent: the old one does not carry over.
      if ('ownerId' in changes && changes.ownerId !== before!.ownerId) {
        await tx
          .update(schema.vehicleDataConsent)
          .set({ withdrawnAt: new Date(), withdrawnBy: p.userId, withdrawnReason: 'The truck changed owner' })
          .where(and(eq(schema.vehicleDataConsent.vehicleId, id), isNull(schema.vehicleDataConsent.withdrawnAt)));
      }
      await publishVehicleIndex(tx, tenantId, v.id, before!.chassisNo);
      if ('ownerId' in changes && changes.ownerId !== before!.ownerId) {
        // The tracking side keeps its own copy of who owns the truck, taken when the tracker
        // was fitted. Without this the former owner would go on receiving its live position,
        // and could go on feeding positions for it.
        const fitted = await tx.select().from(schema.gpsDevice).where(and(eq(schema.gpsDevice.vehicleId, id), eq(schema.gpsDevice.status, 'ACTIVE')));
        for (const d of fitted) {
          await enqueueEvent(tx, tenantId, 'device.registered', { deviceId: d.deviceId, tenantId, vehicleId: id, ownerId: v.ownerId, registrationNo: v.registrationNo, tokenHash: d.tokenHash, protocol: d.protocol });
        }
      }
    }
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'vehicle.updated',
      entity: 'vehicle',
      entityId: id,
      before: Object.fromEntries(Object.keys(changes).map((k) => [k, (before as Record<string, unknown>)[k]])),
      after: changes,
    });
    return v;
  });
  await relayOutbox(c.get('deps'), { tenantId }).catch(() => undefined);
  return c.json(row);
});

vehicleRoutes.post('/:id/documents', requirePermission('vehicle:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const vehicleId = idParam(c);
  const input = await parseBody(c, vehicleDocumentSchema);
  const row = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const [v] = await tx.select({ id: schema.vehicle.id }).from(schema.vehicle).where(eq(schema.vehicle.id, vehicleId));
    assertFound(v, 'Vehicle');
    const [d] = await tx.insert(schema.vehicleDocument).values({ tenantId, vehicleId, ...input }).returning();
    const created = assertFound(d, 'Document');
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'vehicle.document_added',
      entity: 'vehicle_document',
      entityId: created.id,
      after: { vehicleId, ...input },
    });
    return created;
  });
  return c.json(row, 201);
});
