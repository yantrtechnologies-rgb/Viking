/**
 * Turns alerts into WhatsApp messages according to each company's notification rules.
 *
 * This only decides and records: every message becomes a `notification` row plus an outbox
 * event, in the same transaction. The sender (outside the private network) picks the event up
 * and reports back. Nothing here talks to WhatsApp.
 */
import { and, count, eq, gte, inArray } from 'drizzle-orm';
import { schema, withScope, type Database, type Tx } from '@viking/db';
import {
  ESCALATE_WITHIN_HOURS,
  NOTIFICATION_DAILY_LIMIT,
  describeAlert,
  dueNotifications,
  hasFeature,
  templateText,
  type AlertKind,
  type NotificationRecipient,
} from '@viking/domain';

export const NOTIFICATION_EVENT = 'notification.whatsapp';
export const EMAIL_NOTIFICATION_EVENT = 'notification.email';

/** Start of today in India, as an instant. */
const startOfIstDay = (now: Date) => new Date(Math.floor((now.getTime() + 330 * 60_000) / 86_400_000) * 86_400_000 - 330 * 60_000);

/** Queues every message that is due for one company. Safe to run as often as you like. */
export async function queueNotifications(tx: Tx, tenantId: string, now = new Date()): Promise<number> {
  const [plan] = await tx.select({ features: schema.tenant.features }).from(schema.tenant).where(eq(schema.tenant.id, tenantId));
  if (!hasFeature(plan?.features, 'ALERT_MESSAGES')) return 0;
  const rules = await tx.select().from(schema.notificationRule).where(eq(schema.notificationRule.active, true));
  if (!rules.length) return 0;
  const kinds = [...new Set(rules.flatMap((r) => r.kinds))];
  const alerts = await tx
    .select({
      id: schema.alert.id,
      kind: schema.alert.kind,
      status: schema.alert.status,
      createdAt: schema.alert.createdAt,
      details: schema.alert.details,
      registrationNo: schema.vehicle.registrationNo,
    })
    .from(schema.alert)
    .innerJoin(schema.vehicle, eq(schema.vehicle.id, schema.alert.vehicleId))
    .where(and(inArray(schema.alert.kind, kinds), gte(schema.alert.createdAt, new Date(now.getTime() - ESCALATE_WITHIN_HOURS * 3600_000))));
  if (!alerts.length) return 0;

  const due = dueNotifications(
    alerts,
    rules.map((r) => ({ id: r.id, kinds: r.kinds, recipients: r.recipients as NotificationRecipient[], escalateAfterMinutes: r.escalateAfterMinutes, active: r.active, updatedAt: r.updatedAt })),
    now,
  );
  if (!due.length) return 0;

  const [sentToday] = await tx.select({ n: count() }).from(schema.notification).where(gte(schema.notification.createdAt, startOfIstDay(now)));
  let room = NOTIFICATION_DAILY_LIMIT - Number(sentToday?.n ?? 0);
  if (room <= 0) return 0;
  const [company] = await tx.select({ name: schema.tenant.name }).from(schema.tenant).where(eq(schema.tenant.id, tenantId));
  const byId = new Map(alerts.map((a) => [a.id, a]));

  let queued = 0;
  for (const d of due) {
    if (room <= 0) break;
    const a = byId.get(d.alertId)!;
    const title = templateText(describeAlert(a.kind as AlertKind, a.details as Record<string, unknown>));
    const body = `${d.level === 2 ? 'Not answered yet. ' : ''}${title}`;
    const [made] = await tx
      .insert(schema.notification)
      .values({ tenantId, alertId: d.alertId, ruleId: d.ruleId, level: d.level, recipientName: d.name, channel: d.channel, phone: d.channel === 'WHATSAPP' ? d.to : null, email: d.channel === 'EMAIL' ? d.to : null, body })
      .onConflictDoNothing()
      .returning({ id: schema.notification.id });
    if (!made) continue;
    await tx.insert(schema.outboxEvent).values({
      tenantId,
      type: d.channel === 'EMAIL' ? EMAIL_NOTIFICATION_EVENT : NOTIFICATION_EVENT,
      payload: { notificationId: made.id, ...(d.channel === 'EMAIL' ? { email: d.to, name: d.name } : { phone: d.to }), company: templateText(company?.name ?? 'your company', 60), text: body, truck: templateText(a.registrationNo, 30) },
    });
    queued++;
    room--;
  }
  return queued;
}

/** Every active company; run by the minute checker. */
export async function runNotifications(db: Database, now = new Date()): Promise<{ tenants: number; queued: number }> {
  const tenants = await withScope(db, { tenantId: null, platformAdmin: true }, (tx) =>
    tx.select({ id: schema.tenant.id }).from(schema.tenant).where(eq(schema.tenant.status, 'ACTIVE')),
  );
  let queued = 0;
  for (const { id } of tenants) queued += await withScope(db, { tenantId: id }, (tx) => queueNotifications(tx, id, now));
  return { tenants: tenants.length, queued };
}
