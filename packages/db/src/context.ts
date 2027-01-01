import { createHash } from 'node:crypto';
import { desc, eq, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT, PgTransaction } from 'drizzle-orm/pg-core';
import * as schema from './schema.js';

export type Schema = typeof schema;
// The concrete driver differs between production (postgres.js) and tests (PGlite).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Database = PgDatabase<PgQueryResultHKT, Schema, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Tx = PgTransaction<PgQueryResultHKT, Schema, any>;

export interface RequestScope {
  /** Tenant the caller belongs to. Null only for platform-level operations. */
  tenantId: string | null;
  platformAdmin?: boolean;
  /** Set for vendor logins: confines the transaction to that fleet owner's rows. */
  fleetOwnerId?: string | null;
}

/**
 * Runs fn in a transaction with the row-level-security context set. The settings are
 * transaction-local (set_config(..., true)), so they can never leak to the next request
 * that reuses the same connection.
 */
export async function withScope<T>(db: Database, scope: RequestScope, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.tenant_id', ${scope.tenantId ?? ''}, true),
                 set_config('app.platform_admin', ${scope.platformAdmin ? 'on' : 'off'}, true),
                 set_config('app.fleet_owner_id', ${scope.fleetOwnerId ?? ''}, true)`,
    );
    return fn(tx as Tx);
  });
}

/** Switches the RLS tenant inside an open transaction (used once, while onboarding a tenant). */
export async function setTenant(tx: Tx, tenantId: string): Promise<void> {
  await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
}

export interface AuditEntry {
  tenantId: string;
  actorUserId: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

export function auditHash(prevHash: string | null, e: AuditEntry, createdAt: string): string {
  return createHash('sha256')
    .update(
      canonical({
        prevHash,
        tenantId: e.tenantId,
        actorUserId: e.actorUserId,
        action: e.action,
        entity: e.entity,
        entityId: e.entityId ?? null,
        before: e.before ?? null,
        after: e.after ?? null,
        createdAt,
      }),
    )
    .digest('hex');
}

/**
 * Appends a tamper-evident audit record: each row's hash covers the previous row's hash,
 * so editing or deleting any earlier row breaks the chain (see verifyAuditChain).
 * A per-tenant advisory lock keeps the chain linear under concurrent writes.
 */
export async function writeAudit(tx: Tx, e: AuditEntry): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'audit:' + e.tenantId}))`);
  // A fleet owner's login cannot read the audit log, so under its scope the newest row would
  // look absent and the chain would start again. Read the chain head with the fleet-owner
  // confinement lifted (the company confinement stays), then put it back.
  await tx.execute(
    sql`select set_config('app.audit_saved_owner', coalesce(current_setting('app.fleet_owner_id', true), ''), true),
               set_config('app.fleet_owner_id', '', true)`,
  );
  const [last] = await tx
    .select({ hash: schema.auditLog.hash })
    .from(schema.auditLog)
    .where(eq(schema.auditLog.tenantId, e.tenantId))
    .orderBy(desc(schema.auditLog.id))
    .limit(1);
  await tx.execute(sql`select set_config('app.fleet_owner_id', coalesce(current_setting('app.audit_saved_owner', true), ''), true)`);
  const prevHash = last?.hash ?? null;
  const createdAt = new Date().toISOString();
  await tx.insert(schema.auditLog).values({
    tenantId: e.tenantId,
    actorUserId: e.actorUserId,
    action: e.action,
    entity: e.entity,
    entityId: e.entityId ?? null,
    before: (e.before ?? null) as never,
    after: (e.after ?? null) as never,
    createdAt: new Date(createdAt),
    prevHash,
    hash: auditHash(prevHash, e, createdAt),
  });
}

/** Recomputes the chain for a tenant. Returns the id of the first broken row, or null if intact. */
export async function verifyAuditChain(tx: Tx, tenantId: string): Promise<number | null> {
  const rows = await tx
    .select()
    .from(schema.auditLog)
    .where(eq(schema.auditLog.tenantId, tenantId))
    .orderBy(schema.auditLog.id);
  let prev: string | null = null;
  for (const r of rows) {
    const expected = auditHash(
      prev,
      {
        tenantId: r.tenantId,
        actorUserId: r.actorUserId,
        action: r.action,
        entity: r.entity,
        entityId: r.entityId,
        before: r.before,
        after: r.after,
      },
      r.createdAt.toISOString(),
    );
    if (r.prevHash !== prev || r.hash !== expected) return r.id;
    prev = r.hash;
  }
  return null;
}

export async function enqueueEvent(tx: Tx, tenantId: string, type: string, payload: unknown): Promise<void> {
  await tx.insert(schema.outboxEvent).values({ tenantId, type, payload: payload as never });
}
