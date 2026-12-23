import { and, desc, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { schema, withScope, writeAudit, type Tx } from '@viking/db';
import { AppError, LEAKAGE_STATUSES, leakageDismissSchema, leakagePipeline, leakageRecoverSchema, leakageValidateSchema } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { scanLeakage } from '../leakage.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

/** Revenue protection: money earned but not billed, from identified to recovered. */
export const leakageRoutes = new Hono<AppEnv>();

const noVendors = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('principal').fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  await next();
});
leakageRoutes.use('/leakage', noVendors);
leakageRoutes.use('/leakage/*', noVendors);

leakageRoutes.get('/leakage', requirePermission('leakage:read'), async (c) => {
  const p = c.get('principal');
  const status = c.req.query('status');
  if (status && !(LEAKAGE_STATUSES as readonly string[]).includes(status)) throw new AppError('VALIDATION', 'Unknown status');
  const rows = await withScope(c.get('deps').db, scopeOf(p), (tx) =>
    tx
      .select({ finding: schema.leakageFinding, tripNo: schema.trip.tripNo, customerName: schema.customer.name })
      .from(schema.leakageFinding)
      .leftJoin(schema.trip, and(eq(schema.trip.id, schema.leakageFinding.tripId), eq(schema.trip.tenantId, schema.leakageFinding.tenantId)))
      .leftJoin(schema.customer, and(eq(schema.customer.id, schema.leakageFinding.customerId), eq(schema.customer.tenantId, schema.leakageFinding.tenantId)))
      .orderBy(desc(schema.leakageFinding.amount), desc(schema.leakageFinding.createdAt))
      .limit(2000),
  );
  const all = rows.map((r) => ({ ...r.finding, tripNo: r.tripNo, customerName: r.customerName }));
  return c.json({ pipeline: leakagePipeline(all), items: status ? all.filter((f) => f.status === status) : all });
});

leakageRoutes.post('/leakage/scan', requirePermission('leakage:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  return c.json(await withScope(c.get('deps').db, scopeOf(p), (tx) => scanLeakage(tx, tenantId)));
});

async function open(tx: Tx, id: string, from: readonly string[]) {
  const [found] = await tx.select().from(schema.leakageFinding).where(eq(schema.leakageFinding.id, id)).for('update');
  const before = assertFound(found, 'Finding');
  if (!from.includes(before.status)) {
    throw new AppError('CONFLICT', before.status === 'IDENTIFIED' ? 'Confirm the finding first' : `This finding is already ${before.status.toLowerCase()}`);
  }
  return before;
}
const bump = { version: sql`${schema.leakageFinding.version} + 1` };

leakageRoutes.post('/leakage/:id/validate', requirePermission('leakage:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { note } = await parseBody(c, leakageValidateSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    await open(tx, id, ['IDENTIFIED']);
    const [f] = await tx.update(schema.leakageFinding).set({ status: 'VALIDATED', validatedBy: p.userId, validatedAt: new Date(), validationNote: note || null, ...bump }).where(eq(schema.leakageFinding.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'leakage.validated', entity: 'leakage_finding', entityId: id, after: { note } });
    return f!;
  });
  return c.json(row);
});

leakageRoutes.post('/leakage/:id/recover', requirePermission('leakage:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, leakageRecoverSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    await open(tx, id, ['VALIDATED']);
    const [f] = await tx.update(schema.leakageFinding).set({ status: 'RECOVERED', recoveredAmount: input.amount, recoveredBy: p.userId, recoveredAt: new Date(), recoveryNote: input.note, ...bump }).where(eq(schema.leakageFinding.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'leakage.recovered', entity: 'leakage_finding', entityId: id, after: input });
    return f!;
  });
  return c.json(row);
});

leakageRoutes.post('/leakage/:id/dismiss', requirePermission('leakage:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { reason } = await parseBody(c, leakageDismissSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    await open(tx, id, ['IDENTIFIED', 'VALIDATED']);
    const [f] = await tx.update(schema.leakageFinding).set({ status: 'DISMISSED', dismissedBy: p.userId, dismissedAt: new Date(), dismissReason: reason, ...bump }).where(eq(schema.leakageFinding.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'leakage.dismissed', entity: 'leakage_finding', entityId: id, after: { reason } });
    return f!;
  });
  return c.json(row);
});
