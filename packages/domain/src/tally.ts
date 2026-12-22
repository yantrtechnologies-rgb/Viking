import { z } from 'zod';
import { GST_STATES, gstinState } from './billing.js';

/**
 * Phase 4: Tally connector.
 *
 * Tally runs on a computer in the client's office, which the cloud cannot reach. So Viking
 * writes Tally's own XML import format, and the accountant imports it in Tally
 * (Gateway of Tally > Import > Masters, then Transactions). Ledger names come from the
 * company's settings so the vouchers land in the ledgers they already use.
 *
 * Every voucher carries a GUID made from Viking's own record id, and Viking keeps a record of
 * what was exported, so the same item is not sent twice by accident.
 *
 * Postings (Dr is negative in Tally XML, with ISDEEMEDPOSITIVE Yes):
 *   Sales invoice   Dr customer (bill: invoice no)   Cr freight income, Cr output GST, round off
 *   Credit note     Dr freight income, Dr output GST  Cr customer (against the invoice)
 *   Receipt         Dr bank or cash, Dr TDS receivable  Cr customer (against invoices, rest on account)
 *   Advance paid    Dr fleet owner  Cr bank or cash
 *   Settlement      Dr lorry hire (earned)  Cr recoveries (fuel and expenses), Cr TDS payable, Cr fleet owner
 *   Payout          Dr fleet owner  Cr bank or cash
 * Advances are already on the owner's ledger, so the settlement journal does not repeat them,
 * and a balance carried forward needs no voucher: it is simply what the owner's ledger shows.
 */
export const tallySettingsSchema = z.object({
  companyName: z.string().trim().min(1).max(120),
  customerGroup: z.string().trim().min(1).max(80).default('Sundry Debtors'),
  ownerGroup: z.string().trim().min(1).max(80).default('Sundry Creditors'),
  freightIncomeLedger: z.string().trim().min(1).max(80).default('Freight Income'),
  cgstLedger: z.string().trim().min(1).max(80).default('Output CGST'),
  sgstLedger: z.string().trim().min(1).max(80).default('Output SGST'),
  igstLedger: z.string().trim().min(1).max(80).default('Output IGST'),
  roundOffLedger: z.string().trim().min(1).max(80).default('Round Off'),
  bankLedger: z.string().trim().min(1).max(80).default('Bank Account'),
  cashLedger: z.string().trim().min(1).max(80).default('Cash'),
  tdsReceivableLedger: z.string().trim().min(1).max(80).default('TDS Receivable'),
  lorryHireLedger: z.string().trim().min(1).max(80).default('Lorry Hire Charges'),
  recoveriesLedger: z.string().trim().min(1).max(80).default('Fuel and Expenses Recovered'),
  tdsPayableLedger: z.string().trim().min(1).max(80).default('TDS Payable 194C'),
  salesVoucherType: z.string().trim().min(1).max(60).default('Sales'),
  creditNoteVoucherType: z.string().trim().min(1).max(60).default('Credit Note'),
  receiptVoucherType: z.string().trim().min(1).max(60).default('Receipt'),
  paymentVoucherType: z.string().trim().min(1).max(60).default('Payment'),
  journalVoucherType: z.string().trim().min(1).max(60).default('Journal'),
});
export type TallySettings = z.infer<typeof tallySettingsSchema>;

export const TALLY_KINDS = ['INVOICE', 'CREDIT_NOTE', 'RECEIPT', 'ADVANCE', 'SETTLEMENT', 'PAYOUT'] as const;
export type TallyKind = (typeof TALLY_KINDS)[number];

export const tallyExportSchema = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    kinds: z.array(z.enum(TALLY_KINDS)).min(1).max(TALLY_KINDS.length).default([...TALLY_KINDS]),
    includeExported: z.boolean().default(false),
  })
  .refine((e) => e.to >= e.from, { message: 'The period ends before it starts', path: ['to'] });

// ------------------------------------------------------------------ XML
export function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
const tag = (name: string, value: string | number | null | undefined) => (value === null || value === undefined || value === '' ? '' : `<${name}>${xmlEscape(String(value))}</${name}>`);
const tallyDate = (iso: string) => iso.replace(/-/g, '');
const amt = (paise: number) => (paise / 100).toFixed(2);
const toPaise = (x: number) => Math.round(x * 100);

/** A GUID-shaped id Tally keeps on the voucher, derived from Viking's record. */
export const tallyGuid = (kind: TallyKind, id: string) => `viking-${kind.toLowerCase()}-${id}`;

export interface LedgerMaster {
  name: string;
  group: string;
  gstin?: string | null;
  address?: string | null;
  pan?: string | null;
}

export function ledgerXml(l: LedgerMaster): string {
  const state = gstinState(l.gstin);
  return (
    `<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${xmlEscape(l.name)}" ACTION="Create">` +
    `<NAME.LIST><NAME>${xmlEscape(l.name)}</NAME></NAME.LIST>` +
    tag('PARENT', l.group) +
    '<ISBILLWISEON>Yes</ISBILLWISEON>' +
    (l.address ? `<ADDRESS.LIST TYPE="String"><ADDRESS>${xmlEscape(l.address)}</ADDRESS></ADDRESS.LIST>` : '') +
    (l.gstin ? `${tag('PARTYGSTIN', l.gstin)}<GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>` : '') +
    tag('LEDSTATENAME', state ? GST_STATES[state] : null) +
    tag('INCOMETAXNUMBER', l.pan) +
    '</LEDGER></TALLYMESSAGE>'
  );
}

