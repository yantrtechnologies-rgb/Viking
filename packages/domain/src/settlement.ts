import { z } from 'zod';
import { EXPENSE_CATEGORIES } from './fuel.js';

/**
 * Phase 4: settlements with fleet owners whose trucks the company runs.
 *
 * Each owner has lease terms: what they earn (a share of each trip's freight, a fixed
 * amount per trip, or a monthly hire per truck) and which costs the company paid on
 * their trucks are charged back to them (fuel, tolls, repairs and so on). Money advanced
 * to the owner during the period is deducted too.
 *
 * Income tax is deducted at source on the earnings (the rule for payments to transport
 * contractors, section 194C of the 1961 Act; the printed line names no section number): none when the owner has declared
 * they own ten trucks or fewer and given their PAN, 1% for an individual or HUF, 2% for
 * others, 20% without a PAN; and none while the payments stay under ₹30,000 a time and
 * ₹1,00,000 in the financial year. Once the year's total crosses ₹1,00,000, tax is due on the
 * whole year's earnings, so the settlement that crosses it also deducts the tax not taken from
 * the earlier ones. The company's CA should confirm these.
 */
export const LEASE_BASES = ['REVENUE_SHARE', 'PER_TRIP', 'FIXED_MONTHLY'] as const;
export type LeaseBasis = (typeof LEASE_BASES)[number];

export const leaseTermsSchema = z
  .object({
    basis: z.enum(LEASE_BASES),
    sharePct: z.number().min(0).max(100).optional(),
    perTripAmount: z.number().min(0).max(1e8).optional(),
    monthlyRent: z.number().min(0).max(1e8).optional(),
    deductFuel: z.boolean().default(true),
    deductCategories: z.array(z.enum(EXPENSE_CATEGORIES)).max(EXPENSE_CATEGORIES.length).default([]),
    tdsDeclaration: z.boolean().default(false),
    effectiveFrom: z.iso.date(),
    notes: z.string().trim().max(500).optional(),
    version: z.number().int().positive().optional(),
  })
  .refine((t) => t.basis !== 'REVENUE_SHARE' || t.sharePct !== undefined, { message: 'Enter the owner’s share of freight', path: ['sharePct'] })
  .refine((t) => t.basis !== 'PER_TRIP' || t.perTripAmount !== undefined, { message: 'Enter the amount per trip', path: ['perTripAmount'] })
  .refine((t) => t.basis !== 'FIXED_MONTHLY' || t.monthlyRent !== undefined, { message: 'Enter the monthly hire per truck', path: ['monthlyRent'] });

export const ownerAdvanceSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(80),
  paidOn: z.iso.date(),
  amount: z.number().positive().max(1e9),
  mode: z.enum(['NEFT', 'RTGS', 'IMPS', 'UPI', 'CHEQUE', 'CASH', 'OTHER']),
  reference: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const settlementDraftSchema = z
  .object({ ownerId: z.uuid(), periodFrom: z.iso.date(), periodTo: z.iso.date() })
  .refine((s) => s.periodTo >= s.periodFrom, { message: 'The period ends before it starts', path: ['periodTo'] });

export const settlementPaySchema = z.object({
  paidOn: z.iso.date(),
  mode: z.enum(['NEFT', 'RTGS', 'IMPS', 'UPI', 'CHEQUE', 'CASH', 'OTHER']),
  reference: z.string().trim().max(80).optional(),
  version: z.number().int().positive(),
});

export const settlementCancelSchema = z.object({ reason: z.string().trim().min(5).max(500), version: z.number().int().positive() });

// ------------------------------------------------------------------ TDS
export const TDS_SINGLE_LIMIT = 30_000;
export const TDS_YEAR_LIMIT = 100_000;

export function tdsRate(owner: { ownerType: string; pan: string | null }, declaration: boolean): number {
  if (!owner.pan) return 20;
  if (declaration) return 0;
  return owner.ownerType === 'INDIVIDUAL' || owner.ownerType === 'HUF' ? 1 : 2;
}

// ------------------------------------------------------------------ calculation
export interface SettlementInputs {
  terms: { basis: LeaseBasis; sharePct: number | null; perTripAmount: number | null; monthlyRent: number | null };
  periodFrom: string;
  periodTo: string;
  trips: Array<{ id: string; tripNo: string; freight: number | null; registrationNo: string | null; endedOn: string }>;
  vehicles: Array<{ id: string; registrationNo: string }>;
  fuel: Array<{ id: string; filledOn: string; amount: number; litres: number; registrationNo: string }>;
  expenses: Array<{ id: string; category: string; amount: number; incurredOn: string; label: string }>;
  advances: Array<{ id: string; kind: 'ADVANCE' | 'CARRY_FORWARD'; paidOn: string; amount: number; reference: string | null }>;
  tdsRatePct: number;
  /** Earnings already settled with this owner earlier in the financial year (for the ₹1,00,000 limit). */
  earnedEarlierThisYear: number;
  /** Tax already deducted from those earlier settlements. Left out: none. */
  tdsEarlierThisYear?: number;
}

