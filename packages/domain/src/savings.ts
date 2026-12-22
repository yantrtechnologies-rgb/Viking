import { z } from 'zod';

/**
 * Phase 5: savings measurement, ROI and scorecards.
 *
 * Savings (spec G13): each entry has one category and one source record, and a source can back
 * only one entry, so nothing is counted twice. Entries move ESTIMATED -> VALIDATED -> VERIFIED
 * (or REJECTED); verifying needs a different person from the one who validated. Fuel savings are
 * measured against the company's approved baseline, per kilometre, so a busier month does not
 * look like a worse one.
 */
export const SAVINGS_CATEGORIES = ['FUEL_EFFICIENCY', 'FUEL_CLAIM_REJECTED', 'EXPENSE_CLAIM_REJECTED', 'CARGO_LOSS_RECOVERED', 'OTHER'] as const;
export type SavingsCategory = (typeof SAVINGS_CATEGORIES)[number];
export const SAVINGS_SOURCES = ['VEHICLE_MONTH', 'FUEL_ENTRY', 'EXPENSE', 'DISCREPANCY', 'MANUAL'] as const;
export type SavingsSource = (typeof SAVINGS_SOURCES)[number];
export const SAVINGS_STATUSES = ['ESTIMATED', 'VALIDATED', 'VERIFIED', 'REJECTED'] as const;
export type SavingsStatus = (typeof SAVINGS_STATUSES)[number];

/** Which source each category must come from. */
export const CATEGORY_SOURCE: Record<SavingsCategory, SavingsSource> = {
  FUEL_EFFICIENCY: 'VEHICLE_MONTH',
  FUEL_CLAIM_REJECTED: 'FUEL_ENTRY',
  EXPENSE_CLAIM_REJECTED: 'EXPENSE',
  CARGO_LOSS_RECOVERED: 'DISCREPANCY',
  OTHER: 'MANUAL',
};

export const baselineSchema = z.object({
  effectiveFrom: z.iso.date(),
  /** Fleet average before Viking, the yardstick for fuel savings. */
  kmPerLitre: z.number().positive().max(50),
  /** Monthly figures before Viking, used to sense-check savings and prefill the ROI calculator. */
  monthlyFuelSpend: z.number().min(0).max(1e10).optional(),
  monthlyClaims: z.number().min(0).max(1e10).optional(),
  monthlyCargoLoss: z.number().min(0).max(1e10).optional(),
  notes: z.string().trim().max(2000).optional(),
});
export type Baseline = z.infer<typeof baselineSchema>;

export const savingsEntrySchema = z
  .object({
    category: z.enum(SAVINGS_CATEGORIES),
    sourceId: z.uuid().optional(),
    /** 'YYYY-MM' for fuel efficiency, which is measured per truck per month. */
    sourcePeriod: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
    amount: z.number().positive().max(1e9),
    occurredOn: z.iso.date(),
    basis: z.string().trim().min(3).max(1000),
  })
  .refine((e) => e.category === 'OTHER' || e.sourceId, { message: 'Choose the record this saving comes from', path: ['sourceId'] })
  .refine((e) => (e.category === 'FUEL_EFFICIENCY') === Boolean(e.sourcePeriod), { message: 'Fuel efficiency is measured for a month', path: ['sourcePeriod'] });

export const savingsStatusSchema = z
  .object({
    status: z.enum(['VALIDATED', 'VERIFIED', 'REJECTED']),
    note: z.string().trim().max(1000).optional(),
    version: z.number().int().positive(),
  })
  .refine((s) => s.status !== 'REJECTED' || (s.note && s.note.length >= 3), { message: 'Say why it is rejected', path: ['note'] });

export function canMove(from: SavingsStatus, to: SavingsStatus): boolean {
  if (to === 'VALIDATED') return from === 'ESTIMATED';
  if (to === 'VERIFIED') return from === 'VALIDATED';
  if (to === 'REJECTED') return from === 'ESTIMATED' || from === 'VALIDATED';
  return false;
}

/** Mileage by the full-to-full method: odometer distance between the first and last full-tank fills, over the litres after the first. */
export function fullToFull(fills: Array<{ litres: number; amount: number; odometerKm: number | null; fullTank: boolean }>) {
  const odo = fills.filter((f) => f.odometerKm !== null && f.fullTank);
  if (odo.length < 2) return null;
  const km = odo[odo.length - 1]!.odometerKm! - odo[0]!.odometerKm!;
  const after = odo.slice(1);
  const litres = after.reduce((s, f) => s + f.litres, 0);
  const amount = after.reduce((s, f) => s + f.amount, 0);
  if (km <= 0 || litres <= 0) return null;
  return { km, litres: Math.round(litres * 100) / 100, kmpl: Math.round((km / litres) * 100) / 100, pricePerLitre: Math.round((amount / litres) * 100) / 100 };
}

