/**
 * Notification rules: who is told on WhatsApp about which alerts, and who is told next if
 * nobody in the office responds in time.
 *
 * WhatsApp only lets a business start a conversation with a message whose wording Meta has
 * approved (a "template"), so every message uses one fixed sentence with three blanks.
 */
import { z } from 'zod';
import { ALERT_KINDS, type AlertKind } from './alerts.js';

/** Most messages one company can send in a day (India time). Each one is paid for. */
export const NOTIFICATION_DAILY_LIMIT = 200;
/** A rule never sends for alerts older than this, so switching one on cannot flood anyone. */
export const NOTIFY_FRESH_MINUTES = 60;
/** Unanswered alerts older than this are no longer escalated. */
export const ESCALATE_WITHIN_HOURS = 24;
export const MAX_RULE_RECIPIENTS = 10;

/** The approved wording: "Viking alert for {{1}}: {{2}}. Truck {{3}}. Open Viking to respond." */
export const WHATSAPP_TEMPLATE = { name: 'viking_alert', language: 'en' } as const;

/** Indian mobile number, stored as +91 and ten digits. Accepts spaces, dashes, 0 or 91 in front. */
export function normaliseIndianMobile(raw: string): string | null {
  let d = raw.replace(/[^\d]/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : null;
}

/** An empty box means "not given". */
const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const recipientSchema = z.object({
  name: z.string().trim().min(2).max(80),
  /** WhatsApp number. A person needs a number, an email address, or both. */
  phone: z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .max(20)
      .transform((v, ctx) => {
        const n = normaliseIndianMobile(v);
        if (!n) ctx.addIssue({ code: 'custom', message: 'Enter a 10-digit Indian mobile number' });
        return n ?? v;
      })
      .optional(),
  ),
  email: z.preprocess(blankToUndefined, z.email().max(254).transform((v) => v.toLowerCase()).optional()),
  /** 1 = told at once; 2 = told only if the alert is still unanswered after the wait. */
  level: z.union([z.literal(1), z.literal(2)]),
});
export type NotificationRecipient = z.infer<typeof recipientSchema>;

export const notificationRuleSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    kinds: z.array(z.enum(ALERT_KINDS)).min(1).max(ALERT_KINDS.length),
    recipients: z.array(recipientSchema).min(1).max(MAX_RULE_RECIPIENTS),
    escalateAfterMinutes: z.number().int().min(5).max(12 * 60).nullable(),
    active: z.boolean(),
  })
  .superRefine((r, ctx) => {
    const seen = new Set<string>();
    r.recipients.forEach((p, i) => {
      if (!p.phone && !p.email) ctx.addIssue({ code: 'custom', path: ['recipients', i], message: 'Give a WhatsApp number or an email address' });
      for (const key of [p.phone ? `${p.level}:${p.phone}` : null, p.email ? `${p.level}:${p.email}` : null]) {
        if (!key) continue;
        if (seen.has(key)) ctx.addIssue({ code: 'custom', path: ['recipients'], message: 'The same number or address is listed twice' });
        seen.add(key);
      }
    });
    if (!r.recipients.some((p) => p.level === 1)) ctx.addIssue({ code: 'custom', path: ['recipients'], message: 'Add at least one person who is told at once' });
    const second = r.recipients.some((p) => p.level === 2);
    if (second && r.escalateAfterMinutes === null) ctx.addIssue({ code: 'custom', path: ['escalateAfterMinutes'], message: 'Say how long to wait before telling the second group' });
    if (!second && r.escalateAfterMinutes !== null) ctx.addIssue({ code: 'custom', path: ['recipients'], message: 'Add someone to tell if nobody responds, or remove the wait' });
  });
export type NotificationRuleInput = z.infer<typeof notificationRuleSchema>;

export interface RuleForMatching {
  id: string;
  kinds: readonly string[];
  recipients: NotificationRecipient[];
  escalateAfterMinutes: number | null;
  active: boolean;
  /** A rule only covers alerts raised after it was last changed. */
  updatedAt: Date;
}
export interface AlertForMatching {
  id: string;
  kind: AlertKind | string;
  status: string;
  createdAt: Date;
}
export interface DueNotification {
  alertId: string;
  ruleId: string;
  level: 1 | 2;
  name: string;
  channel: 'WHATSAPP' | 'EMAIL';
  /** The phone number or the email address, by channel. */
  to: string;
}

/** Which messages are due now. Sending each at most once is the caller's job (a unique key). */
export function dueNotifications(alerts: AlertForMatching[], rules: RuleForMatching[], now: Date): DueNotification[] {
  const out: DueNotification[] = [];
  for (const rule of rules) {
    if (!rule.active) continue;
    for (const a of alerts) {
      if (!rule.kinds.includes(a.kind) || a.createdAt < rule.updatedAt) continue;
      const ageMinutes = (now.getTime() - a.createdAt.getTime()) / 60_000;
      const levels: Array<1 | 2> = [];
      if (ageMinutes <= NOTIFY_FRESH_MINUTES) levels.push(1);
      if (rule.escalateAfterMinutes !== null && a.status === 'OPEN' && ageMinutes >= rule.escalateAfterMinutes && ageMinutes <= ESCALATE_WITHIN_HOURS * 60) levels.push(2);
      for (const level of levels) for (const r of rule.recipients) {
        if (r.level !== level) continue;
        if (r.phone) out.push({ alertId: a.id, ruleId: rule.id, level, name: r.name, channel: 'WHATSAPP', to: r.phone });
        if (r.email) out.push({ alertId: a.id, ruleId: rule.id, level, name: r.name, channel: 'EMAIL', to: r.email });
      }
    }
  }
  return out;
}

/** WhatsApp refuses blanks with line breaks, tabs or long runs of spaces. */
export function templateText(value: string, max = 300): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean || '-';
}

export const NOTIFICATION_STATES = ['WAITING', 'SENT', 'FAILED', 'NOT_CONNECTED'] as const;
export type NotificationState = (typeof NOTIFICATION_STATES)[number];