export interface VoucherEntry {
  ledger: string;
  /** Positive is a debit, negative a credit, in rupees. */
  amount: number;
  bills?: Array<{ name: string; type: 'New Ref' | 'Agst Ref' | 'On Account'; amount: number }>;
}

export interface Voucher {
  kind: TallyKind;
  sourceId: string;
  voucherType: string;
  number: string;
  date: string;
  party?: string;
  narration: string;
  reference?: string | null;
  entries: VoucherEntry[];
}

/** Debits and credits of a voucher, in paise; they must add up to nothing. */
export function voucherImbalance(v: Voucher): number {
  return v.entries.reduce((s, e) => s + toPaise(e.amount), 0);
}

export function voucherXml(v: Voucher): string {
  if (voucherImbalance(v) !== 0) throw new Error(`Voucher ${v.number} does not balance`);
  const entries = v.entries
    .filter((e) => toPaise(e.amount) !== 0)
    .map((e) => {
      const debit = toPaise(e.amount) > 0;
      // Tally writes debits as negative amounts.
      const bills = (e.bills ?? [])
        .filter((b) => toPaise(b.amount) !== 0)
        .map((b) => `<BILLALLOCATIONS.LIST>${b.type === 'On Account' ? '' : tag('NAME', b.name)}${tag('BILLTYPE', b.type)}${tag('AMOUNT', amt(-toPaise(b.amount)))}</BILLALLOCATIONS.LIST>`)
        .join('');
      return `<ALLLEDGERENTRIES.LIST>${tag('LEDGERNAME', e.ledger)}<ISDEEMEDPOSITIVE>${debit ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>${tag('AMOUNT', amt(-toPaise(e.amount)))}${bills}</ALLLEDGERENTRIES.LIST>`;
    })
    .join('');
  return (
    `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER REMOTEID="${xmlEscape(tallyGuid(v.kind, v.sourceId))}" VCHTYPE="${xmlEscape(v.voucherType)}" ACTION="Create" OBJVIEW="Accounting Voucher View">` +
    tag('DATE', tallyDate(v.date)) +
    tag('GUID', tallyGuid(v.kind, v.sourceId)) +
    tag('VOUCHERTYPENAME', v.voucherType) +
    tag('VOUCHERNUMBER', v.number) +
    tag('REFERENCE', v.reference) +
    tag('PARTYLEDGERNAME', v.party) +
    tag('NARRATION', v.narration) +
    '<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>' +
    entries +
    '</VOUCHER></TALLYMESSAGE>'
  );
}

export function tallyEnvelope(companyName: string, report: 'All Masters' | 'Vouchers', messages: string[]): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>' +
    `<REQUESTDESC><REPORTNAME>${report}</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${xmlEscape(companyName)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>` +
    `<REQUESTDATA>\n${messages.join('\n')}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n`
  );
}

// ------------------------------------------------------------------ vouchers from Viking records
const moneyLedger = (s: TallySettings, mode: string | null) => (mode === 'CASH' ? s.cashLedger : s.bankLedger);

export function invoiceVoucher(
  s: TallySettings,
  i: { id: string; invoiceNo: string; invoiceDate: string; customer: string; taxableValue: number; cgst: number; sgst: number; igst: number; roundOff: number; total: number; reverseCharge: boolean; tripNos: string[] },
): Voucher {
  return {
    kind: 'INVOICE',
    sourceId: i.id,
    voucherType: s.salesVoucherType,
    number: i.invoiceNo,
    date: i.invoiceDate,
    party: i.customer,
    narration: `Freight for trips ${i.tripNos.join(', ')}${i.reverseCharge ? '. GST payable by the recipient under reverse charge.' : ''}`,
    entries: [
      { ledger: i.customer, amount: i.total, bills: [{ name: i.invoiceNo, type: 'New Ref', amount: i.total }] },
      { ledger: s.freightIncomeLedger, amount: -i.taxableValue },
      // Under reverse charge the customer pays the GST to the government; none is billed.
      ...(i.reverseCharge ? [] : [
        { ledger: s.cgstLedger, amount: -i.cgst },
        { ledger: s.sgstLedger, amount: -i.sgst },
        { ledger: s.igstLedger, amount: -i.igst },
      ]),
      { ledger: s.roundOffLedger, amount: -i.roundOff },
    ],
  };
}

