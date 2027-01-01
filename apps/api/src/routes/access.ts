import { and, asc, desc, eq, inArray, lt } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { enqueueEvent, schema, verifyAuditChain, withScope, writeAudit, type Tx } from '@viking/db';
import {
  AppError,
  FLEET_OWNER_ROLE,
  inviteUserSchema,
  isDriverLogin,
  MFA_PERMISSIONS,
  PERMISSIONS,
  roleSchema,
  setUserRolesSchema,
  type Permission,
} from '@viking/domain';
import { dropLiveConnections, type AppEnv, type Principal } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';
import { relayOutbox } from '../outbox.js';

export const accessRoutes = new Hono<AppEnv>();

/** Nobody can hand out a permission they do not hold themselves (a Company Admin holds them all). */
function assertWithinOwnPermissions(p: Principal, codes: readonly string[]): void {
  const beyond = [...new Set(codes)].filter((code) => !p.permissions.has(code as Permission));
  if (beyond.length) {
    throw new AppError('FORBIDDEN', `You cannot give permissions you do not have yourself: ${beyond.sort().join(', ')}`);
  }
}

async function permissionsOfRoles(tx: Tx, roleIds: string[]): Promise<string[]> {
  if (!roleIds.length) return [];
  const rows = await tx.select({ code: schema.rolePermission.permissionCode }).from(schema.rolePermission).where(inArray(schema.rolePermission.roleId, roleIds));
  return rows.map((r) => r.code);
}

/** Operator staff roles only: the vendor role is granted through /fleet-owners/:id/users. */
async function assertRolesExist(tx: Tx, roleIds: string[], p: Principal): Promise<void> {
  const found = await tx
    .select({ id: schema.role.id, name: schema.role.name })
    .from(schema.role)
    .where(inArray(schema.role.id, roleIds));
  if (found.length !== new Set(roleIds).size) throw new AppError('VALIDATION', 'One or more roles do not exist');
  if (found.some((r) => r.name === FLEET_OWNER_ROLE)) {
    throw new AppError('VALIDATION', 'Fleet owner logins are created from the fleet owner record');
  }
  assertWithinOwnPermissions(p, await permissionsOfRoles(tx, roleIds));
}

async function assertOperatorUser(tx: Tx, userId: string): Promise<void> {
  const [u] = await tx
    .select({ id: schema.appUser.id, fleetOwnerId: schema.appUser.fleetOwnerId })
    .from(schema.appUser)
    .where(eq(schema.appUser.id, userId));
  if (assertFound(u, 'User').fleetOwnerId) {
    throw new AppError('FORBIDDEN', 'Roles of fleet owner logins are fixed');
  }
}

// ------------------------------------------------------------------ permissions and roles
accessRoutes.get('/permissions', requirePermission('role:read'), (c) =>
  c.json({ items: Object.entries(PERMISSIONS).map(([code, description]) => ({ code, description })) }),
);

accessRoutes.get('/roles', requirePermission('role:read'), async (c) => {
  const tenantId = tenantOf(c.get('principal'));
  const items = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const roles = await tx.select().from(schema.role).orderBy(asc(schema.role.name));
    const perms = await tx.select().from(schema.rolePermission);
    return roles.map((r) => ({
      ...r,
      permissions: perms.filter((x) => x.roleId === r.id).map((x) => x.permissionCode).sort(),
    }));
  });
  return c.json({ items });
});

accessRoutes.post('/roles', requirePermission('role:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, roleSchema);
  assertWithinOwnPermissions(p, input.permissions);
  const row = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const [r] = await tx
      .insert(schema.role)
      .values({ tenantId, name: input.name, description: input.description })
      .returning();
    const role = assertFound(r, 'Role');
    if (input.permissions.length) {
      await tx
        .insert(schema.rolePermission)
        .values([...new Set(input.permissions)].map((code) => ({ tenantId, roleId: role.id, permissionCode: code })));
    }
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'role.created', entity: 'role', entityId: role.id, after: input });
    return { ...role, permissions: input.permissions };
  });
  return c.json(row, 201);
});

