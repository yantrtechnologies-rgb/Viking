import { and, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { enqueueEvent, schema, withScope, writeAudit, type Tx } from '@viking/db';
import { AppError, driverAccountSchema, driverLoginEmail, MFA_PERMISSIONS } from '@viking/domain';
import type { AppEnv, Deps } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requirePermission, scopeOf, tenantOf } from '../middleware.js';
import { relayOutbox } from '../outbox.js';
import { hashPin, newPin } from '../pin.js';

/**
 * Driver and helper logins for the driver app: Employee ID + 6-digit PIN. The office sees
 * the PIN once, when it is created or reset, and hands it to the driver.
 */
export const driverRoutes = new Hono<AppEnv>();

function pinStore(deps: Deps) {
  if (!deps.driverPins) throw new AppError('NOT_FOUND', 'Driver sign-in is not configured');
  return deps.driverPins;
}

async function companyCode(tx: Tx, tenantId: string): Promise<string> {
  const [t] = await tx.select({ slug: schema.tenant.slug }).from(schema.tenant).where(eq(schema.tenant.id, tenantId));
  return assertFound(t, 'Company').slug;
}

const isUniqueViolation = (err: unknown): boolean => {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) if ((e as { code?: string }).code === '23505') return true;
  return false;
};

driverRoutes.post('/drivers', requirePermission('user:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, driverAccountSchema);
  const deps = c.get('deps');
  const pins = pinStore(deps);
  const pin = newPin();
  const result = await withScope(deps.db, scopeOf(p), async (tx) => {
    const code = await companyCode(tx, tenantId);
    const [r] = await tx.select().from(schema.role).where(eq(schema.role.name, input.crewRole));
    const role = r ?? null;
    if (!role) throw new AppError('VALIDATION', `The ${input.crewRole.toLowerCase()} role is missing. Create it under Roles first.`);
    // A PIN is not strong enough for money or user management: those roles need two-step sign-in.
    const perms = await tx.select({ code: schema.rolePermission.permissionCode }).from(schema.rolePermission).where(eq(schema.rolePermission.roleId, role.id));
    if (perms.some((x) => (MFA_PERMISSIONS as readonly string[]).includes(x.code))) {
      throw new AppError('VALIDATION', `The ${input.crewRole.toLowerCase()} role has been given permissions that need two-step sign-in, so it cannot be used with a PIN. Remove them under Roles.`);
    }
    const email = driverLoginEmail(code, input.employeeCode);
    let user;
    try {
      [user] = await tx
        .insert(schema.appUser)
        .values({ tenantId, email, fullName: input.fullName, phone: input.phone, branchId: input.branchId, employeeCode: input.employeeCode })
        .returning();
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError('CONFLICT', `Employee ID ${input.employeeCode} is already used by someone in your company`);
      throw err;
    }
    const created = assertFound(user, 'Driver');
    await tx.insert(schema.userRole).values({ tenantId, userId: created.id, roleId: role.id });
    await enqueueEvent(tx, tenantId, 'driver.created', { userId: created.id, email, fullName: created.fullName, tenantId });
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'driver.created', entity: 'app_user', entityId: created.id, after: { employeeCode: input.employeeCode, role: input.crewRole } });
    // Last, so a refused request leaves no PIN behind for a login that does not exist.
    await pins.setPin(email, await hashPin(pin));
    return { id: created.id, fullName: created.fullName, employeeCode: input.employeeCode, companyCode: code };
  });
  await relayOutbox(deps, { tenantId }).catch(() => undefined);
  return c.json({ ...result, pin }, 201);
});

/** New PIN: also frees the login from its phone (lost or changed phone) and lifts any lock. */
driverRoutes.post('/drivers/:id/pin', requirePermission('user:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const deps = c.get('deps');
  const pins = pinStore(deps);
  const pin = newPin();
  const result = await withScope(deps.db, scopeOf(p), async (tx) => {
    const [u] = await tx.select().from(schema.appUser).where(eq(schema.appUser.id, id));
    const user = assertFound(u, 'User');
    if (!user.employeeCode) throw new AppError('VALIDATION', 'This person signs in with email and password, not a PIN');
    if (user.status === 'DISABLED') throw new AppError('CONFLICT', 'This login is switched off. Switch it on before giving a new PIN.');
    // The account may never have reached the sign-in service: asking again is harmless.
    if (user.status === 'INVITED') await enqueueEvent(tx, tenantId, 'driver.created', { userId: user.id, email: user.email, fullName: user.fullName, tenantId });
    // The phone that held the old PIN must not stay signed in (a lost or stolen phone).
    else await enqueueEvent(tx, tenantId, 'user.sessions_ended', { userId: user.id, email: user.email, fullName: user.fullName, tenantId });
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'driver.pin_reset', entity: 'app_user', entityId: id, after: { employeeCode: user.employeeCode } });
    await pins.setPin(user.email, await hashPin(pin));
    return { id: user.id, fullName: user.fullName, employeeCode: user.employeeCode, companyCode: await companyCode(tx, tenantId) };
  });
  await relayOutbox(deps, { tenantId }).catch(() => undefined);
  return c.json({ ...result, pin });
});

/** Drivers and helpers who can be put on a trip, with their Employee ID. */
driverRoutes.get('/drivers', requirePermission('user:read'), async (c) => {
  const p = c.get('principal');
  const items = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const roles = await tx.select({ id: schema.role.id, name: schema.role.name }).from(schema.role).where(inArray(schema.role.name, ['DRIVER', 'HELPER']));
    if (!roles.length) return [];
    return tx
      .select({ id: schema.appUser.id, fullName: schema.appUser.fullName, employeeCode: schema.appUser.employeeCode, phone: schema.appUser.phone, status: schema.appUser.status, role: schema.role.name })
      .from(schema.appUser)
      .innerJoin(schema.userRole, eq(schema.userRole.userId, schema.appUser.id))
      .innerJoin(schema.role, and(eq(schema.role.id, schema.userRole.roleId), inArray(schema.role.id, roles.map((r) => r.id))))
      .orderBy(schema.appUser.fullName);
  });
  return c.json({ items });
});
