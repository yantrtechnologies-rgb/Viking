import { and, asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { enqueueEvent, schema, setTenant, withScope, writeAudit } from '@viking/db';
import { DEFAULT_ROLES, onboardTenantSchema } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requirePlatformAdmin } from '../middleware.js';
import { relayOutbox } from '../outbox.js';

export const platformRoutes = new Hono<AppEnv>();
platformRoutes.use('*', requirePlatformAdmin);

platformRoutes.get('/tenants', async (c) => {
  const rows = await withScope(c.get('deps').db, { tenantId: null, platformAdmin: true }, (tx) =>
    tx.select().from(schema.tenant).orderBy(asc(schema.tenant.name)),
  );
  return c.json({ items: rows });
});

/**
 * Onboards a transport company in one transaction: tenant, default roles with their
 * permissions, a head-office branch, and the Company Admin user (invited by email
 * through the outbox, which a non-VPC function turns into a Cognito invitation).
 */
platformRoutes.post('/tenants', async (c) => {
  const input = await parseBody(c, onboardTenantSchema);
  const deps = c.get('deps');
  const result = await withScope(deps.db, { tenantId: null, platformAdmin: true }, async (tx) => {
    const [t] = await tx
      .insert(schema.tenant)
      .values({ name: input.name, slug: input.slug, fleetLimit: input.fleetLimit })
      .returning();
    const tenant = assertFound(t, 'Tenant');
    await setTenant(tx, tenant.id);

    let adminRoleId = '';
    for (const r of DEFAULT_ROLES) {
      const [role] = await tx
        .insert(schema.role)
        .values({ tenantId: tenant.id, name: r.name, description: r.description, isSystem: r.isSystem })
        .returning();
      const created = assertFound(role, 'Role');
      if (r.name === 'COMPANY_ADMIN') adminRoleId = created.id;
      if (r.permissions.length) {
        await tx
          .insert(schema.rolePermission)
          .values(r.permissions.map((code) => ({ tenantId: tenant.id, roleId: created.id, permissionCode: code })));
      }
    }

    const [hq] = await tx
      .insert(schema.branch)
      .values({ tenantId: tenant.id, code: 'HQ', name: 'Head office' })
      .returning();
    const [admin] = await tx
      .insert(schema.appUser)
      .values({
        tenantId: tenant.id,
        email: input.admin.email,
        fullName: input.admin.fullName,
        phone: input.admin.phone,
        branchId: hq?.id,
      })
      .returning();
    const adminUser = assertFound(admin, 'User');
    await tx.insert(schema.userRole).values({ tenantId: tenant.id, userId: adminUser.id, roleId: adminRoleId });

    await enqueueEvent(tx, tenant.id, 'user.invited', {
      userId: adminUser.id,
      email: adminUser.email,
      fullName: adminUser.fullName,
      tenantId: tenant.id,
    });
    await writeAudit(tx, {
      tenantId: tenant.id,
      actorUserId: null,
      action: 'tenant.onboarded',
      entity: 'tenant',
      entityId: tenant.id,
      after: { name: tenant.name, slug: tenant.slug, fleetLimit: tenant.fleetLimit, adminEmail: adminUser.email },
    });
    return { tenant, adminUserId: adminUser.id };
  });
  await relayOutbox(deps, { tenantId: result.tenant.id }).catch(() => undefined);
  return c.json(result, 201);
});

/** Re-sends the invitation to the company's administrators who have not signed in yet. */
platformRoutes.post('/tenants/:id/resend-invitations', async (c) => {
  const id = idParam(c);
  const deps = c.get('deps');
  const sent = await withScope(deps.db, { tenantId: null, platformAdmin: true }, async (tx) => {
    const [t] = await tx.select().from(schema.tenant).where(eq(schema.tenant.id, id));
    assertFound(t, 'Tenant');
    await setTenant(tx, id);
    const pending = await tx
      .select({ id: schema.appUser.id, email: schema.appUser.email, fullName: schema.appUser.fullName })
      .from(schema.appUser)
      .innerJoin(schema.userRole, eq(schema.userRole.userId, schema.appUser.id))
      .innerJoin(schema.role, eq(schema.role.id, schema.userRole.roleId))
      .where(and(eq(schema.appUser.status, 'INVITED'), eq(schema.role.name, 'COMPANY_ADMIN')));
    for (const u of pending) {
      await enqueueEvent(tx, id, 'user.reinvited', { userId: u.id, email: u.email, fullName: u.fullName, tenantId: id });
    }
    await writeAudit(tx, { tenantId: id, actorUserId: null, action: 'tenant.invitations_resent', entity: 'tenant', entityId: id, after: { count: pending.length } });
    return pending.map((u) => u.email);
  });
  await relayOutbox(deps, { tenantId: id }).catch(() => undefined);
  return c.json({ sent });
});

const statusSchema = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) });

platformRoutes.patch('/tenants/:id/status', async (c) => {
  const id = idParam(c);
  const { status } = await parseBody(c, statusSchema);
  const row = await withScope(c.get('deps').db, { tenantId: null, platformAdmin: true }, async (tx) => {
    const [t] = await tx
      .update(schema.tenant)
      .set({ status, updatedAt: new Date() })
      .where(eq(schema.tenant.id, id))
      .returning();
    const updated = assertFound(t, 'Tenant');
    await setTenant(tx, id);
    await writeAudit(tx, {
      tenantId: id,
      actorUserId: null,
      action: `tenant.${status === 'ACTIVE' ? 'reactivated' : 'suspended'}`,
      entity: 'tenant',
      entityId: id,
      after: { status },
    });
    return updated;
  });
  return c.json(row);
});
