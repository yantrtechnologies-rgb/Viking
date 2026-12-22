import { z } from 'zod';
import { GSTIN_PATTERN } from './schemas.js';

/**
 * Phase 4: GST invoicing for road freight (goods transport agency, SAC 9965 / 996791).
 *
 * Since 22 September 2025 a GTA chooses once a year between
 *  - reverse charge: the customer pays 5% GST; the invoice shows it but does not collect it;
 *  - forward charge at 5% without input tax credit;
 *  - forward charge at 18% with input tax credit.
 * The regime and rate are company settings, not code, so a change in the law or the
 * company's choice is a settings change. The company's CA should confirm the settings.
 */
export const GST_REGIMES = ['RCM', 'FCM_5', 'FCM_18'] as const;
export type GstRegime = (typeof GST_REGIMES)[number];
export const DEFAULT_GST_RATE: Record<GstRegime, number> = { RCM: 5, FCM_5: 5, FCM_18: 18 };

export const billingSettingsSchema = z.object({
  legalName: z.string().trim().min(2).max(160),
  gstRegime: z.enum(GST_REGIMES),
  gstRate: z.number().min(0).max(28),
  sacCode: z.string().trim().regex(/^[0-9]{4,8}$/, 'SAC code is 4 to 8 digits').default('996791'),
  invoicePrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,5}$/, '1 to 5 letters or digits'),
  pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'invalid PAN').optional(),
  bankName: z.string().trim().max(120).optional(),
  bankAccountNo: z.string().trim().regex(/^[0-9]{6,20}$/, '6 to 20 digits').optional(),
  bankIfsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'invalid IFSC').optional(),
  terms: z.string().trim().max(1000).optional(),
});

export const invoiceDraftSchema = z.object({
  customerId: z.uuid(),
  branchId: z.uuid().optional(),
  tripIds: z.array(z.uuid()).min(1).max(200),
  invoiceDate: z.iso.date().optional(),
  includeCharges: z.boolean().default(true),
  notes: z.string().trim().max(1000).optional(),
});

export const invoiceUpdateSchema = z.object({
  tripIds: z.array(z.uuid()).min(1).max(200).optional(),
  invoiceDate: z.iso.date().optional(),
  includeCharges: z.boolean().optional(),
  notes: z.string().trim().max(1000).optional(),
  version: z.number().int().positive(),
});

export const invoiceIssueSchema = z.object({ version: z.number().int().positive() });
export const invoiceCancelSchema = z.object({ reason: z.string().trim().min(5).max(500), version: z.number().int().positive() });

// ------------------------------------------------------------------ helpers
/** State code from a GSTIN: its first two digits. */
export function gstinState(gstin: string | null | undefined): string | null {
  return gstin && GSTIN_PATTERN.test(gstin) ? gstin.slice(0, 2) : null;
}

/** Indian financial year of a date (April to March) as "2627" for 2026-27. */
export function financialYear(isoDate: string): string {
  const [y, m] = isoDate.split('-').map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${String(start % 100).padStart(2, '0')}${String((start + 1) % 100).padStart(2, '0')}`;
}

/** GST rule 46: at most 16 characters, unique in the financial year. */
export function invoiceNumber(prefix: string, fy: string, seq: number): string {
  const n = `${prefix}/${fy}/${String(seq).padStart(4, '0')}`;
  if (n.length > 16) throw new Error(`Invoice number ${n} is longer than 16 characters`);
  return n;
}

const paise = (x: number) => Math.round(x * 100);
const rupees = (p: number) => p / 100;

export interface InvoiceLineInput {
  tripId: string | null;
  kind: 'FREIGHT' | 'CHARGE' | 'DETENTION';
  description: string;
  sacCode: string;
  taxableValue: number;
}

export interface ComputedLine extends InvoiceLineInput {
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
}

export interface InvoiceTotals {
  lines: ComputedLine[];
  interState: boolean;
  reverseCharge: boolean;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  /** Tax the customer pays directly to the government under reverse charge (shown, not collected). */
  taxOnReverseCharge: number;
  roundOff: number;
  total: number;
}

/**
 * Works out GST for each line and the invoice total.
 * Intra-state supplies split the rate equally into CGST and SGST; inter-state supplies carry IGST.
 * Under reverse charge the invoice total excludes the tax, which is stated separately.
 * The total is rounded to the nearest rupee with the difference shown as round-off.
 */
export function computeInvoice(
  input: InvoiceLineInput[],
  opts: { regime: GstRegime; rate: number; supplierState: string | null; placeOfSupplyState: string | null },
): InvoiceTotals {
  const interState = Boolean(opts.supplierState && opts.placeOfSupplyState && opts.supplierState !== opts.placeOfSupplyState);
  const reverseCharge = opts.regime === 'RCM';
  const lines = input.map((l): ComputedLine => {
    const base = paise(l.taxableValue);
    const tax = Math.round((base * opts.rate) / 100);
    if (interState) return { ...l, taxableValue: rupees(base), gstRate: opts.rate, cgst: 0, sgst: 0, igst: rupees(tax) };
    // Split in paise so CGST + SGST always equals the full tax.
    const half = Math.floor(tax / 2);
    return { ...l, taxableValue: rupees(base), gstRate: opts.rate, cgst: rupees(tax - half), sgst: rupees(half), igst: 0 };
  });
  const sum = (f: (l: ComputedLine) => number) => lines.reduce((s, l) => s + paise(f(l)), 0);
  const taxable = sum((l) => l.taxableValue);
  const cgst = sum((l) => l.cgst);
  const sgst = sum((l) => l.sgst);
  const igst = sum((l) => l.igst);
  const tax = cgst + sgst + igst;
  const beforeRound = taxable + (reverseCharge ? 0 : tax);
  const rounded = Math.round(beforeRound / 100) * 100;
  return {
    lines,
    interState,
    reverseCharge,
    taxableValue: rupees(taxable),
    cgst: rupees(cgst),
    sgst: rupees(sgst),
    igst: rupees(igst),
    taxOnReverseCharge: reverseCharge ? rupees(tax) : 0,
    roundOff: rupees(rounded - beforeRound),
    total: rupees(rounded),
  };
}

// ------------------------------------------------------------------ amount in words (Indian system)
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowHundred(n: number): string {
  return n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
}

function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? belowHundred(r) : ''].filter(Boolean).join(' ');
}

function wholeInWords(n: number): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${wholeInWords(crore)} Crore`);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (rest) parts.push(belowThousand(rest));
  return parts.join(' ');
}

