/** Notification rules (who is told on WhatsApp about which alerts) and the record of messages. */
import { desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { schema, withScope, writeAudit } from '@viking/db';
import { AppError, NOTIFICATION_DAILY_LIMIT, describeAlert, notificationRuleSchema, type AlertKind, type NotificationState } from '@viking/domain';
import type { AppEnv } from '../context.js';
import { assertFound, idParam, parseBody } from '../http.js';
import { requireFeature, requirePermission, scopeOf, tenantHas, tenantOf } from '../middleware.js';

export const notificationRoutes = new Hono<AppEnv>();

const noVendors = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('principal').fleetOwnerId) throw new AppError('FORBIDDEN', 'Not available in the vendor portal');
  await next();
});
notificationRoutes.use('/notification-rules', noVendors);
notificationRoutes.use('/notification-rules/*', noVendors);
notificationRoutes.use('/notifications', noVendors);

notificationRoutes.get('/notification-rules', requirePermission('alert:read'), async (c) => {
  const channel = c.get('deps').notifications;
  const items = await withScope(c.get('deps').db, scopeOf(c.get('principal')), (tx) =>
    tx.select().from(schema.notificationRule).orderBy(schema.notificationRule.name),
  );
  return c.json({ sender: channel?.sender ?? null, connected: Boolean(channel?.connected), emailFrom: channel?.emailFrom ?? null, dailyLimit: NOTIFICATION_DAILY_LIMIT, items });
});

notificationRoutes.post('/notification-rules', requirePermission('notification:write'), requireFeature('ALERT_MESSAGES'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const input = await parseBody(c, notificationRuleSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    if (input.escalateAfterMinutes !== null && !(await tenantHas(tx, tenantId, 'ESCALATIONS'))) throw new AppError('LIMIT_REACHED', 'Your plan does not include telling a second group when nobody responds. Remove the second group, or ask Xolnet about a plan that includes escalations.');
    const [made] = await tx.insert(schema.notificationRule).values({ tenantId, ...input, createdBy: p.userId }).returning();
    const created = assertFound(made, 'Rule');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'notification_rule.created', entity: 'notification_rule', entityId: created.id, after: input });
    return created;
  });
  return c.json(row, 201);
});

notificationRoutes.put('/notification-rules/:id', requirePermission('notification:write'), requireFeature('ALERT_MESSAGES'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  const input = await parseBody(c, notificationRuleSchema);
  const row = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [before] = await tx.select().from(schema.notificationRule).where(eq(schema.notificationRule.id, id));
    assertFound(before, 'Rule');
    if (input.escalateAfterMinutes !== null && !(await tenantHas(tx, tenantId, 'ESCALATIONS'))) throw new AppError('LIMIT_REACHED', 'Your plan does not include telling a second group when nobody responds. Remove the second group, or ask Xolnet about a plan that includes escalations.');
    // A changed rule covers only alerts raised from now on, so nobody gets a burst of old ones.
    const [saved] = await tx.update(schema.notificationRule).set({ ...input, updatedAt: new Date() }).where(eq(schema.notificationRule.id, id)).returning();
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'notification_rule.updated', entity: 'notification_rule', entityId: id, before, after: input });
    return saved;
  });
  return c.json(row);
});

notificationRoutes.delete('/notification-rules/:id', requirePermission('notification:write'), async (c) => {
  const p = c.get('principal');
  const tenantId = tenantOf(p);
  const id = idParam(c);
  await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const [gone] = await tx.delete(schema.notificationRule).where(eq(schema.notificationRule.id, id)).returning();
    assertFound(gone, 'Rule');
    await writeAudit(tx, { tenantId, actorUserId: p.userId, action: 'notification_rule.deleted', entity: 'notification_rule', entityId: id, before: gone });
  });
  return c.body(null, 204);
});

/** The latest messages, each with what the sender reported. */
notificationRoutes.get('/notifications', requirePermission('alert:read'), async (c) => {
  const p = c.get('principal');
  const channel = c.get('deps').notifications;
  const rows = await withScope(c.get('deps').db, scopeOf(p), async (tx) => {
    const list = await tx.select().from(schema.notification).orderBy(desc(schema.notification.createdAt)).limit(100);
    const alerts = list.length
      ? await tx.select({ id: schema.alert.id, kind: schema.alert.kind, details: schema.alert.details }).from(schema.alert).where(inArray(schema.alert.id, [...new Set(list.map((n) => n.alertId))]))
      : [];
    const titles = new Map(alerts.map((a) => [a.id, describeAlert(a.kind as AlertKind, a.details as Record<string, unknown>)]));
    return list.map((n) => ({ ...n, alertTitle: titles.get(n.alertId) ?? null }));
  });
  const results = (channel?.connected || channel?.emailFrom) && rows.length ? await channel.results(tenantOf(p), rows.map((r) => r.id)) : new Map();
  return c.json({
    items: rows.map((n) => {
      const r = results.get(n.id);
      const on = n.channel === 'EMAIL' ? Boolean(channel?.emailFrom) : Boolean(channel?.connected);
      const state: NotificationState = !on ? 'NOT_CONNECTED' : r ? r.state : 'WAITING';
      return { ...n, state, error: r?.error ?? null, sentAt: r?.state === 'SENT' ? r.at : null };
    }),
  });
});
