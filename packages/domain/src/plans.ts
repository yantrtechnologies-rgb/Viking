/**
 * Platform plans and usage. A plan is what a transport company has bought: how many active
 * trucks it may run and what it pays each month. Usage is what it actually did in a month,
 * so the platform owner can see who is near a limit and what each company costs to serve.
 */
import { z } from 'zod';

/**
 * Add-on features a plan may include. Everything else in Viking (trips, invoices, the live
 * map, alerts in the app) is part of every plan. A company with no plan has all of them.
 */
export const PLAN_FEATURES = ['LOCATION_HISTORY', 'GPS_CONNECTIONS', 'ALERT_MESSAGES', 'FUEL_SENSOR', 'BILLING_CHECK', 'ASSISTANT'] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];
export const PLAN_FEATURE_LABEL: Record<PlanFeature, { name: string; what: string }> = {
  LOCATION_HISTORY: { name: 'Location history', what: 'Where a truck has been: its trail, a trip\u2019s journey and playback, and visits to marked places.' },
  GPS_CONNECTIONS: { name: 'GPS connections', what: 'Connecting GPS providers and trackers other than the driver\u2019s phone.' },
  ALERT_MESSAGES: { name: 'Alert messages', what: 'Sending alerts by WhatsApp and email. Alerts still show in the app without it.' },
  FUEL_SENSOR: { name: 'Fuel from the tracker', what: 'Tank level, fills, sudden drops and mileage from a tracker\u2019s fuel sensor.' },
  BILLING_CHECK: { name: 'GPS check before billing', what: 'GPS waiting time and distance beside what a trip is billed on.' },
  ASSISTANT: { name: 'The assistant', what: 'Answers how-to questions about Viking from the Help guide. Each question costs a little to answer.' },
};

/** The platform keeps positions this long, whatever a plan says. */
export const HISTORY_DAYS_MAX = 90;

/** Whether a company may use a feature. No list means everything, as before plans had features. */
export const hasFeature = (features: readonly string[] | null | undefined, feature: PlanFeature) => !features || features.includes(feature);

export const planSchema = z.object({
  name: z.string().trim().min(2).max(60),
  fleetLimit: z.number().int().min(1).max(100_000),
  /** Rupees a month, before GST. */
  monthlyPrice: z.number().min(0).max(1e8),
  /** Left out: the plan includes every add-on. */
  /** Days of location history the plan allows; left out or null = the platform's 90. */
  historyDays: z.number().int().min(7).max(90).nullable().optional(),
  /** Most marked places a company on the plan may keep; left out or null = no limit. */
  geofenceLimit: z.number().int().min(1).max(10_000).nullable().optional(),
  features: z.array(z.enum(PLAN_FEATURES)).max(PLAN_FEATURES.length).transform((f) => [...new Set(f)]).default([...PLAN_FEATURES]),
  active: z.boolean().default(true),
});
export type PlanInput = z.infer<typeof planSchema>;

export const assignPlanSchema = z.object({ planId: z.uuid().nullable() });

export const usageMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month like 2026-12');

/** First instant of an India-time month and of the next one. */
export function istMonthBounds(month: string): { from: Date; to: Date; firstDay: string; nextFirstDay: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { from: new Date(`${month}-01T00:00:00+05:30`), to: new Date(`${next}-01T00:00:00+05:30`), firstDay: `${month}-01`, nextFirstDay: `${next}-01` };
}

/** How full the truck allowance is, and the word for it. */
export function fleetHeadroom(activeVehicles: number, fleetLimit: number): { share: number; state: 'OK' | 'NEAR' | 'FULL' } {
  const share = fleetLimit > 0 ? activeVehicles / fleetLimit : 1;
  return { share: Math.round(share * 100) / 100, state: share >= 1 ? 'FULL' : share >= 0.9 ? 'NEAR' : 'OK' };
}
