import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { formatMoney } from '../lib/format';
import { ErrorNote, Loading, Table, Td } from '../components/ui';
import { PeriodPicker, presetPeriods } from './Profitability';

interface Figures {
  tripsDelivered: number;
  revenue: number;
  contribution: number;
  margin: number | null;
  invoiced: number;
  collected: number;
  fuelSpend: number;
}
interface Overview {
  from: string;
  to: string;
  previous: Figures & { from: string; to: string };
  current: Figures & {
    invoices: number;
    tdsDeducted: number;
    fuelLitres: number;
    estimated: number;
    missingFreight: number;
    topCustomers: Array<{ key: string; label: string; revenue: number; contribution: number; margin: number | null; trips: number }>;
    lossTrips: Array<{ id: string; tripNo: string; lane: string; contribution: number }>;
  };
  now: {
    outstanding: number;
    overdue: number;
    attention: {
      documentsExpiring: number;
      fuelToApprove: number;
      expensesToApprove: number;
      openDiscrepancies: number;
      settlementDrafts: number;
      settlementsToPay: number;
      settlementsToPayAmount: number;
      tripsToInvoice: number;
      tripsToInvoiceAmount: number;
    };
  };
}

function change(now: number, before: number) {
  if (!before) return null;
  const pct = Math.round(((now - before) / Math.abs(before)) * 100);
  return pct;
}

function Figure({ label, value, before, money = true }: { label: string; value: number; before?: number; money?: boolean }) {
  const pct = before === undefined ? null : change(value, before);
  return (
    <div>
      <p className="text-[30px] font-semibold leading-none tabular-nums">{money ? `₹${formatMoney(Math.round(value))}` : value}</p>
      <p className="mt-2 text-[15px] text-muted">{label}</p>
      {pct !== null ? <p className={`mt-0.5 text-[13px] tabular-nums ${pct < 0 ? 'text-[#a3341f]' : 'text-route'}`}>{pct > 0 ? '+' : ''}{pct}% on the period before</p> : null}
    </div>
  );
}

/** Money and work for the period, on the overview page, for people who can see reports. */
export function BusinessSummary() {
  const [period, setPeriod] = useState(() => {
    const p = presetPeriods()[0]!;
    return { from: p.from, to: p.to };
  });
  const q = useQuery({ queryKey: ['overview', period], queryFn: () => api<Overview>(`/v1/reports/overview?from=${period.from}&to=${period.to}`) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const o = q.data;
  const a = o.now.attention;
  const todo = [
    a.tripsToInvoice ? { to: '/invoices', text: `${a.tripsToInvoice} delivered ${a.tripsToInvoice === 1 ? 'trip' : 'trips'} to invoice, ₹${formatMoney(a.tripsToInvoiceAmount)}` } : null,
    o.now.overdue ? { to: '/receivables', text: `₹${formatMoney(o.now.overdue)} overdue from customers` } : null,
    a.fuelToApprove || a.expensesToApprove ? { to: '/costs', text: `${a.fuelToApprove + a.expensesToApprove} fuel and expense entries to approve` } : null,
    a.settlementsToPay ? { to: '/settlements', text: `${a.settlementsToPay} fleet-owner ${a.settlementsToPay === 1 ? 'settlement' : 'settlements'} to pay, ₹${formatMoney(a.settlementsToPayAmount)}` } : null,
    a.settlementDrafts ? { to: '/settlements', text: `${a.settlementDrafts} settlement ${a.settlementDrafts === 1 ? 'draft' : 'drafts'} to approve` } : null,
    a.openDiscrepancies ? { to: '/discrepancies', text: `${a.openDiscrepancies} open goods ${a.openDiscrepancies === 1 ? 'discrepancy' : 'discrepancies'}` } : null,
  ].filter((x): x is { to: string; text: string } => Boolean(x));
  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 className="text-[20px] font-semibold">Business</h2>
        <PeriodPicker value={period} onChange={setPeriod} />
      </div>
      <div className="grid grid-cols-2 border-y border-rule lg:grid-cols-4 [&>*]:border-rule [&>*]:px-6 [&>*]:py-5 [&>*:nth-child(odd)]:pl-0 [&>*:nth-child(even)]:border-l lg:[&>*:nth-child(3)]:border-l lg:[&>*:nth-child(3)]:pl-6">
        <Figure label={`Revenue from ${o.current.tripsDelivered} delivered ${o.current.tripsDelivered === 1 ? 'trip' : 'trips'}`} value={o.current.revenue} before={o.previous.revenue} />
        <Figure label={`Contribution${o.current.margin !== null ? `, ${o.current.margin}% margin` : ''}`} value={o.current.contribution} before={o.previous.contribution} />
        <Figure label={`Invoiced (${o.current.invoices} ${o.current.invoices === 1 ? 'invoice' : 'invoices'})`} value={o.current.invoiced} before={o.previous.invoiced} />
        <Figure label="Collected" value={o.current.collected} before={o.previous.collected} />
      </div>
      <p className="text-[15px] text-muted">
        Customers owe ₹{formatMoney(o.now.outstanding)} today. Fuel in the period: {Math.round(o.current.fuelLitres).toLocaleString('en-IN')} litres, ₹{formatMoney(o.current.fuelSpend)}.{' '}
        <Link to="/profitability" className="text-route hover:underline">See profitability</Link>
      </p>

      <div className="grid gap-8 lg:grid-cols-2">
        <div className="flex flex-col gap-3">
          <h3 className="text-[17px] font-semibold">Needs your attention</h3>
          {todo.length ? (
            <ul className="flex flex-col divide-y divide-rule-soft border-y border-rule text-[15px]">
              {todo.map((t) => (
                <li key={t.text} className="py-2.5"><Link to={t.to} className="hover:text-route hover:underline">{t.text}</Link></li>
              ))}
            </ul>
          ) : (
            <p className="text-[15px] text-muted">Nothing waiting.</p>
          )}
          {o.current.lossTrips.length ? (
            <>
              <h3 className="mt-2 text-[17px] font-semibold">Trips that lost money</h3>
              <ul className="flex flex-col divide-y divide-rule-soft border-y border-rule text-[15px]">
                {o.current.lossTrips.map((t) => (
                  <li key={t.id} className="flex justify-between gap-4 py-2">
                    <Link to={`/trips/${t.id}`} className="hover:text-route hover:underline"><span className="tabular-nums">{t.tripNo}</span>, {t.lane}</Link>
                    <span className="tabular-nums text-[#a3341f]">₹{formatMoney(t.contribution)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
        <div className="flex flex-col gap-3">
          <h3 className="text-[17px] font-semibold">Top customers</h3>
          {o.current.topCustomers.length ? (
            <Table head={['Customer', 'Trips', 'Revenue', 'Margin']}>
              {o.current.topCustomers.map((c) => (
                <tr key={c.key}>
                  <Td>{c.label}</Td>
                  <Td className="text-right tabular-nums">{c.trips}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(c.revenue)}</Td>
                  <Td className={`text-right tabular-nums ${c.margin !== null && c.margin < 0 ? 'text-[#a3341f]' : ''}`}>{c.margin === null ? '–' : `${c.margin}%`}</Td>
                </tr>
              ))}
            </Table>
          ) : (
            <p className="text-[15px] text-muted">No delivered trips in this period.</p>
          )}
        </div>
      </div>
    </section>
  );
}
