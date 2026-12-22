/** Geofences, alert settings and the alert inbox. Alerts themselves are raised by alerting.ts. */
import { and, asc, count, desc, eq, inArray, lt } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { schema, withScope, writeAudit, type Tx } from '@viking/db';
import { AppError, ALERT_KINDS, alertSettingsSchema, describeAlert, geofenceSchema, type AlertKind } from '@viking/domain';
import { loadAlertSettings } from '../alerting.js';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

export const alertRoutes = new Hono<AppEnv>();

// ------------------------------------------------------------------ geofences
alertRoutes.get('/geofences', requirePermission('vehicle:read'), async (c) => {
  const all = c.req.query('include') === 'archived';
  const items = await withScope(c.get('deps').db, scopeOf(c.get('principal')), (tx) =>
    tx
      .select()
      .from(schema.geofence)
      .where(all ? undefined : eq(schema.geofence.active, true))
      .orderBy(asc(schema.geofence.name)),
  );
  return c.json({ items });
});

async function assertCustomer(tx: Tx, customerId: string | null | undefined) {
  if (!customerId) return;
  const [cu] = await tx.select({ id: schema.customer.id }).from(schema.customer).where(eq(schema.customer.id, customerId));
  assertFound(cu, 'Customer');
}

alertRoutes.post('/geofences', requirePermission('geofence:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, geofenceSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    await assertCustomer(tx, input.customerId);
    const [g] = await tx
      .insert(schema.geofence)
      .values({ tenantId, ...input, customerId: input.customerId ?? null, createdBy: p.userId })
      .returning();
    const created = assertFound(g, 'Geofence');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'geofence.created', entity: 'geofence', entityId: created.id, after: input });
    return created;
  });
  return c.json(row, 201);
});

const geofenceUpdateSchema = geofenceSchema.extend({ version: z.number().int().positive() });

alertRoutes.put('/geofences/:id', requirePermission('geofence:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { version, ...input } = await parseBody(c, geofenceUpdateSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [before] = await tx.select().from(schema.geofence).where(eq(schema.geofence.id, id));
    assertFound(before, 'Geofence');
    await assertCustomer(tx, input.customerId);
    const [g] = await tx
      .update(schema.geofence)
      .set({ ...input, customerId: input.customerId ?? null, version: version + 1, updatedAt: new Date() })
      .where(and(eq(schema.geofence.id, id), eq(schema.geofence.version, version)))
      .returning();
    if (!g) throw new AppError('CONFLICT', 'This geofence was changed by someone else; reload and try again');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'geofence.updated', entity: 'geofence', entityId: id, after: input });
    return g;
  });
  return c.json(row);
});

alertRoutes.post('/geofences/:id/active', requirePermission('geofence:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { active } = await parseBody(c, z.object({ active: z.boolean() }));
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [g] = await tx
      .update(schema.geofence)
      .set({ active, updatedAt: new Date() })
      .where(eq(schema.geofence.id, id))
      .returning();
    const updated = assertFound(g, 'Geofence');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: active ? 'geofence.restored' : 'geofence.archived', entity: 'geofence', entityId: id });
    return updated;
  });
  return c.json(row);
});

// ------------------------------------------------------------------ settings
alertRoutes.get('/alert-settings', requirePermission('alert:read'), async (c) => {
  const p = c.get('principal');
  const settings = await withScope(c.get('deps').db, scopeOf(p), (tx) => loadAlertSettings(tx, tenantOf(p)));
  return c.json(settings);
});

alertRoutes.put('/alert-settings', requirePermission('alert:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, alertSettingsSchema);
  await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const before = await loadAlertSettings(tx, tenantId);
    await tx
      .insert(schema.alertSettings)
      .values({ tenantId, ...input, updatedBy: p.userId })
      .onConflictDoUpdate({ target: schema.alertSettings.tenantId, set: { ...input, updatedBy: p.userId, updatedAt: new Date() } });
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'alert_settings.changed', entity: 'alert_settings', entityId: tenantId, before, after: input });
  });
  return c.json(input);
});

// ------------------------------------------------------------------ inbox
const listQuery = z.object({
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'ALL']).default('OPEN'),
  kind: z.enum(ALERT_KINDS).optional(),
  vehicleId: z.uuid().optional(),
  before: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

alertRoutes.get('/alerts', requirePermission('alert:read'), async (c) => {
  const q = listQuery.safeParse(c.req.query());
  if (!q.success) throw new AppError('VALIDATION', 'Check the filters');
  const { status, kind, vehicleId, before, limit } = q.data;
  const out = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const filters = [
      status === 'ALL' ? undefined : eq(schema.alert.status, status),
      kind ? eq(schema.alert.kind, kind) : undefined,
      vehicleId ? eq(schema.alert.vehicleId, vehicleId) : undefined,
      before ? lt(schema.alert.occurredAt, new Date(before)) : undefined,
    ];
    const rows = await tx
      .select({
        alert: schema.alert,
        registrationNo: schema.vehicle.registrationNo,
        tripNo: schema.trip.tripNo,
        geofenceName: schema.geofence.name,
      })
      .from(schema.alert)
      .innerJoin(schema.vehicle, eq(schema.vehicle.id, schema.alert.vehicleId))
      .leftJoin(schema.trip, eq(schema.trip.id, schema.alert.tripId))
      .leftJoin(schema.geofence, eq(schema.geofence.id, schema.alert.geofenceId))
      .where(and(...filters))
      .orderBy(desc(schema.alert.occurredAt))
      .limit(limit);
    const [open] = await tx.select({ n: count() }).from(schema.alert).where(eq(schema.alert.status, 'OPEN'));
    return { rows, open: Number(open?.n ?? 0) };
  });
  return c.json({
    open: out.open,
    items: out.rows.map((r) => ({
      ...r.alert,
      registrationNo: r.registrationNo,
      tripNo: r.tripNo,
      geofenceName: r.geofenceName,
      title: describeAlert(r.alert.kind as AlertKind, r.alert.details as Record<string, unknown>),
    })),
  });
});

const ackSchema = z.object({ ids: z.array(z.uuid()).min(1).max(200), note: z.string().trim().max(500).optional() });

/** Acknowledge one or more alerts, with an optional note on what was done. */
alertRoutes.post('/alerts/acknowledge', requirePermission('alert:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const { ids, note } = await parseBody(c, ackSchema);
  const done = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const rows = await tx
      .update(schema.alert)
      .set({ status: 'ACKNOWLEDGED', acknowledgedBy: p.userId, acknowledgedAt: new Date(), note: note || null })
      .where(and(inArray(schema.alert.id, [...new Set(ids)]), eq(schema.alert.status, 'OPEN')))
      .returning({ id: schema.alert.id });
    if (rows.length) {
      await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'alert.acknowledged', entity: 'alert', entityId: rows[0]!.id, after: { ids: rows.map((r) => r.id), note } });
    }
    return rows.length;
  });
  return c.json({ acknowledged: done });
});
