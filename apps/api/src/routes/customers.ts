import { and, asc, eq, ilike } from 'drizzle-orm';
import { Hono } from 'hono';
import { schema, withScope, writeAudit } from '@viking/db';
import { AppError, customerSchema, customerUpdateSchema } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

export const customerRoutes = new Hono<AppEnv>();

customerRoutes.get('/', requirePermission('customer:read'), async (c) => {
  const tenantId = tenantOf(c.get('principal'));
  const q = c.req.query('q')?.trim();
  const items = await withScope(c.get('deps').db, scopeOf(c.get('principal')), (tx) =>
    tx
      .select()
      .from(schema.customer)
      .where(q ? ilike(schema.customer.name, `%${q.replace(/[%_\\]/g, '\\$&')}%`) : undefined)
      .orderBy(asc(schema.customer.name))
      .limit(200),
  );
  return c.json({ items });
});

customerRoutes.post('/', requirePermission('customer:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, customerSchema);
  const row = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const [cu] = await tx.insert(schema.customer).values({ tenantId, ...input }).returning();
    const created = assertFound(cu, 'Customer');
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'customer.created',
      entity: 'customer',
      entityId: created.id,
      after: input,
    });
    return created;
  });
  return c.json(row, 201);
});

customerRoutes.get('/:id', requirePermission('customer:read'), async (c) => {
  const tenantId = tenantOf(c.get('principal'));
  const id = idParam(c);
  const [row] = await withScope(c.get('deps').db, scopeOf(c.get('principal')), (tx) =>
    tx.select().from(schema.customer).where(eq(schema.customer.id, id)),
  );
  return c.json(assertFound(row, 'Customer'));
});

customerRoutes.patch('/:id', requirePermission('customer:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { version, ...changes } = await parseBody(c, customerUpdateSchema);
  const row = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const [before] = await tx.select().from(schema.customer).where(eq(schema.customer.id, id));
    assertFound(before, 'Customer');
    const [cu] = await tx
      .update(schema.customer)
      .set({ ...changes, version: version + 1, updatedAt: new Date() })
      .where(and(eq(schema.customer.id, id), eq(schema.customer.version, version)))
      .returning();
    if (!cu) throw new AppError('CONFLICT', 'This customer was changed by someone else; reload and try again');
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'customer.updated',
      entity: 'customer',
      entityId: id,
      before: Object.fromEntries(Object.keys(changes).map((k) => [k, (before as Record<string, unknown>)[k]])),
      after: changes,
    });
    return cu;
  });
  return c.json(row);
});
