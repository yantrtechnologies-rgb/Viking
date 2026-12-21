import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { schema, withScope, type RequestScope } from '@viking/db';
import type { Deps } from './context.js';

/**
 * Copies committed outbox rows to the publisher (DynamoDB in AWS) and marks them relayed.
 * Called right after a request commits, and by a scheduled sweeper as a safety net.
 * Publishing is idempotent on the event id, so a crash between publish and mark only
 * causes a harmless re-publish, never a lost event.
 */
export async function relayOutbox(deps: Deps, scope: RequestScope, limit = 100): Promise<number> {
  if (!deps.outbox) return 0;
  const pending = await withScope(deps.db, scope, (tx) =>
    tx
      .select()
      .from(schema.outboxEvent)
      .where(
        scope.tenantId
          ? and(isNull(schema.outboxEvent.relayedAt), eq(schema.outboxEvent.tenantId, scope.tenantId))
          : isNull(schema.outboxEvent.relayedAt),
      )
      .orderBy(asc(schema.outboxEvent.createdAt))
      .limit(limit),
  );
  if (pending.length === 0) return 0;
  await deps.outbox.publish(
    pending.map((e) => ({ id: e.id, tenantId: e.tenantId, type: e.type, payload: e.payload })),
  );
  await withScope(deps.db, scope, (tx) =>
    tx
      .update(schema.outboxEvent)
      .set({ relayedAt: new Date() })
      .where(inArray(schema.outboxEvent.id, pending.map((e) => e.id))),
  );
  return pending.length;
}
