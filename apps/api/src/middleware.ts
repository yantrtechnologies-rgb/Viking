import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { createMiddleware } from 'hono/factory';
import { schema, withScope, writeAudit, type Database, type RequestScope, type Tx } from '@viking/db';
import { AppError, DEFAULT_ROLES, FLEET_OWNER_ROLE, HISTORY_DAYS_MAX, MFA_PERMISSIONS, PLAN_FEATURE_LABEL, gateFor, hasFeature, isDriverLogin, isPermission, type Permission, type PlanFeature } from '@viking/domain';
import type { Context, Next } from 'hono';
import { PLATFORM_ADMIN_GROUP, type AppEnv, type Deps, type Principal } from './context.js';

/**
 * Resolves the caller from verified token claims and loads their permissions from the
 * database. Roles live in PostgreSQL (tenant-customisable), so a permission change takes
 * effect on the next request without waiting for tokens to expire.
 */
export function authenticate(deps: Deps) {
  return createMiddleware<AppEnv>(async (c, next) => {
    c.set('deps', deps);
    const claims = deps.getClaims(c);
    if (!claims) throw new AppError('UNAUTHENTICATED', 'Sign in required');

    const platformAdmin = claims.groups.includes(PLATFORM_ADMIN_GROUP);
    if (!claims.tenantId) {
      if (!platformAdmin) throw new AppError('FORBIDDEN', 'No company is linked to this account');
      c.set('principal', {
        sub: claims.sub,
        platformAdmin,
        tenantId: null,
        userId: null,
        fleetOwnerId: null,
        permissions: new Set(),
        mfaRequired: Boolean(deps.enforceMfa && !claims.mfa),
      });
      return mfaGate(c, next);
    }

    const tenantId = claims.tenantId;
    const principal = await withScope(deps.db, { tenantId }, async (tx): Promise<Principal> => {
      const [t] = await tx.select().from(schema.tenant).where(eq(schema.tenant.id, tenantId));
      if (!t) throw new AppError('FORBIDDEN', 'Company not found');
      if (t.status !== 'ACTIVE') throw new AppError('TENANT_SUSPENDED', 'This company account is suspended');

      let [user] = await tx.select().from(schema.appUser).where(eq(schema.appUser.cognitoSub, claims.sub));
      // First sign-in of an invited user: link the sign-in identity to the invitation. Only for
      // an address the sign-in service has confirmed, so nobody can claim another person's
      // invitation by changing the address on their own account.
      if (!user && claims.email && claims.emailVerified === true) {
        const driverAddress = isDriverLogin(claims.email);
        [user] = await tx
          .update(schema.appUser)
          .set({ cognitoSub: claims.sub, status: 'ACTIVE', updatedAt: new Date() })
          .where(
            and(
              eq(schema.appUser.email, claims.email.toLowerCase()),
              eq(schema.appUser.status, 'INVITED'),
              isNull(schema.appUser.cognitoSub),
              // A PIN login links only to a driver record, and a staff login never to one.
              driverAddress ? isNotNull(schema.appUser.employeeCode) : isNull(schema.appUser.employeeCode),
            ),
          )
          .returning();
        if (user) {
          await writeAudit(tx, { tenantId, actorUserId: user.id, action: 'user.first_sign_in', entity: 'app_user', entityId: user.id, after: { signInIdentity: claims.sub } });
        }
      }
      if (!user) throw new AppError('FORBIDDEN', 'No user record for this account in this company');
      if (user.status === 'DISABLED') throw new AppError('FORBIDDEN', 'This user is disabled');

      const rows = await tx
        .select({ code: schema.rolePermission.permissionCode })
        .from(schema.userRole)
        .innerJoin(
          schema.rolePermission,
          and(
            eq(schema.rolePermission.roleId, schema.userRole.roleId),
            eq(schema.rolePermission.tenantId, schema.userRole.tenantId),
          ),
        )
        .where(eq(schema.userRole.userId, user.id));
      const permissions = new Set<Permission>(rows.map((r) => r.code).filter(isPermission));
      const sensitive = platformAdmin || MFA_PERMISSIONS.some((m) => permissions.has(m));
      return { sub: claims.sub, platformAdmin, tenantId, userId: user.id, fleetOwnerId: user.fleetOwnerId, permissions, mfaRequired: Boolean(deps.enforceMfa && sensitive && !claims.mfa) };
    });
    c.set('principal', principal);
    return mfaGate(c, next);
  });
}