/** Litres and money saved against the baseline for the distance actually driven. Never negative. */
export function fuelSaving(km: number, litres: number, pricePerLitre: number, baselineKmpl: number) {
  const expectedLitres = km / baselineKmpl;
  const saved = Math.max(0, expectedLitres - litres);
  return { expectedLitres: Math.round(expectedLitres * 100) / 100, litresSaved: Math.round(saved * 100) / 100, amount: Math.round(saved * pricePerLitre * 100) / 100 };
}

// ---------------------------------------------------------------- ROI calculator
const pct = z.number().min(0).max(100);
const caseSchema = z.object({ fuelPct: pct, claimsPct: pct, cargoLossPct: pct, billingPct: pct });
export const ROI_CASES = ['low', 'base', 'high'] as const;
export type RoiCase = (typeof ROI_CASES)[number];

export const DEFAULT_ROI_RATES: Record<RoiCase, z.infer<typeof caseSchema>> = {
  low: { fuelPct: 3, claimsPct: 15, cargoLossPct: 20, billingPct: 0.5 },
  base: { fuelPct: 6, claimsPct: 30, cargoLossPct: 40, billingPct: 1 },
  high: { fuelPct: 10, claimsPct: 50, cargoLossPct: 60, billingPct: 2 },
};

const money = z.number().min(0).max(1e10);
export const roiInputsSchema = z.object({
  fleetSize: z.number().int().min(1).max(100_000),
  horizonMonths: z.number().int().min(3).max(60).default(24),
  oneTimeCost: money.default(0),
  monthlyCostPerTruck: money.default(0),
  monthlyFixedCost: money.default(0),
  monthlyFuelSpend: money.default(0),
  monthlyClaims: money.default(0),
  monthlyCargoLoss: money.default(0),
  monthlyFreight: money.default(0),
  rates: z.object({ low: caseSchema, base: caseSchema, high: caseSchema }).default(DEFAULT_ROI_RATES),
});
export type RoiInputs = z.infer<typeof roiInputsSchema>;
export const roiScenarioSchema = z.object({ name: z.string().trim().min(2).max(120), inputs: roiInputsSchema });

export interface RoiResult {
  case: RoiCase;
  fuel: number;
  claims: number;
  cargoLoss: number;
  billing: number;
  monthlySaving: number;
  monthlyCost: number;
  netMonthly: number;
  totalSaving: number;
  totalCost: number;
  net: number;
  /** Months to earn back the one-time cost; 0 with none; null if it never pays back. */
  paybackMonths: number | null;
  roiPct: number | null;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

export function computeRoi(i: RoiInputs): RoiResult[] {
  const monthlyCost = r2(i.fleetSize * i.monthlyCostPerTruck + i.monthlyFixedCost);
  return ROI_CASES.map((k) => {
    const r = i.rates[k];
    const fuel = r2((i.monthlyFuelSpend * r.fuelPct) / 100);
    const claims = r2((i.monthlyClaims * r.claimsPct) / 100);
    const cargoLoss = r2((i.monthlyCargoLoss * r.cargoLossPct) / 100);
    const billing = r2((i.monthlyFreight * r.billingPct) / 100);
    const monthlySaving = r2(fuel + claims + cargoLoss + billing);
    const netMonthly = r2(monthlySaving - monthlyCost);
    const totalSaving = r2(monthlySaving * i.horizonMonths);
    const totalCost = r2(monthlyCost * i.horizonMonths + i.oneTimeCost);
    const net = r2(totalSaving - totalCost);
    const paybackMonths = i.oneTimeCost === 0 ? (netMonthly >= 0 ? 0 : null) : netMonthly > 0 ? Math.round((i.oneTimeCost / netMonthly) * 10) / 10 : null;
    return { case: k, fuel, claims, cargoLoss, billing, monthlySaving, monthlyCost, netMonthly, totalSaving, totalCost, net, paybackMonths, roiPct: totalCost ? Math.round((net / totalCost) * 1000) / 10 : null };
  });
}

// ---------------------------------------------------------------- scorecards
export interface ScoreFactor {
  key: string;
  label: string;
  /** The measurement in words, e.g. "9 of 10 trips on time". */
  value: string;
  /** 0–100, or null when there is no data, in which case the factor is left out of the score. */
  score: number | null;
  weight: number;
  /** How the score is worked out. */
  rule: string;
}

export function overallScore(factors: ScoreFactor[]): number | null {
  const used = factors.filter((f) => f.score !== null);
  const w = used.reduce((s, f) => s + f.weight, 0);
  if (!w) return null;
  return Math.round(used.reduce((s, f) => s + f.score! * f.weight, 0) / w);
}

export const ratio = (good: number, of: number) => (of ? Math.round((good / of) * 100) : null);
export const clampScore = (x: number) => Math.max(0, Math.min(100, Math.round(x)));