accessRoutes.put('/roles/:id/permissions', requirePermission('role:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { permissions } = await parseBody(c, roleSchema.pick({ permissions: true }));
  assertWithinOwnPermissions(p, permissions);
  await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const [role] = await tx.select().from(schema.role).where(eq(schema.role.id, id));
    if (assertFound(role, 'Role').isSystem) {
      throw new AppError('FORBIDDEN', 'Built-in roles (Company Admin, Fleet Owner) cannot be changed');
    }
    const before = await tx.select().from(schema.rolePermission).where(eq(schema.rolePermission.roleId, id));
    await tx.delete(schema.rolePermission).where(eq(schema.rolePermission.roleId, id));
    if (permissions.length) {
      await tx
        .insert(schema.rolePermission)
        .values([...new Set(permissions)].map((code) => ({ tenantId, roleId: id, permissionCode: code })));
    }
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'role.permissions_changed',
      entity: 'role',
      entityId: id,
      before: before.map((b) => b.permissionCode).sort(),
      after: [...new Set(permissions)].sort(),
    });
  });
  // Anyone holding this role may have lost the right to see vehicles.
  await dropLiveConnections(c.get('deps'), tenantId);
  return c.body(null, 204);
});

// ------------------------------------------------------------------ users
accessRoutes.get('/users', requirePermission('user:read'), async (c) => {
  const tenantId = tenantOf(c.get('principal'));
  const items = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const users = await tx
      .select({
        id: schema.appUser.id,
        email: schema.appUser.email,
        fullName: schema.appUser.fullName,
        phone: schema.appUser.phone,
        branchId: schema.appUser.branchId,
        employeeCode: schema.appUser.employeeCode,
        status: schema.appUser.status,
      })
      .from(schema.appUser)
      .orderBy(asc(schema.appUser.fullName));
    const links = await tx
      .select({ userId: schema.userRole.userId, role: schema.role.name })
      .from(schema.userRole)
      .innerJoin(schema.role, eq(schema.role.id, schema.userRole.roleId));
    return users.map((u) => ({ ...u, roles: links.filter((l) => l.userId === u.id).map((l) => l.role).sort() }));
  });
  return c.json({ items });
});

accessRoutes.post('/users', requirePermission('user:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, inviteUserSchema);
  if (isDriverLogin(input.email)) throw new AppError('VALIDATION', 'Add drivers and helpers with Add driver: they sign in with an Employee ID and PIN');
  const deps = c.get('deps');
  const row = await withScope(deps.db, scopeOf(c.get('principal')), async (tx) => {
    await assertRolesExist(tx, input.roleIds, p);
    const [u] = await tx
      .insert(schema.appUser)
      .values({ tenantId, email: input.email, fullName: input.fullName, phone: input.phone, branchId: input.branchId })
      .returning();
    const user = assertFound(u, 'User');
    await tx
      .insert(schema.userRole)
      .values([...new Set(input.roleIds)].map((roleId) => ({ tenantId, userId: user.id, roleId })));
    await enqueueEvent(tx, tenantId, 'user.invited', { userId: user.id, email: user.email, fullName: user.fullName, tenantId });
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'user.invited',
      entity: 'app_user',
      entityId: user.id,
      after: { email: user.email, roleIds: input.roleIds },
    });
    return user;
  });
  await relayOutbox(deps, { tenantId }).catch(() => undefined);
  return c.json(row, 201);
});

