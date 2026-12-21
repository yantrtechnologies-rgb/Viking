import { asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { schema, withScope, writeAudit } from '@viking/db';
import { AppError, branchSchema } from '@viking/domain';
import { z } from 'zod';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';

export const branchRoutes = new Hono<AppEnv>();

branchRoutes.get('/', requirePermission('branch:read'), async (c) => {
  const p = c.get('principal');
  const items = await withScope(c.get('deps').db, scopeOf(p), (tx) =>
    tx.select().from(schema.branch).orderBy(asc(schema.branch.code)),
  );
  return c.json({ items });
});

branchRoutes.post('/', requirePermission('branch:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, branchSchema);
  const row = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const [b] = await tx.insert(schema.branch).values({ tenantId, ...input }).returning();
    const created = assertFound(b, 'Branch');
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'branch.created',
      entity: 'branch',
      entityId: created.id,
      after: input,
    });
    return created;
  });
  return c.json(row, 201);
});

/** Edit a branch: name, address and GSTIN (needed on tax invoices). The code stays fixed. */
branchRoutes.patch('/:id', requirePermission('branch:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, branchSchema.omit({ code: true }).partial().extend({ gstin: branchSchema.shape.gstin.nullable(), version: z.number().int().positive() }));
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [current] = await tx.select().from(schema.branch).where(eq(schema.branch.id, id)).for('update');
    const before = assertFound(current, 'Branch');
    if (before.version !== input.version) throw new AppError('CONFLICT', 'This branch was changed by someone else; reload and try again');
    const { version, ...changes } = input;
    const [b] = await tx.update(schema.branch).set({ ...changes, updatedAt: new Date(), version: version + 1 }).where(eq(schema.branch.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'branch.updated', entity: 'branch', entityId: id, before, after: changes });
    return b!;
  });
  return c.json(row);
});
