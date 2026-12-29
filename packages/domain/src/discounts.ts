/**
 * Discounts Xolnet can give a transport company on its Viking subscription, and the sum that
 * works out what the company pays: for one truck and for however many it subscribes to.
 * Everything here is rupees before GST.
 */
import { z } from 'zod';

export const DISCOUNT_KINDS = ['PERCENT', 'AMOUNT_PER_TRUCK', 'VOLUME'] as const;
export type DiscountKind = (typeof DISCOUNT_KINDS)[number];
export const DISCOUNT_KIND_LABEL: Record<DiscountKind, { name: string; what: string }> = {
  PERCENT: { name: 'Percentage off', what: 'The same percentage off every truck.' },
  AMOUNT_PER_TRUCK: { name: 'Rupees off each truck', what: 'A fixed amount off each truck every month.' },
  VOLUME: { name: 'By number of trucks', what: 'A bigger percentage off the more trucks the company subscribes to.' },
};

const percent = z.number().min(0.01).max(100);
export const discountSchema = z
  .object({
    name: z.string().trim().min(2).max(60),
    kind: z.enum(DISCOUNT_KINDS),
    /** PERCENT: the percentage off each truck. */
    percent: percent.nullable().optional(),
    /** AMOUNT_PER_TRUCK: rupees off each truck each month. */
    amountPerTruck: z.number().min(1).max(1e6).nullable().optional(),
    /** VOLUME: from this many trucks, this percentage off. */
    tiers: z.array(z.object({ fromTrucks: z.number().int().min(1).max(100_000), percent })).max(8).default([]),
    /** A percentage off the one-time implementation fee, if any. */
    implementationPercent: z.number().min(0).max(100).nullable().optional(),
    /** The discount lasts this many months from when it is given; left out = for as long as the company subscribes. */
    months: z.number().int().min(1).max(60).nullable().optional(),
    active: z.boolean().default(true),
  })
  .superRefine((d, ctx) => {
    if (d.kind === 'PERCENT' && !d.percent) ctx.addIssue({ code: 'custom', path: ['percent'], message: 'Enter the percentage off' });
    if (d.kind === 'AMOUNT_PER_TRUCK' && !d.amountPerTruck) ctx.addIssue({ code: 'custom', path: ['amountPerTruck'], message: 'Enter the rupees off each truck' });
    if (d.kind === 'VOLUME') {
      if (!d.tiers.length) ctx.addIssue({ code: 'custom', path: ['tiers'], message: 'Add at least one step' });
      const from = d.tiers.map((t) => t.fromTrucks);
      if (new Set(from).size !== from.length) ctx.addIssue({ code: 'custom', path: ['tiers'], message: 'Each step must start at a different number of trucks' });
    }
  })
  .transform((d) => ({
    ...d,
    percent: d.kind === 'PERCENT' ? d.percent! : null,
    amountPerTruck: d.kind === 'AMOUNT_PER_TRUCK' ? d.amountPerTruck! : null,
    tiers: d.kind === 'VOLUME' ? [...d.tiers].sort((a, b) => a.fromTrucks - b.fromTrucks) : [],
    implementationPercent: d.implementationPercent || null,
    months: d.months ?? null,
  }));
export type DiscountInput = z.infer<typeof discountSchema>;

export const assignDiscountSchema = z.object({ discountId: z.uuid().nullable() });
/** Whether a company pays for its plan month by month or once a year. */
export const assignBillingSchema = z.object({ billing: z.enum(['MONTHLY', 'YEARLY']) });

export interface DiscountTerms {
  kind: string;
  percent: number | null;
  amountPerTruck: number | null;
  tiers: Array<{ fromTrucks: number; percent: number }>;
  implementationPercent: number | null;
  months: number | null;
}
export interface PlanPrices {
  monthlyPrice: number;
  perTruck: boolean;
  annualPrice?: number | null;
  onboardingFee?: number | null;
  minTrucks?: number | null;
}
export type Billing = 'MONTHLY' | 'YEARLY';

