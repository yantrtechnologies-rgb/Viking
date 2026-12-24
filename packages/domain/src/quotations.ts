/**
 * Quotations: a price offered to a customer for a job, which becomes a trip once accepted.
 * Also the customer's credit position, checked before more work is taken on.
 */
import { z } from 'zod';

export const QUOTATION_STATUSES = ['DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'CONVERTED'] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];

const text = (max: number) => z.string().trim().max(max);

export const quotationSchema = z.object({
  customerId: z.uuid(),
  origin: text(120).min(2),
  destination: text(120).min(2),
  goodsSummary: text(500).optional(),
  vehicleType: text(60).optional(),
  weightKg: z.number().positive().max(200_000).optional(),
  /** Left out, the price comes from the customer's rate card when a lane fits. */
  amount: z.number().min(0).max(1e10).optional(),
  validUntil: z.iso.date(),
  notes: text(2000).optional(),
});
export type QuotationInput = z.infer<typeof quotationSchema>;

export const quotationUpdateSchema = quotationSchema.omit({ customerId: true }).extend({ amount: z.number().min(0).max(1e10), version: z.number().int().positive() });
export const quotationMoveSchema = z.object({ version: z.number().int().positive() });
export const quotationDeclineSchema = z.object({ reason: text(500).min(3), version: z.number().int().positive() });
export const quotationConvertSchema = z.object({ plannedStart: z.iso.datetime({ offset: true }).optional(), version: z.number().int().positive() });

/** A quotation past its last day can no longer be sent or accepted until its date is extended. */
export function quotationExpired(q: { status: string; validUntil: string }, today: string): boolean {
  return (q.status === 'DRAFT' || q.status === 'SENT') && q.validUntil < today;
}

export interface CreditPosition {
  creditLimit: number | null;
  /** Issued invoices not yet paid. */
  outstanding: number;
  /** Freight of trips booked or delivered but not yet invoiced. */
  unbilled: number;
  exposure: number;
  /** Null when the customer has no credit limit. */
  available: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function creditPosition(creditLimit: number | null, outstanding: number, unbilled: number): CreditPosition {
  const exposure = round2(outstanding + unbilled);
  return { creditLimit, outstanding: round2(outstanding), unbilled: round2(unbilled), exposure, available: creditLimit == null ? null : round2(creditLimit - exposure) };
}

/** Whether taking on a job of this amount would put the customer over their limit. */
export function overCredit(p: CreditPosition, amount: number): { over: boolean; by: number } {
  if (p.available == null) return { over: false, by: 0 };
  const by = round2(amount - p.available);
  return { over: by > 0, by: Math.max(by, 0) };
}
