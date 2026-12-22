import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { GST_STATES } from '@viking/domain';
import { api } from '../lib/api';
import { formatDate, formatMoney } from '../lib/format';
import { Button, ErrorNote, Loading } from '../components/ui';

interface CreditNoteDetail {
  id: string;
  creditNoteNo: string;
  noteDate: string;
  reason: string;
  taxableValue: number;
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  taxOnReverseCharge: number;
  roundOff: number;
  total: number;
  sacCode: string;
  amountInWords: string;
  invoice: {
    id: string;
    invoiceNo: string | null;
    invoiceDate: string;
    total: number;
    reverseCharge: boolean;
    interState: boolean;
    placeOfSupply: string | null;
    supplier: { legalName?: string; gstin?: string | null; address?: string | null; pan?: string | null } | null;
    buyer: { name?: string; gstin?: string | null; billingAddress?: string | null } | null;
  };
}

const stateLabel = (code: string | null | undefined) => (code ? `${GST_STATES[code] ?? 'State'} (${code})` : 'Not known');

/** A credit note laid out to print or save as PDF, like the tax invoice it corrects. */
export function CreditNotePage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['credit-note', id], queryFn: () => api<CreditNoteDetail>(`/v1/credit-notes/${id}`) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const n = q.data;
  const inv = n.invoice;
  const s = inv.supplier ?? {};
  const b = inv.buyer ?? {};
  const half = n.gstRate / 2;
  const tax = inv.reverseCharge ? 0 : n.cgst + n.sgst + n.igst;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link to={`/invoices/${inv.id}`} className="inline-flex items-center gap-1.5 text-[15px] text-route hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> Invoice {inv.invoiceNo}
        </Link>
        <Button onClick={() => window.print()}><Printer className="size-4" aria-hidden /> Print or save as PDF</Button>
      </div>
      <article className="mx-auto w-full max-w-[860px] bg-surface p-8 text-[14px] leading-relaxed text-ink shadow-[0_0_0_1px_var(--color-rule)] print:max-w-none print:p-0 print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-6 border-b-2 border-ink pb-4">
          <div>
            <p className="text-[20px] font-semibold leading-tight">{s.legalName}</p>
            {s.address ? <p className="max-w-[44ch] text-ink-soft">{s.address}</p> : null}
            <p className="tabular-nums">GSTIN {s.gstin ?? 'not set'}{s.pan ? `, PAN ${s.pan}` : ''}</p>
          </div>
          <div className="text-right">
            <p className="font-plate text-[24px] font-bold leading-none tracking-[0.02em]">Credit note</p>
            <dl className="mt-2 grid grid-cols-[auto_auto] justify-end gap-x-3 tabular-nums">
              <dt className="text-muted">Number</dt><dd className="font-medium">{n.creditNoteNo}</dd>
              <dt className="text-muted">Date</dt><dd>{formatDate(n.noteDate)}</dd>
            </dl>
          </div>
        </header>

        <section className="grid gap-6 border-b border-rule py-4 sm:grid-cols-2">
          <div>
            <p className="text-[13px] text-muted">Issued to</p>
            <p className="text-[16px] font-medium">{b.name}</p>
            {b.billingAddress ? <p className="text-ink-soft">{b.billingAddress}</p> : null}
            <p className="tabular-nums">{b.gstin ? `GSTIN ${b.gstin}` : 'Unregistered'}</p>
          </div>
          <dl className="grid grid-cols-[auto_1fr] content-start gap-x-4">
            <dt className="text-muted">Against invoice</dt><dd className="tabular-nums">{inv.invoiceNo}, {formatDate(inv.invoiceDate)}</dd>
            <dt className="text-muted">Invoice amount</dt><dd className="tabular-nums">₹{formatMoney(inv.total)}</dd>
            <dt className="text-muted">Place of supply</dt><dd>{stateLabel(inv.placeOfSupply)}</dd>
            <dt className="text-muted">Reverse charge</dt><dd>{inv.reverseCharge ? 'Yes' : 'No'}</dd>
          </dl>
        </section>

        <table className="mt-4 w-full border-collapse">
          <thead>
            <tr className="border-b border-ink text-left text-[13px] text-muted">
              <th className="py-2 pr-2 font-medium">Reason for the credit</th>
              <th className="py-2 pr-2 font-medium">SAC</th>
              <th className="py-2 pr-2 text-right font-medium">Taxable value</th>
              {inv.interState
                ? <th className="py-2 pr-2 text-right font-medium">IGST {n.gstRate}%</th>
                : (<><th className="py-2 pr-2 text-right font-medium">CGST {half}%</th><th className="py-2 pr-2 text-right font-medium">SGST {half}%</th></>)}
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-rule-soft align-top">
              <td className="py-2 pr-2">{n.reason}</td>
              <td className="py-2 pr-2 tabular-nums">{n.sacCode}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{formatMoney(n.taxableValue)}</td>
              {inv.interState
                ? <td className="py-2 pr-2 text-right tabular-nums">{formatMoney(n.igst)}</td>
                : (<><td className="py-2 pr-2 text-right tabular-nums">{formatMoney(n.cgst)}</td><td className="py-2 pr-2 text-right tabular-nums">{formatMoney(n.sgst)}</td></>)}
            </tr>
          </tbody>
        </table>

        <section className="mt-4 flex flex-wrap justify-between gap-6">
          <div className="max-w-[46ch] flex-1">
            <p className="text-[13px] text-muted">Amount in words</p>
            <p className="font-medium">{n.amountInWords}</p>
            {inv.reverseCharge ? (
              <p className="mt-3 rounded border border-rule p-2">
                The tax on this reduction, ₹{formatMoney(n.taxOnReverseCharge)} at {n.gstRate}%, falls under reverse charge: the recipient reduces the GST they pay on the invoice. It is not part of the amount credited.
              </p>
            ) : null}
          </div>
          <dl className="grid min-w-[280px] grid-cols-[1fr_auto] gap-x-6 gap-y-1 tabular-nums">
            <dt className="text-ink-soft">Taxable value</dt><dd className="text-right">{formatMoney(n.taxableValue)}</dd>
            {inv.reverseCharge ? (
              <><dt className="text-ink-soft">GST (reverse charge)</dt><dd className="text-right">0.00</dd></>
            ) : inv.interState ? (
              <><dt className="text-ink-soft">IGST {n.gstRate}%</dt><dd className="text-right">{formatMoney(n.igst)}</dd></>
            ) : (
              <><dt className="text-ink-soft">CGST {half}%</dt><dd className="text-right">{formatMoney(n.cgst)}</dd><dt className="text-ink-soft">SGST {half}%</dt><dd className="text-right">{formatMoney(n.sgst)}</dd></>
            )}
            {n.roundOff ? (<><dt className="text-ink-soft">Round off</dt><dd className="text-right">{formatMoney(n.roundOff)}</dd></>) : null}
            <dt className="border-t-2 border-ink pt-1 text-[16px] font-semibold">Amount credited</dt>
            <dd className="border-t-2 border-ink pt-1 text-right text-[16px] font-semibold">₹{formatMoney(n.total)}</dd>
          </dl>
        </section>
        {tax > 0 ? <p className="mt-3 text-ink-soft">GST of ₹{formatMoney(tax)} charged on the invoice is reduced by this credit note.</p> : null}

        <footer className="mt-8 flex flex-wrap items-end justify-end gap-6 border-t border-rule pt-4">
          <div className="text-right">
            <p>For {s.legalName}</p>
            <p className="mt-10 border-t border-ink pt-1 text-[13px] text-muted">Authorised signatory</p>
          </div>
        </footer>
      </article>
    </div>
  );
}
