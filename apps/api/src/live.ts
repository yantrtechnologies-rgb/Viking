/**
 * Who may watch the live map, and which trucks each viewer is sent. Used by the WebSocket
 * connect handler and the broadcaster; kept here so the rules are tested with the rest of the API.
 */
import { and, eq } from 'drizzle-orm';
import { schema, withScope, type Database } from '@viking/db';

export interface LiveViewer {
  userId: string;
  fleetOwnerId: string | null;
}

/** An active user of an active company, holding vehicle:read; null otherwise. */
export function liveViewer(db: Database, tenantId: string, cognitoSub: string | undefined): Promise<LiveViewer | null> {
  if (!cognitoSub) return Promise.resolve(null);
  return withScope(db, { tenantId }, async (tx) => {
    const [t] = await tx.select({ status: schema.tenant.status }).from(schema.tenant).where(eq(schema.tenant.id, tenantId));
    if (t?.status !== 'ACTIVE') return null;
    const [u] = await tx.select().from(schema.appUser).where(eq(schema.appUser.cognitoSub, cognitoSub));
    if (!u || u.status !== 'ACTIVE') return null;
    const [perm] = await tx
      .select({ code: schema.rolePermission.permissionCode })
      .from(schema.userRole)
      .innerJoin(
        schema.rolePermission,
        and(eq(schema.rolePermission.roleId, schema.userRole.roleId), eq(schema.rolePermission.tenantId, schema.userRole.tenantId)),
      )
      .where(and(eq(schema.userRole.userId, u.id), eq(schema.rolePermission.permissionCode, 'vehicle:read')));
    return perm ? { userId: u.id, fleetOwnerId: u.fleetOwnerId ?? null } : null;
  });
}

/** Positions one connection is sent: fleet-owner screens get only their own trucks. */
export function visibleTo<S extends { ownerId?: string | null }>(conn: { fleetOwnerId?: string | null }, states: S[]): S[] {
  return conn.fleetOwnerId ? states.filter((s) => s.ownerId === conn.fleetOwnerId) : states;
}
