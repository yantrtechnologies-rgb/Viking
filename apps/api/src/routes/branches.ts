import { asc } from 'drizzle-orm';
import { Hono } from 'hono';
import { schema, withScope, writeAudit } from '@viking/db';
import { branchSchema } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, parseBody } from '../http.js';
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