/** Until two-step sign-in is set up, such an account can only read its own profile (to be shown the setup). */
function mfaGate(c: Context<AppEnv>, next: Next) {
  if (c.get('principal').mfaRequired && !(c.req.method === 'GET' && c.req.path.endsWith('/v1/me'))) {
    throw new AppError('MFA_REQUIRED', 'Set up two-step sign-in with an authenticator app to continue');
  }
  return next();
}

/** The most a vendor login can ever do, whatever roles it was given by mistake. */
const VENDOR_CEILING: ReadonlySet<Permission> = new Set(
  DEFAULT_ROLES.find((r) => r.name === FLEET_OWNER_ROLE)?.permissions ?? [],
);

export function requirePermission(permission: Permission) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const p = c.get('principal');
    if (!p.tenantId || !p.permissions.has(permission)) {
      throw new AppError('FORBIDDEN', `Missing permission ${permission}`);
    }
    if (p.fleetOwnerId && !VENDOR_CEILING.has(permission)) {
      throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
    }
    return next();
  });
}

export const requirePlatformAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get('principal').platformAdmin) throw new AppError('FORBIDDEN', 'Platform administrators only');
  return next();
});

/**
 * Stops a company whose plan does not include an add-on. Checked on the server, so hiding a
 * menu item is never what keeps a feature closed.
 */
export function requireFeature(feature: PlanFeature) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const p = c.get('principal');
    if (p.tenantId) {
      const [t] = await withScope(c.get('deps').db, { tenantId: p.tenantId }, (tx) => tx.select({ features: schema.tenant.features }).from(schema.tenant).where(eq(schema.tenant.id, p.tenantId!)));
      if (!hasFeature(t?.features, feature)) throw new AppError('LIMIT_REACHED', `Your plan does not include ${PLAN_FEATURE_LABEL[feature].name.toLowerCase()}. Ask Xolnet to add it to your plan.`);
    }
    return next();
  });
}

/**
 * Refuses a request for a part of Viking the company's plan does not include. One place for
 * every route, driven by the table in the domain package, so a new route under a gated path is
 * covered without anyone remembering to add a check.
 */
export function planGate() {
  return createMiddleware<AppEnv>(async (c, next) => {
    const p = c.get('principal');
    const feature = p.tenantId ? gateFor(c.req.method, c.req.path.replace(/^\/v1/, '')) : null;
    if (feature && p.tenantId) {
      const [t] = await withScope(c.get('deps').db, { tenantId: p.tenantId }, (tx) => tx.select({ features: schema.tenant.features }).from(schema.tenant).where(eq(schema.tenant.id, p.tenantId!)));
      if (!hasFeature(t?.features, feature)) throw new AppError('LIMIT_REACHED', `Your plan does not include ${PLAN_FEATURE_LABEL[feature].name.toLowerCase()}. Ask Xolnet about a plan that does.`);
    }
    return next();
  });
}

/** Whether a company's plan includes a feature. */
export async function tenantHas(tx: Tx, tenantId: string, feature: PlanFeature): Promise<boolean> {
  const [t] = await tx.select({ features: schema.tenant.features }).from(schema.tenant).where(eq(schema.tenant.id, tenantId));
  return hasFeature(t?.features, feature);
}

/** The earliest moment of location history a company's plan lets it look back to. */
export async function historyFloor(db: Database, tenantId: string, now = Date.now()): Promise<{ from: Date; days: number }> {
  const [t] = await withScope(db, { tenantId }, (tx) => tx.select({ days: schema.tenant.historyDays }).from(schema.tenant).where(eq(schema.tenant.id, tenantId)));
  const days = Math.min(HISTORY_DAYS_MAX, t?.days ?? HISTORY_DAYS_MAX);
  return { from: new Date(now - days * 86_400_000), days };
}

/** Tenant id of the caller; every tenant route is mounted behind requirePermission. */
export function tenantOf(p: Principal): string {
  if (!p.tenantId) throw new AppError('FORBIDDEN', 'No company context');
  return p.tenantId;
}

/** Row-level-security scope for a tenant request, including vendor confinement. */
export function scopeOf(p: Principal): RequestScope {
  return { tenantId: tenantOf(p), fleetOwnerId: p.fleetOwnerId };
}

/** Operator-only actions (vendor logins never manage other parties' data). */
export function requireOperator(p: Principal): void {
  if (p.fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
}
