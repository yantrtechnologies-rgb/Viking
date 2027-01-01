import { and, asc, count, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { enqueueEvent, schema, withScope, writeAudit } from '@viking/db';
import {
  AppError,
  FLEET_OWNER_ROLE,
  fleetOwnerSchema,
  fleetOwnerUpdateSchema,
  inviteVendorUserSchema,
  isDriverLogin,
} from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requireOperator, requirePermission, scopeOf, tenantOf } from '../middleware.js';
import { relayOutbox } from '../outbox.js';

/**
 * Fleet owners (vendors): people or firms who hand trucks to the transport company,
 * which leases and operates them. Operators manage them here; a vendor login sees only
 * its own record and trucks, enforced by row-level security in the database.
 */
export const fleetOwnerRoutes = new Hono<AppEnv>();

fleetOwnerRoutes.get('/', requirePermission('fleet_owner:read'), async (c) => {
  const p = c.get('principal');
  const items = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const owners = await tx.select().from(schema.fleetOwner).orderBy(asc(schema.fleetOwner.name));
    const counts = await tx
      .select({ ownerId: schema.vehicle.ownerId, n: count() })
      .from(schema.vehicle)
      .groupBy(schema.vehicle.ownerId);
    return owners.map((o) => ({ ...o, vehicleCount: counts.find((x) => x.ownerId === o.id)?.n ?? 0 }));
  });
  return c.json({ items });
});

fleetOwnerRoutes.post('/', requirePermission('fleet_owner:write'), async (c) => {
  const p = c.get('principal');
  requireOperator(p);
  const tenantId = tenantOf(p);
  const input = await parseBody(c, fleetOwnerSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [o] = await tx.insert(schema.fleetOwner).values({ tenantId, ...input }).returning();
    const created = assertFound(o, 'Fleet owner');
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'fleet_owner.onboarded',
      entity: 'fleet_owner',
      entityId: created.id,
      after: input,
    });
    return created;
  });
  return c.json(row, 201);
});

fleetOwnerRoutes.get('/:id', requirePermission('fleet_owner:read'), async (c) => {
  const p = c.get('principal');
  const id = idParam(c);
  const result = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [o] = await tx.select().from(schema.fleetOwner).where(eq(schema.fleetOwner.id, id));
    const owner = assertFound(o, 'Fleet owner');
    const vehicles = await tx
      .select({
        id: schema.vehicle.id,
        registrationNo: schema.vehicle.registrationNo,
        vehicleType: schema.vehicle.vehicleType,
        status: schema.vehicle.status,
      })
      .from(schema.vehicle)
      .where(eq(schema.vehicle.ownerId, id))
      .orderBy(asc(schema.vehicle.registrationNo));
    return { ...owner, vehicles };
  });
  return c.json(result);
});

fleetOwnerRoutes.patch('/:id', requirePermission('fleet_owner:write'), async (c) => {
  const p = c.get('principal');
  requireOperator(p);
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const { version, ...changes } = await parseBody(c, fleetOwnerUpdateSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [before] = await tx.select().from(schema.fleetOwner).where(eq(schema.fleetOwner.id, id));
    assertFound(before, 'Fleet owner');
    const [o] = await tx
      .update(schema.fleetOwner)
      .set({ ...changes, version: version + 1, updatedAt: new Date() })
      .where(and(eq(schema.fleetOwner.id, id), eq(schema.fleetOwner.version, version)))
      .returning();
    if (!o) throw new AppError('CONFLICT', 'This fleet owner was changed by someone else; reload and try again');
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'fleet_owner.updated',
      entity: 'fleet_owner',
      entityId: id,
      before: Object.fromEntries(Object.keys(changes).map((k) => [k, (before as Record<string, unknown>)[k]])),
      after: changes,
    });
    return o;
  });
  return c.json(row);
});

/** Creates a vendor-portal login for this fleet owner (always and only the FLEET_OWNER role). */
fleetOwnerRoutes.post('/:id/users', requirePermission('fleet_owner:write'), async (c) => {
  const p = c.get('principal');
  requireOperator(p);
  const tenantId = tenantOf(p);
  const fleetOwnerId = idParam(c);
  const input = await parseBody(c, inviteVendorUserSchema);
  if (isDriverLogin(input.email)) throw new AppError('VALIDATION', 'That address is reserved for driver sign-in. Use the person\u2019s own email address.');
  const deps = c.get('deps');
  const user = await withScope(deps.db, scopeOf(p), async (tx) => {
    const [o] = await tx.select().from(schema.fleetOwner).where(eq(schema.fleetOwner.id, fleetOwnerId));
    if (assertFound(o, 'Fleet owner').status !== 'ACTIVE') {
      throw new AppError('VALIDATION', 'This fleet owner is inactive');
    }
    const [role] = await tx.select().from(schema.role).where(eq(schema.role.name, FLEET_OWNER_ROLE));
    const vendorRole = assertFound(role, 'Fleet owner role');
    const [u] = await tx
      .insert(schema.appUser)
      .values({ tenantId, fleetOwnerId, email: input.email, fullName: input.fullName, phone: input.phone })
      .returning();
    const created = assertFound(u, 'User');
    await tx.insert(schema.userRole).values({ tenantId, userId: created.id, roleId: vendorRole.id });
    await enqueueEvent(tx, tenantId, 'user.invited', {
      userId: created.id,
      email: created.email,
      fullName: created.fullName,
      tenantId,
      fleetOwnerId,
    });
    await writeAudit(tx, {
      tenantId,
      actorUserId: p.userId,
      action: 'fleet_owner.login_created',
      entity: 'app_user',
      entityId: created.id,
      after: { email: created.email, fleetOwnerId },
    });
    return created;
  });
  await relayOutbox(deps, { tenantId }).catch(() => undefined);
  return c.json(user, 201);
});