export interface PriceQuote {
  billing: Billing;
  /** Trucks asked for, and trucks charged for (never fewer than the plan's minimum). */
  trucks: number;
  billedTrucks: number;
  /** For one truck, for one billing period (a month or a year). */
  perTruck: { list: number; discount: number; net: number };
  /** For all the trucks charged, for one billing period. */
  total: { list: number; discount: number; net: number };
  /** The percentage off that was applied to the list price, to two decimals. */
  percentOff: number;
  implementation: { list: number; discount: number; net: number };
  /** What the first bill comes to: the first period plus implementation. */
  firstBill: number;
  /** Set when the discount ends: after this many months the price returns to the list price. */
  discountMonths: number | null;
}

const paise = (x: number) => Math.round(x * 100);
const rupees = (p: number) => Math.round(p) / 100;

/** The percentage a volume discount gives for this many trucks: the highest step reached. */
export function volumePercent(tiers: Array<{ fromTrucks: number; percent: number }>, trucks: number): number {
  return [...tiers].sort((a, b) => a.fromTrucks - b.fromTrucks).reduce((got, t) => (trucks >= t.fromTrucks ? t.percent : got), 0);
}

/**
 * What a company pays on a plan for a number of trucks, with or without a discount.
 * A discount that lasts a set number of months covers only that share of a yearly bill.
 */
export function priceQuote(input: { plan: PlanPrices; trucks: number; billing: Billing; discount?: DiscountTerms | null }): PriceQuote {
  const { plan, billing, discount } = input;
  const trucks = Math.max(1, Math.floor(input.trucks));
  const billedTrucks = plan.perTruck ? Math.max(trucks, plan.minTrucks ?? 1) : 1;
  const periodMonths = billing === 'YEARLY' ? 12 : 1;
  const list = paise(billing === 'YEARLY' ? (plan.annualPrice ?? plan.monthlyPrice * 12) : plan.monthlyPrice);

  let off = 0;
  if (discount) {
    if (discount.kind === 'PERCENT') off = (list * (discount.percent ?? 0)) / 100;
    else if (discount.kind === 'VOLUME') off = (list * volumePercent(discount.tiers, billedTrucks)) / 100;
    else if (discount.kind === 'AMOUNT_PER_TRUCK') off = paise(discount.amountPerTruck ?? 0) * periodMonths;
    // A discount for the first few months covers only that part of a year paid in one go.
    if (discount.months && billing === 'YEARLY') off = (off * Math.min(discount.months, 12)) / 12;
  }
  off = Math.min(list, Math.max(0, Math.round(off)));
  const net = list - off;

  const fee = paise(plan.onboardingFee ?? 0);
  const feeOff = Math.round((fee * (discount?.implementationPercent ?? 0)) / 100);
  return {
    billing,
    trucks,
    billedTrucks,
    perTruck: { list: rupees(list), discount: rupees(off), net: rupees(net) },
    total: { list: rupees(list * billedTrucks), discount: rupees(off * billedTrucks), net: rupees(net * billedTrucks) },
    percentOff: list ? Math.round((off / list) * 10000) / 100 : 0,
    implementation: { list: rupees(fee), discount: rupees(feeOff), net: rupees(fee - feeOff) },
    firstBill: rupees(net * billedTrucks + fee - feeOff),
    discountMonths: discount?.months ?? null,
  };
}

/** Whether a discount given on `since` still applies on `now`. */
export function discountRunning(discount: { months: number | null; active?: boolean }, since: Date | string | null, now = new Date()): boolean {
  if (!discount.months || !since) return true;
  const end = new Date(since);
  end.setMonth(end.getMonth() + discount.months);
  return now < end;
}

/** A short description of a discount, for lists. */
export function describeDiscount(d: DiscountTerms): string {
  const main =
    d.kind === 'PERCENT' ? `${d.percent}% off each truck`
    : d.kind === 'AMOUNT_PER_TRUCK' ? `₹${(d.amountPerTruck ?? 0).toLocaleString('en-IN')} off each truck a month`
    : d.tiers.map((t) => `${t.percent}% from ${t.fromTrucks} trucks`).join(', ');
  return [main, d.implementationPercent ? `${d.implementationPercent}% off implementation` : '', d.months ? `for the first ${d.months} months` : ''].filter(Boolean).join('; ');
}
