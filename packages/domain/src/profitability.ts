import { z } from 'zod';

/**
 * Phase 5: profitability.
 *
 * A trip's contribution is what it earned less what it cost the company directly:
 *   revenue      freight, plus approved charges billed on to the customer and detention due
 *   fuel         approved fuel on the trip
 *   expenses     approved trip expenses, except those the fleet owner paid themselves
 *   owner hire   on a leased truck, what the owner earns for the trip (from the settlement once
 *                settled, else estimated from the lease terms; monthly hire is counted per truck)
 *   recoveries   fuel and expenses charged back to the fleet owner under the lease
 * Contribution is before drivers' wages, EMIs, insurance, depreciation and office costs, which
 * Viking does not hold; the reports say so.
 */
export const REPORT_GROUPS = ['trip', 'vehicle', 'customer', 'lane', 'owner'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];

export const reportPeriodSchema = z
  .object({ from: z.iso.date(), to: z.iso.date() })
  .refine((p) => p.to >= p.from, { message: 'The period ends before it starts', path: ['to'] });

export interface LeaseForTrip {
  basis: 'REVENUE_SHARE' | 'PER_TRIP' | 'FIXED_MONTHLY';
  sharePct: number | null;
  perTripAmount: number | null;
  deductFuel: boolean;
  deductCategories: string[];
}

export interface TripCostInputs {
  freight: number | null;
  fuel: Array<{ amount: number }>;
  expenses: Array<{ amount: number; category: string; paidBy: string; recoverable: boolean }>;
  /** Present when the truck is leased from a fleet owner. */
  lease: LeaseForTrip | null;
  /** The owner's earning for this trip from an approved settlement, when there is one. */
  settledEarning: number | null;
  /** Detention the customer owes for the trip (after any waiver). */
  detention?: number;
}

export interface TripEconomics {
  revenue: number;
  fuel: number;
  expenses: number;
  ownerHire: number;
  recoveries: number;
  cost: number;
  contribution: number;
  hireEstimated: boolean;
  missingFreight: boolean;
}

const p = (x: number) => Math.round(x * 100);

export function tripEconomics(t: TripCostInputs): TripEconomics {
  const freight = p(t.freight ?? 0);
  const billed = t.expenses.filter((e) => e.recoverable).reduce((s, e) => s + p(e.amount), 0);
  const fuel = t.fuel.reduce((s, f) => s + p(f.amount), 0);
  const companyPaid = t.expenses.filter((e) => e.paidBy !== 'FLEET_OWNER');
  const expenses = companyPaid.reduce((s, e) => s + p(e.amount), 0);
  let ownerHire = 0;
  let recoveries = 0;
  let hireEstimated = false;
  if (t.lease) {
    if (t.settledEarning !== null) ownerHire = p(t.settledEarning);
    else if (t.lease.basis === 'REVENUE_SHARE') {
      ownerHire = Math.round((freight * (t.lease.sharePct ?? 0)) / 100);
      hireEstimated = true;
    } else if (t.lease.basis === 'PER_TRIP') {
      ownerHire = p(t.lease.perTripAmount ?? 0);
      hireEstimated = true;
    }
    if (t.lease.deductFuel) recoveries += fuel;
    recoveries += companyPaid.filter((e) => !e.recoverable && t.lease!.deductCategories.includes(e.category)).reduce((s, e) => s + p(e.amount), 0);
  }
  const revenue = freight + billed + p(t.detention ?? 0);
  const cost = fuel + expenses + ownerHire - recoveries;
  return {
    revenue: revenue / 100,
    fuel: fuel / 100,
    expenses: expenses / 100,
    ownerHire: ownerHire / 100,
    recoveries: recoveries / 100,
    cost: cost / 100,
    contribution: (revenue - cost) / 100,
    hireEstimated,
    missingFreight: t.freight === null,
  };
}

export interface ProfitRow {
  key: string;
  label: string;
  trips: number;
  revenue: number;
  fuel: number;
  expenses: number;
  ownerHire: number;
  recoveries: number;
  cost: number;
  contribution: number;
  /** Contribution as a share of revenue, in per cent; null without revenue. */
  margin: number | null;
  estimated: number;
  missingFreight: number;
}

export function emptyRow(key: string, label: string): ProfitRow {
  return { key, label, trips: 0, revenue: 0, fuel: 0, expenses: 0, ownerHire: 0, recoveries: 0, cost: 0, contribution: 0, margin: null, estimated: 0, missingFreight: 0 };
}

/** Adds a trip (or a monthly hire charge) into a group, keeping paise exact. */
export function addTo(row: ProfitRow, e: Omit<TripEconomics, 'hireEstimated' | 'missingFreight'> & Partial<Pick<TripEconomics, 'hireEstimated' | 'missingFreight'>>, countsAsTrip = true): ProfitRow {
  const k = ['revenue', 'fuel', 'expenses', 'ownerHire', 'recoveries', 'cost', 'contribution'] as const;
  for (const f of k) row[f] = (p(row[f]) + p(e[f])) / 100;
  if (countsAsTrip) row.trips += 1;
  if (e.hireEstimated) row.estimated += 1;
  if (e.missingFreight) row.missingFreight += 1;
  row.margin = row.revenue ? Math.round((row.contribution / row.revenue) * 1000) / 10 : null;
  return row;
}

/** The period of the same length immediately before, for comparison. */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const day = 86_400_000;
  const f = Date.parse(`${from}T00:00:00Z`);
  const t = Date.parse(`${to}T00:00:00Z`);
  const len = Math.round((t - f) / day) + 1;
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: iso(f - len * day), to: iso(f - day) };
}
