/**
 * The page a customer opens from a customer page link: no account, read-only, all of their
 * consignments with this transporter and what they owe. Loaded on its own (see main.tsx).
 */
import { useEffect, useState } from 'react';
import type { PublicStage } from '@viking/domain';
import { getConfig } from '../lib/config';
import { formatDate, formatDateTime, formatRupees } from '../lib/format';
import { Plate } from '../components/ui';

interface Consignment {
  tripNo: string;
  goods: string | null;
  truck: string | null;
  from: string | null;
  to: string | null;
}
interface PortalView {
  transporter: string;
  customer: string;
  active: Array<Consignment & { stage: PublicStage; plannedStart: string | null }>;
  delivered: Array<Consignment & { deliveredAt: string }>;
  invoices: Array<{ invoiceNo: string; invoiceDate: string; dueDate: string; total: number; balance: number; overdue: boolean }>;
  outstanding: number;
  overdue: number;
  deliveredDays: number;
  expiresAt: string;
}

const STAGE: Record<PublicStage, string> = {
  PLANNED: 'Booked; a truck is being arranged',
  TRUCK_ASSIGNED: 'Truck assigned',
  LOADING: 'Being loaded',
  ON_THE_WAY: 'On the way',
  AT_DELIVERY: 'At the delivery point',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};
const route = (c: Consignment) => (c.from && c.to ? `${c.from} to ${c.to}` : (c.from ?? c.to ?? ''));

export function PortalPage({ token }: { token: string }) {
  const [view, setView] = useState<PortalView | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    document.title = 'Your consignments';
    let stop = false;
    const load = async () => {
      try {
        const res = await fetch(`${getConfig().apiUrl}/public/portal/${encodeURIComponent(token)}`, { cache: 'no-store' });
        const body = await res.json().catch(() => ({}));
        if (stop) return;
        if (!res.ok) {
          setGone(body.message ?? 'This link cannot be opened.');
          return;
        }
        setView(body as PortalView);
        setOffline(false);
      } catch {
        if (!stop) setOffline(true);
      }
    };
    void load();
    const timer = setInterval(load, 5 * 60_000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [token]);

  if (gone) {
    return (
      <main className="mx-auto flex min-h-screen max-w-[560px] flex-col justify-center gap-3 px-6">
        <h1 className="text-[24px] font-semibold">This page is not available</h1>
        <p className="text-[16px] text-ink-soft">{gone}</p>
      </main>
    );
  }
  if (!view) {
    return (
      <main className="mx-auto max-w-[560px] px-6 py-16 text-[16px] text-muted" aria-busy="true">
        {offline ? 'No connection. Trying again in a few minutes.' : 'Opening your consignments'}
      </main>
    );
  }

  return (
    <main className="mx-auto flex max-w-[720px] flex-col gap-8 px-5 pb-12 pt-8">
      <header className="flex flex-col gap-1">
        <p className="text-[14px] text-muted">{view.transporter}</p>
        <h1 className="text-[28px] font-semibold leading-tight">{view.customer}</h1>
        <p className="text-[15px] text-ink-soft">
          {view.active.length ? `${view.active.length} ${view.active.length === 1 ? 'consignment' : 'consignments'} under way` : 'Nothing under way right now'}
          {view.outstanding > 0 ? `, ${formatRupees(view.outstanding)} to pay` : ', nothing to pay'}
          {view.overdue > 0 ? ` (${formatRupees(view.overdue)} past its due date)` : ''}.
        </p>
      </header>

      <section className="flex flex-col gap-3">
        <h2 className="text-[18px] font-semibold">Under way</h2>
        {view.active.length ? (
          <ul className="flex flex-col gap-2">
            {view.active.map((c) => (
              <li key={c.tripNo} className="flex flex-col gap-1 border border-rule bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[16px] font-medium">{STAGE[c.stage]}</span>
                  {c.truck ? <Plate reg={c.truck} size="sm" /> : null}
                </div>
                <span className="text-[15px]">{route(c)}</span>
                <span className="text-[13px] text-muted">
                  Consignment {c.tripNo}
                  {c.goods ? `, ${c.goods}` : ''}
                  {c.stage === 'PLANNED' && c.plannedStart ? `, planned for ${formatDateTime(c.plannedStart)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[15px] text-muted">New bookings appear here as soon as the transporter enters them.</p>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-[18px] font-semibold">Invoices to pay</h2>
        {view.invoices.length ? (
          <ul className="flex flex-col divide-y divide-rule border border-rule bg-surface">
            {view.invoices.map((i) => (
              <li key={i.invoiceNo} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 p-4">
                <span className="flex flex-col">
                  <span className="text-[16px] font-medium tabular-nums">{i.invoiceNo}</span>
                  <span className={`text-[13px] ${i.overdue ? 'font-medium text-signal' : 'text-muted'}`}>
                    Dated {formatDate(i.invoiceDate)}, {i.overdue ? 'was due' : 'due'} {formatDate(i.dueDate)}
                  </span>
                </span>
                <span className="flex flex-col items-end">
                  <span className="text-[16px] font-medium tabular-nums">{formatRupees(i.balance)}</span>
                  {i.balance !== i.total ? <span className="text-[13px] text-muted">of {formatRupees(i.total)}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[15px] text-muted">No unpaid invoices.</p>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-[18px] font-semibold">Delivered in the last {view.deliveredDays} days</h2>
        {view.delivered.length ? (
          <ul className="flex flex-col divide-y divide-rule border border-rule bg-surface">
            {view.delivered.map((c) => (
              <li key={c.tripNo} className="flex flex-col gap-0.5 p-4">
                <span className="text-[15px] font-medium">{route(c)}</span>
                <span className="text-[13px] text-muted">
                  Consignment {c.tripNo}, delivered {formatDateTime(c.deliveredAt)}
                  {c.truck ? `, truck ${c.truck}` : ''}
                  {c.goods ? `, ${c.goods}` : ''}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[15px] text-muted">Nothing delivered in this time.</p>
        )}
      </section>

      <footer className="border-t border-rule pt-4 text-[13px] text-muted">
        This page shows only your own consignments and invoices. Anyone with this link can open it, so share it only with people who should see them. The link works until {formatDateTime(view.expiresAt)}.
      </footer>
    </main>
  );
}