export function creditNoteVoucher(
  s: TallySettings,
  n: { id: string; creditNoteNo: string; noteDate: string; customer: string; invoiceNo: string; reason: string; taxableValue: number; cgst: number; sgst: number; igst: number; roundOff: number; total: number; reverseCharge: boolean },
): Voucher {
  return {
    kind: 'CREDIT_NOTE',
    sourceId: n.id,
    voucherType: s.creditNoteVoucherType,
    number: n.creditNoteNo,
    date: n.noteDate,
    party: n.customer,
    reference: n.invoiceNo,
    narration: `Against invoice ${n.invoiceNo}: ${n.reason}`,
    entries: [
      { ledger: s.freightIncomeLedger, amount: n.taxableValue },
      ...(n.reverseCharge ? [] : [
        { ledger: s.cgstLedger, amount: n.cgst },
        { ledger: s.sgstLedger, amount: n.sgst },
        { ledger: s.igstLedger, amount: n.igst },
      ]),
      { ledger: s.roundOffLedger, amount: n.roundOff },
      { ledger: n.customer, amount: -n.total, bills: [{ name: n.invoiceNo, type: 'Agst Ref', amount: -n.total }] },
    ],
  };
}

export function receiptVoucher(
  s: TallySettings,
  p: { id: string; receiptNo: string; receivedOn: string; customer: string; mode: string; reference: string | null; amount: number; tdsAmount: number; allocations: Array<{ invoiceNo: string; amount: number }> },
): Voucher {
  const settled = p.amount + p.tdsAmount;
  const allocated = p.allocations.reduce((t, a) => t + toPaise(a.amount), 0);
  const onAccount = toPaise(settled) - allocated;
  return {
    kind: 'RECEIPT',
    sourceId: p.id,
    voucherType: s.receiptVoucherType,
    number: p.receiptNo,
    date: p.receivedOn,
    party: p.customer,
    reference: p.reference,
    narration: `Received by ${p.mode}${p.reference ? ` ${p.reference}` : ''}${p.tdsAmount ? `; TDS ₹${p.tdsAmount.toFixed(2)} deducted by the customer` : ''}`,
    entries: [
      { ledger: moneyLedger(s, p.mode), amount: p.amount },
      { ledger: s.tdsReceivableLedger, amount: p.tdsAmount },
      {
        ledger: p.customer,
        amount: -settled,
        bills: [
          ...p.allocations.map((a) => ({ name: a.invoiceNo, type: 'Agst Ref' as const, amount: -a.amount })),
          ...(onAccount > 0 ? [{ name: p.receiptNo, type: 'On Account' as const, amount: -onAccount / 100 }] : []),
        ],
      },
    ],
  };
}

export function advanceVoucher(s: TallySettings, a: { id: string; paidOn: string; owner: string; amount: number; mode: string | null; reference: string | null; number: string }): Voucher {
  return {
    kind: 'ADVANCE',
    sourceId: a.id,
    voucherType: s.paymentVoucherType,
    number: a.number,
    date: a.paidOn,
    party: a.owner,
    reference: a.reference,
    narration: `Advance to fleet owner${a.mode ? ` by ${a.mode}` : ''}${a.reference ? ` ${a.reference}` : ''}`,
    entries: [
      { ledger: a.owner, amount: a.amount, bills: [{ name: a.number, type: 'On Account', amount: a.amount }] },
      { ledger: moneyLedger(s, a.mode), amount: -a.amount },
    ],
  };
}

export function settlementVoucher(
  s: TallySettings,
  x: { id: string; settlementNo: string; date: string; owner: string; periodFrom: string; periodTo: string; gross: number; fuel: number; expenses: number; tds: number; tdsRate: number },
): Voucher {
  const toOwner = (toPaise(x.gross) - toPaise(x.fuel) - toPaise(x.expenses) - toPaise(x.tds)) / 100;
  return {
    kind: 'SETTLEMENT',
    sourceId: x.id,
    voucherType: s.journalVoucherType,
    number: x.settlementNo,
    date: x.date,
    party: x.owner,
    narration: `Lease settlement ${x.settlementNo}, ${x.periodFrom} to ${x.periodTo}${x.tds ? `; TDS under section 194C at ${x.tdsRate}%` : ''}`,
    entries: [
      { ledger: s.lorryHireLedger, amount: x.gross },
      { ledger: s.recoveriesLedger, amount: -(toPaise(x.fuel) + toPaise(x.expenses)) / 100 },
      { ledger: s.tdsPayableLedger, amount: -x.tds },
      { ledger: x.owner, amount: -toOwner, bills: [{ name: x.settlementNo, type: 'New Ref', amount: -toOwner }] },
    ],
  };
}

export function payoutVoucher(s: TallySettings, x: { id: string; settlementNo: string; paidOn: string; owner: string; net: number; mode: string; reference: string | null }): Voucher {
  return {
    kind: 'PAYOUT',
    sourceId: x.id,
    voucherType: s.paymentVoucherType,
    number: `${x.settlementNo}/P`,
    date: x.paidOn,
    party: x.owner,
    reference: x.reference,
    narration: `Payment of settlement ${x.settlementNo} by ${x.mode}${x.reference ? ` ${x.reference}` : ''}`,
    entries: [
      { ledger: x.owner, amount: x.net, bills: [{ name: x.settlementNo, type: 'Agst Ref', amount: x.net }] },
      { ledger: moneyLedger(s, x.mode), amount: -x.net },
    ],
  };
}
