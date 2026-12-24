/**
 * Platform plans and usage. A plan is what a transport company has bought: how many active
 * trucks it may run and what it pays each month. Usage is what it actually did in a month,
 * so the platform owner can see who is near a limit and what each company costs to serve.
 */
import { z } from 'zod';

export const planSchema = z.object({
  name: z.string().trim().min(2).max(60),
  fleetLimit: z.number().int().min(1).max(100_000),
  /** Rupees a month, before GST. */
  monthlyPrice: z.number().min(0).max(1e8),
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