accessRoutes.put('/users/:id/roles', requirePermission('user:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { roleIds } = await parseBody(c, setUserRolesSchema);
  if (id === p.userId) throw new AppError('FORBIDDEN', 'You cannot change your own roles');
  await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    await assertOperatorUser(tx, id);
    await assertRolesExist(tx, roleIds, p);
    // A PIN login cannot take on roles that need two-step sign-in (money, users).
    const [target] = await tx.select({ employeeCode: schema.appUser.employeeCode }).from(schema.appUser).where(eq(schema.appUser.id, id));
    if (target?.employeeCode) {
      const perms = await tx.select({ code: schema.rolePermission.permissionCode }).from(schema.rolePermission).where(inArray(schema.rolePermission.roleId, roleIds));
      if (perms.some((p) => (MFA_PERMISSIONS as readonly string[]).includes(p.code))) {
        throw new AppError('VALIDATION', 'Drivers and helpers sign in with a PIN, so they cannot have roles that handle money or users');
      }
    }
    await tx.delete(schema.userRole).where(eq(schema.userRole.userId, id));
    await tx.insert(schema.userRole).values([...new Set(roleIds)].map((roleId) => ({ tenantId, userId: id, roleId })));
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'user.roles_changed', entity: 'app_user', entityId: id, after: { roleIds } });
  });
  await dropLiveConnections(c.get('deps'), tenantId, id);
  return c.body(null, 204);
});

accessRoutes.patch('/users/:id/status', requirePermission('user:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { status } = await parseBody(c, z.object({ status: z.enum(['ACTIVE', 'DISABLED']) }));
  if (id === p.userId) throw new AppError('FORBIDDEN', 'You cannot disable yourself');
  await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    // Switching a login off or on is a decision about everything that login can do.
    const held = await tx.select({ roleId: schema.userRole.roleId }).from(schema.userRole).where(eq(schema.userRole.userId, id));
    assertWithinOwnPermissions(p, await permissionsOfRoles(tx, held.map((h) => h.roleId)));
    const [u] = await tx
      .update(schema.appUser)
      .set({ status, updatedAt: new Date() })
      .where(and(eq(schema.appUser.id, id)))
      .returning();
    assertFound(u, 'User');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: `user.${status.toLowerCase()}`, entity: 'app_user', entityId: id, after: { status } });
  });
  if (status === 'DISABLED') await dropLiveConnections(c.get('deps'), tenantId, id);
  return c.body(null, 204);
});

/** Sends the invitation again with a new temporary password (the first one lasts 7 days). */
accessRoutes.post('/users/:id/invite', requirePermission('user:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const deps = c.get('deps');
  await withScope(deps.db, scopeOf(p), async (tx) => {
    const [u] = await tx.select().from(schema.appUser).where(eq(schema.appUser.id, id));
    const user = assertFound(u, 'User');
    if (user.employeeCode) throw new AppError('CONFLICT', 'Drivers sign in with their Employee ID and PIN. Give them a new PIN instead.');
    if (user.status !== 'INVITED') throw new AppError('CONFLICT', 'This person has already signed in. If they forgot their password, they can reset it on the sign-in page.');
    await enqueueEvent(tx, tenantId, 'user.reinvited', { userId: user.id, email: user.email, fullName: user.fullName, tenantId });
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'user.reinvited', entity: 'app_user', entityId: id, after: { email: user.email } });
  });
  await relayOutbox(deps, { tenantId }).catch(() => undefined);
  return c.body(null, 202);
});

// ------------------------------------------------------------------ audit
accessRoutes.get('/audit', requirePermission('audit:read'), async (c) => {
  const tenantId = tenantOf(c.get('principal'));
  const before = z.coerce.number().int().positive().optional().catch(undefined).parse(c.req.query('before'));
  const result = await withScope(c.get('deps').db, scopeOf(c.get('principal')), async (tx) => {
    const items = await tx
      .select()
      .from(schema.auditLog)
      .where(before ? lt(schema.auditLog.id, before) : undefined)
      .orderBy(desc(schema.auditLog.id))
      .limit(100);
    const brokenAt = await verifyAuditChain(tx, tenantId);
    return { items, chainIntact: brokenAt === null, brokenAt };
  });
  return c.json(result);
});