export interface SettlementLine {
  kind: 'EARNING' | 'FUEL' | 'EXPENSE' | 'ADVANCE' | 'TDS';
  ref: { tripId?: string; vehicleId?: string; fuelEntryId?: string; expenseId?: string; advanceId?: string };
  description: string;
  /** Positive for what the owner earns, negative for what is deducted. */
  amount: number;
}

export interface SettlementResult {
  lines: SettlementLine[];
  gross: number;
  fuel: number;
  expenses: number;
  advances: number;
  tdsRate: number;
  tds: number;
  net: number;
  skippedTrips: string[];
}

const paise = (x: number) => Math.round(x * 100);

/** Monthly hire for the days of each calendar month that fall in the period. */
export function proratedMonthly(rent: number, from: string, to: string): number {
  let total = 0;
  let cursor = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cursor <= end) {
    const y = cursor.getUTCFullYear();
    const m = cursor.getUTCMonth();
    const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const monthEnd = new Date(Date.UTC(y, m, daysInMonth));
    const last = monthEnd < end ? monthEnd : end;
    const days = Math.round((last.getTime() - cursor.getTime()) / 86_400_000) + 1;
    total += Math.round((paise(rent) * days) / daysInMonth);
    cursor = new Date(Date.UTC(y, m + 1, 1));
  }
  return total / 100;
}

export function computeSettlement(i: SettlementInputs): SettlementResult {
  const lines: SettlementLine[] = [];
  const skippedTrips: string[] = [];
  const t = i.terms;
  if (t.basis === 'FIXED_MONTHLY') {
    for (const v of i.vehicles) {
      const amount = proratedMonthly(t.monthlyRent ?? 0, i.periodFrom, i.periodTo);
      if (amount > 0) lines.push({ kind: 'EARNING', ref: { vehicleId: v.id }, description: `Monthly hire, ${v.registrationNo}, ${i.periodFrom} to ${i.periodTo}`, amount });
    }
  } else {
    for (const trip of i.trips) {
      if (t.basis === 'REVENUE_SHARE') {
        if (trip.freight == null) {
          skippedTrips.push(trip.tripNo);
          continue;
        }
        const amount = Math.round(paise(trip.freight) * (t.sharePct ?? 0) / 100) / 100;
        lines.push({ kind: 'EARNING', ref: { tripId: trip.id }, description: `Trip ${trip.tripNo}${trip.registrationNo ? `, ${trip.registrationNo}` : ''}: ${t.sharePct}% of freight ₹${trip.freight.toFixed(2)}`, amount });
      } else {
        lines.push({ kind: 'EARNING', ref: { tripId: trip.id }, description: `Trip ${trip.tripNo}${trip.registrationNo ? `, ${trip.registrationNo}` : ''}`, amount: t.perTripAmount ?? 0 });
      }
    }
  }
  for (const f of i.fuel) {
    lines.push({ kind: 'FUEL', ref: { fuelEntryId: f.id }, description: `Fuel, ${f.registrationNo}, ${f.filledOn}, ${f.litres} L`, amount: -f.amount });
  }
  for (const e of i.expenses) {
    lines.push({ kind: 'EXPENSE', ref: { expenseId: e.id }, description: `${e.label}, ${e.incurredOn}`, amount: -e.amount });
  }
  for (const a of i.advances) {
    lines.push({ kind: 'ADVANCE', ref: { advanceId: a.id }, description: a.kind === 'CARRY_FORWARD' ? `Balance owed from an earlier settlement` : `Advance paid ${a.paidOn}${a.reference ? `, ${a.reference}` : ''}`, amount: -a.amount });
  }
  const sum = (k: SettlementLine['kind']) => lines.filter((l) => l.kind === k).reduce((s, l) => s + paise(l.amount), 0);
  const gross = sum('EARNING');
  const earlier = paise(i.earnedEarlierThisYear);
  const overYear = earlier + gross > paise(TDS_YEAR_LIMIT);
  const underLimits = gross <= paise(TDS_SINGLE_LIMIT) && !overYear;
  const rate = underLimits ? 0 : i.tdsRatePct;
  // TDS is rounded to the nearest rupee.
  const rupee = (p: number) => Math.round(p / 100) * 100;
  const onThis = rupee((gross * rate) / 100);
  // Over the year's limit, tax is due on everything earned in the year: take now what the
  // earlier settlements did not.
  const missed = overYear ? Math.max(0, rupee((earlier * rate) / 100) - paise(i.tdsEarlierThisYear ?? 0)) : 0;
  const tds = onThis + missed;
  if (onThis > 0) lines.push({ kind: 'TDS', ref: {}, description: `Income tax deducted at source (TDS), ${rate}%`, amount: -onThis / 100 });
  if (missed > 0) lines.push({ kind: 'TDS', ref: {}, description: `Income tax (TDS) on earlier settlements this year, now that the year has crossed ₹1,00,000, ${rate}%`, amount: -missed / 100 });
  const fuel = sum('FUEL');
  const expenses = sum('EXPENSE');
  const advances = sum('ADVANCE');
  return {
    lines,
    gross: gross / 100,
    fuel: -fuel / 100,
    expenses: -expenses / 100,
    advances: -advances / 100,
    tdsRate: rate,
    tds: tds / 100,
    net: (gross + fuel + expenses + advances - tds) / 100,
    skippedTrips,
  };
}