/** "Rupees One Lakh Twenty Thousand and Fifty Paise Only" */
export function amountInWords(amount: number): string {
  const p = Math.round(Math.abs(amount) * 100);
  const r = Math.floor(p / 100);
  const ps = p % 100;
  return `Rupees ${wholeInWords(r)}${ps ? ` and ${belowHundred(ps)} Paise` : ''} Only`;
}

/** GST state codes (first two digits of a GSTIN), for the place of supply on invoices. */
export const GST_STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
};

// ------------------------------------------------------------------ payments and credit notes
export const PAYMENT_MODES = ['NEFT', 'RTGS', 'IMPS', 'UPI', 'CHEQUE', 'CASH', 'OTHER'] as const;

const allocationSchema = z.object({ invoiceId: z.uuid(), amount: z.number().positive().max(1e12) });

export const paymentSchema = z
  .object({
    idempotencyKey: z.string().trim().min(8).max(80),
    customerId: z.uuid(),
    receivedOn: z.iso.date(),
    mode: z.enum(PAYMENT_MODES),
    reference: z.string().trim().max(80).optional(),
    /** What reached the bank. */
    amount: z.number().min(0).max(1e12),
    /** Income tax the customer deducted at source (section 194C); settles invoices like money does. */
    tdsAmount: z.number().min(0).max(1e12).default(0),
    /** Explicit split across invoices; without it the money settles the oldest invoices first. */
    allocations: z.array(allocationSchema).max(200).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .refine((p) => p.amount + p.tdsAmount > 0, { message: 'Enter the amount received or the TDS deducted', path: ['amount'] })
  .refine((p) => p.mode !== 'CHEQUE' || (p.reference && p.reference.length > 0), { message: 'Enter the cheque number', path: ['reference'] });

export const allocateSchema = z.object({ allocations: z.array(allocationSchema).min(1).max(200), version: z.number().int().positive() });
export const reversePaymentSchema = z.object({ reason: z.string().trim().min(5).max(500), version: z.number().int().positive() });

export const creditNoteSchema = z.object({
  /** Reduction in the taxable value; GST is reduced in the same proportion as the invoice. */
  taxableValue: z.number().positive().max(1e12),
  reason: z.string().trim().min(5).max(500),
  noteDate: z.iso.date().optional(),
});

/** Splits an amount across open invoices, oldest first. */
export function allocateOldestFirst(amount: number, open: Array<{ id: string; balance: number }>): Array<{ invoiceId: string; amount: number }> {
  let left = Math.round(amount * 100);
  const out: Array<{ invoiceId: string; amount: number }> = [];
  for (const inv of open) {
    if (left <= 0) break;
    const take = Math.min(left, Math.round(inv.balance * 100));
    if (take > 0) {
      out.push({ invoiceId: inv.id, amount: take / 100 });
      left -= take;
    }
  }
  return out;
}

export const AGEING_BUCKETS = ['current', 'd1_30', 'd31_60', 'd61_90', 'over90'] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];

/** Ageing by days past the due date. */
export function ageingBucket(dueDate: string, asOf: string): AgeingBucket {
  const days = Math.floor((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000);
  if (days <= 0) return 'current';
  if (days <= 30) return 'd1_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'over90';
}
