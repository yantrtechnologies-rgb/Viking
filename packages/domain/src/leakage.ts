/**
 * Revenue protection: money the company has earned but not billed. Each finding moves through
 * identified -> validated -> recovered, or is dismissed with a reason.
 */
import { z } from 'zod';

export const LEAKAGE_KINDS = ['UNBILLED_TRIP', 'CLOSED_WITHOUT_INVOICE', 'NO_FREIGHT', 'CHARGE_NOT_BILLED', 'DETENTION_NOT_BILLED'] as const;
export type LeakageKind = (typeof LEAKAGE_KINDS)[number];
export const LEAKAGE_STATUSES = ['IDENTIFIED', 'VALIDATED', 'RECOVERED', 'DISMISSED'] as const;
export type LeakageStatus = (typeof LEAKAGE_STATUSES)[number];

/** A delivered trip is flagged when it is still not on an invoice this many days after its proof of delivery was verified. */
export const UNBILLED_AFTER_DAYS = 7;
/** How far back the check looks. */
export const LEAKAGE_LOOKBACK_DAYS = 180;

export const leakageValidateSchema = z.object({ note: z.string().trim().max(500).optional() });
export const leakageRecoverSchema = z.object({
  amount: z.number().min(0).max(1e9),
  /** How it was recovered: the invoice or debit note number, or what was agreed. */
  note: z.string().trim().min(3).max(500),
});
export const leakageDismissSchema = z.object({ reason: z.string().trim().min(5).max(500) });

export interface LeakagePipeline {
  identified: { count: number; amount: number };
  validated: { count: number; amount: number };
  /** `amount` is what was actually recovered, which can be less than what was found. */
  recovered: { count: number; amount: number };
  dismissed: { count: number; amount: number };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function leakagePipeline(findings: ReadonlyArray<{ status: string; amount: number; recoveredAmount: number | null }>): LeakagePipeline {
  const of = (status: LeakageStatus, pick: (f: { amount: number; recoveredAmount: number | null }) => number) => {
    const mine = findings.filter((f) => f.status === status);
    return { count: mine.length, amount: round2(mine.reduce((s, f) => s + pick(f), 0)) };
  };
  return {
    identified: of('IDENTIFIED', (f) => f.amount),
    validated: of('VALIDATED', (f) => f.amount),
    recovered: of('RECOVERED', (f) => f.recoveredAmount ?? 0),
    dismissed: of('DISMISSED', (f) => f.amount),
  };
}
