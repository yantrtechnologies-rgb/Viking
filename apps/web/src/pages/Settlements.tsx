import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { EXPENSE_CATEGORIES, LEASE_BASES, type LeaseBasis } from '@viking/domain';
import { api } from '../lib/api';
import { formatDate, formatMoney, humanize } from '../lib/format';
import { useSave } from '../lib/form';
import { useSession } from '../lib/session';
import type { FleetOwner } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Sheet, Status, Table, Td } from '../components/ui';

type SettlementStatus = 'DRAFT' | 'APPROVED' | 'PAID' | 'CANCELLED';
interface Settlement {
  id: string;
  ownerId: string;
  ownerName?: string;
  settlementNo: string | null;
  status: SettlementStatus;
  periodFrom: string;
  periodTo: string;
  basis: LeaseBasis;
  gross: number;
  fuel: number;
  expenses: number;
  advances: number;
  tdsRate: number;
  tds: number;
  net: number;
  skippedTrips: string[];
  preparedBy: string | null;
  approvedAt: string | null;
  paidOn: string | null;
  payMode: string | null;
  payReference: string | null;
  cancelReason: string | null;
  version: number;
}
interface SettlementDetail extends Settlement {
  owner: { name: string; pan: string | null; ownerType: string; address: string | null };
  company: string | null;
  lines: Array<{ id: string; seq: number; kind: 'EARNING' | 'FUEL' | 'EXPENSE' | 'ADVANCE' | 'TDS'; tripId: string | null; description: string; amount: number; active: boolean }>;
}
interface LeaseTerms {
  basis: LeaseBasis;
  sharePct: number | null;
  perTripAmount: number | null;
  monthlyRent: number | null;
  deductFuel: boolean;
  deductCategories: string[];
  tdsDeclaration: boolean;
  effectiveFrom: string;
  notes: string | null;
  version: number;
}
interface Advance {
  id: string;
  kind: 'ADVANCE' | 'CARRY_FORWARD';
  paidOn: string;
  amount: number;
  mode: string | null;
  reference: string | null;
  notes: string | null;
  settledIn: string | null;
}

const PAY_MODES = ['NEFT', 'RTGS', 'IMPS', 'UPI', 'CHEQUE', 'CASH', 'OTHER'] as const;
const KEYS = [['settlements'], ['settlement'], ['lease'], ['advances']];
const localToday = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};
const BASIS_LABEL: Record<LeaseBasis, string> = {
  REVENUE_SHARE: 'Share of freight',
  PER_TRIP: 'Fixed amount per trip',
  FIXED_MONTHLY: 'Monthly hire per truck',
};
const tone = (s: SettlementStatus) => (s === 'PAID' ? 'done' : s === 'APPROVED' ? 'progress' : s === 'CANCELLED' ? 'exception' : 'attention');
const statusLabel = (s: SettlementStatus) => (s === 'APPROVED' ? 'Approved, to pay' : humanize(s));
const modeLabel = (m: string) => (['CHEQUE', 'CASH', 'OTHER'].includes(m) ? humanize(m) : m);

function describeTerms(t: LeaseTerms) {
  const earn =
    t.basis === 'REVENUE_SHARE' ? `${t.sharePct}% of each trip’s freight` : t.basis === 'PER_TRIP' ? `₹${formatMoney(t.perTripAmount ?? 0)} a trip` : `₹${formatMoney(t.monthlyRent ?? 0)} a month for each truck`;
  const less = [t.deductFuel ? 'fuel' : null, ...t.deductCategories.map((c) => humanize(c).toLowerCase())].filter(Boolean);
  return { earn, less: less.length ? `Less ${less.join(', ')} paid by us, and advances.` : 'Less advances only.' };
}

// ------------------------------------------------------------------ list
export function Settlements() {
  const { can, me } = useSession();
  const navigate = useNavigate();
  const [status, setStatus] = useState('');
  const [preparing, setPreparing] = useState(false);
  const q = useQuery({ queryKey: ['settlements', status], queryFn: () => api<{ items: Settlement[] }>(`/v1/settlements${status ? `?status=${status}` : ''}`) });
  const vendor = Boolean(me.fleetOwnerId);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Settlements"
        description={
          vendor
            ? 'What you earned on trips with your trucks, less fuel, tolls and advances paid for you, and what has been paid out.'
            : 'Pay fleet owners for their trucks: earnings under each owner’s lease terms, less fuel, charged-back expenses, advances and TDS.'
        }
        actions={can('settlement:write') && !vendor ? <Button onClick={() => setPreparing(true)}>Prepare settlement</Button> : null}
      />
      {!vendor ? (
        <div className="flex gap-2" role="group" aria-label="Show">
          {[['', 'All'], ['DRAFT', 'Drafts'], ['APPROVED', 'To pay'], ['PAID', 'Paid'], ['CANCELLED', 'Cancelled']].map(([v, l]) => (
            <Button key={v} variant={status === v ? 'primary' : 'secondary'} onClick={() => setStatus(v!)}>{l}</Button>
          ))}
        </div>
      ) : null}
      {q.isLoading ? <Loading /> : q.error ? <ErrorNote error={q.error} /> : !q.data?.items.length ? (
        <Empty title="No settlements yet">
          {vendor ? 'Settlements appear here once the company approves them.' : 'Set lease terms on a fleet owner, then prepare their first settlement.'}
        </Empty>
      ) : (
        <Table head={['Number', ...(vendor ? [] : ['Fleet owner']), 'Period', 'Earned', 'Deductions', 'TDS', 'Net payable', 'Status']}>
          {q.data.items.map((s) => (
            <tr key={s.id} className="cursor-pointer hover:bg-paper/70" onClick={() => navigate(`/settlements/${s.id}`)}>
              <Td><Link to={`/settlements/${s.id}`} className="font-medium tabular-nums text-route hover:underline">{s.settlementNo ?? 'Draft'}</Link></Td>
              {vendor ? null : <Td>{s.ownerName}</Td>}
              <Td className="tabular-nums">{formatDate(s.periodFrom)} to {formatDate(s.periodTo)}</Td>
              <Td className="text-right tabular-nums">{formatMoney(s.gross)}</Td>
              <Td className="text-right tabular-nums">{formatMoney(s.fuel + s.expenses + s.advances)}</Td>
              <Td className="text-right tabular-nums">{s.tds ? formatMoney(s.tds) : '–'}</Td>
              <Td className={`text-right font-medium tabular-nums ${s.net < 0 ? 'text-[#a3341f]' : ''}`}>{formatMoney(s.net)}</Td>
              <Td><Status value={statusLabel(s.status)} tone={tone(s.status)} /></Td>
            </tr>
          ))}
        </Table>
      )}
      {preparing ? <PrepareSettlement onClose={() => setPreparing(false)} /> : null}
    </div>
  );
}

function PrepareSettlement({ onClose, ownerId: fixed }: { onClose: () => void; ownerId?: string }) {
  const navigate = useNavigate();
  const owners = useQuery({ queryKey: ['fleet-owners'], queryFn: () => api<{ items: FleetOwner[] }>('/v1/fleet-owners'), enabled: !fixed });
  const today = localToday();
  const [f, setF] = useState({ ownerId: fixed ?? '', periodFrom: `${today.slice(0, 8)}01`, periodTo: today });
  const save = useSave<object, Settlement>('POST', '/v1/settlements', KEYS, (s) => navigate(`/settlements/${s.id}`));
  return (
    <Sheet
      open
      title="Prepare settlement"
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.isPending} disabled={!f.ownerId} onClick={() => save.mutate(f)}>Work it out</Button></>}
    >
      <div className="flex flex-col gap-4 text-[15px]">
        {!fixed ? (
          <Field label="Fleet owner">
            {(id) => (
              <Select id={id} value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })}>
                <option value="">Choose a fleet owner</option>
                {owners.data?.items.filter((o) => o.status === 'ACTIVE').map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </Select>
            )}
          </Field>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="From" error={save.errors.periodFrom}>{(id) => <Input id={id} type="date" value={f.periodFrom} max={f.periodTo} onChange={(e) => setF({ ...f, periodFrom: e.target.value })} />}</Field>
          <Field label="To" error={save.errors.periodTo}>{(id) => <Input id={id} type="date" value={f.periodTo} min={f.periodFrom} max={today} onChange={(e) => setF({ ...f, periodTo: e.target.value })} />}</Field>
        </div>
        <p className="text-muted">
          Picks up every delivered trip, approved fuel and charged-back expense on the owner’s trucks up to the end date that has not been settled before, and every advance not yet deducted. You can recalculate the draft before it is approved.
        </p>
        {save.error && !Object.keys(save.errors).length ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}

// ------------------------------------------------------------------ one settlement
export function SettlementDetailPage() {
  const { id = '' } = useParams();
  const { can, me } = useSession();
  const navigate = useNavigate();
  const [sheet, setSheet] = useState<'pay' | 'cancel' | 'discard' | null>(null);
  const q = useQuery({ queryKey: ['settlement', id], queryFn: () => api<SettlementDetail>(`/v1/settlements/${id}`) });
  const recalc = useSave<object>('POST', `/v1/settlements/${id}/recalculate`, KEYS);
  const approve = useSave<object>('POST', `/v1/settlements/${id}/approve`, KEYS);
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const s = q.data;
  const vendor = Boolean(me.fleetOwnerId);
  const draft = s.status === 'DRAFT';
  const ownPreparation = s.preparedBy === me.userId;
  const group = (k: SettlementDetail['lines'][number]['kind']) => s.lines.filter((l) => l.kind === k);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link to="/settlements" className="inline-flex items-center gap-1.5 text-[15px] text-route hover:underline"><ArrowLeft className="size-4" aria-hidden /> Settlements</Link>
        <div className="flex flex-wrap gap-2">
          {draft && can('settlement:write') && !vendor ? (
            <>
              <Button variant="secondary" onClick={() => setSheet('discard')}>Discard draft</Button>
              <Button variant="secondary" busy={recalc.isPending} onClick={() => recalc.mutate({ version: s.version })}>Recalculate</Button>
            </>
          ) : null}
          {draft && can('settlement:approve') && !vendor ? (
            <Button busy={approve.isPending} disabled={ownPreparation} title={ownPreparation ? 'Someone other than the person who prepared it must approve it' : undefined} onClick={() => approve.mutate({ version: s.version })}>
              Approve
            </Button>
          ) : null}
          {s.status === 'APPROVED' && can('settlement:approve') && !vendor ? (
            <>
              <Button variant="secondary" onClick={() => setSheet('cancel')}>Cancel settlement</Button>
              <Button onClick={() => setSheet('pay')}>Record payout</Button>
            </>
          ) : null}
          {!draft ? <Button variant="secondary" onClick={() => window.print()}><Printer className="size-4" aria-hidden /> Print</Button> : null}
        </div>
      </div>
      {draft && ownPreparation && can('settlement:approve') ? <p className="text-[15px] text-muted print:hidden">You prepared this draft, so someone else needs to approve it.</p> : null}
      <ErrorNote error={recalc.error ?? approve.error} />

      <article className="mx-auto flex w-full max-w-[860px] flex-col gap-6 rounded-md border border-rule bg-white p-8 print:border-0 print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-rule pb-5">
          <div>
            <p className="text-[14px] text-muted">{s.company ?? 'Settlement statement'}</p>
            <h1 className="text-[26px] font-semibold leading-tight">{s.owner.name}</h1>
            <p className="text-[15px] text-ink-soft">{[humanize(s.owner.ownerType), s.owner.pan ? `PAN ${s.owner.pan}` : 'No PAN on record', s.owner.address].filter(Boolean).join(', ')}</p>
          </div>
          <div className="text-right">
            <p className="text-[20px] font-semibold tabular-nums">{s.settlementNo ?? 'Draft'}</p>
            <p className="text-[15px] tabular-nums">{formatDate(s.periodFrom)} to {formatDate(s.periodTo)}</p>
            <div className="mt-1 print:hidden"><Status value={statusLabel(s.status)} tone={tone(s.status)} /></div>
          </div>
        </header>

        {s.skippedTrips.length ? (
          <p className="rounded-md border border-marigold/60 bg-marigold/10 p-3 text-[15px] print:hidden">
            Trips {s.skippedTrips.join(', ')} have no freight amount, so nothing was earned on them. Add the freight on the trip, then recalculate.
          </p>
        ) : null}

        {([
          ['EARNING', 'Earned'],
          ['FUEL', 'Fuel paid by us'],
          ['EXPENSE', 'Expenses charged to the owner'],
          ['ADVANCE', 'Advances and earlier balances'],
          ['TDS', 'Tax deducted'],
        ] as const).map(([kind, title]) => {
          const rows = group(kind);
          if (!rows.length) return null;
          const total = rows.reduce((t, l) => t + l.amount, 0);
          return (
            <section key={kind} className="flex flex-col gap-1">
              <h2 className="flex justify-between text-[16px] font-semibold">
                <span>{title}</span>
                <span className="tabular-nums">{formatMoney(Math.abs(total))}</span>
              </h2>
              <ul className="flex flex-col divide-y divide-rule-soft text-[15px]">
                {rows.map((l) => (
                  <li key={l.id} className={`flex justify-between gap-4 py-1.5 ${l.active ? '' : 'text-muted line-through'}`}>
                    <span>{l.tripId && !vendor ? <Link to={`/trips/${l.tripId}`} className="hover:underline">{l.description}</Link> : l.description}</span>
                    <span className="shrink-0 tabular-nums">{formatMoney(Math.abs(l.amount))}</span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}

        <dl className="ml-auto grid w-full max-w-[360px] grid-cols-[1fr_auto] gap-x-6 gap-y-1 border-t border-rule pt-4 text-[15px]">
          <dt>Earned</dt><dd className="text-right tabular-nums">{formatMoney(s.gross)}</dd>
          {s.fuel ? (<><dt>Less fuel</dt><dd className="text-right tabular-nums">{formatMoney(s.fuel)}</dd></>) : null}
          {s.expenses ? (<><dt>Less expenses</dt><dd className="text-right tabular-nums">{formatMoney(s.expenses)}</dd></>) : null}
          {s.advances ? (<><dt>Less advances</dt><dd className="text-right tabular-nums">{formatMoney(s.advances)}</dd></>) : null}
          <dt>Less TDS{s.tdsRate ? ` at ${s.tdsRate}%` : ''}</dt><dd className="text-right tabular-nums">{formatMoney(s.tds)}</dd>
          <dt className="border-t-2 border-ink pt-1 text-[17px] font-semibold">{s.net < 0 ? 'Owed by the owner' : 'Net payable'}</dt>
          <dd className="border-t-2 border-ink pt-1 text-right text-[17px] font-semibold tabular-nums">₹{formatMoney(Math.abs(s.net))}</dd>
        </dl>
        {s.net < 0 && s.status !== 'DRAFT' ? <p className="text-[14px] text-muted">This balance is carried into the next settlement.</p> : null}
        {s.status === 'PAID' && s.paidOn && s.payMode && !['NONE', 'CARRIED_FORWARD'].includes(s.payMode) ? (
          <p className="text-[15px]">Paid on {formatDate(s.paidOn)} by {modeLabel(s.payMode)}{s.payReference ? `, reference ${s.payReference}` : ''}.</p>
        ) : null}
        {s.status === 'CANCELLED' ? <p className="text-[15px] text-[#a3341f]">Cancelled: {s.cancelReason}</p> : null}
        {s.tds ? <p className="text-[13px] text-muted">Tax deducted under section 194C of the Income Tax Act is deposited against the owner’s PAN and appears in their Form 26AS.</p> : null}
      </article>

      {sheet === 'pay' ? <PaySettlement s={s} onClose={() => setSheet(null)} /> : null}
      {sheet === 'cancel' ? <CancelSettlement s={s} onClose={() => setSheet(null)} /> : null}
      {sheet === 'discard' ? <DiscardSettlement s={s} onClose={() => setSheet(null)} onDone={() => navigate('/settlements')} /> : null}
    </div>
  );
}

function PaySettlement({ s, onClose }: { s: Settlement; onClose: () => void }) {
  const [f, setF] = useState({ paidOn: localToday(), mode: 'NEFT', reference: '' });
  const save = useSave<object>('POST', `/v1/settlements/${s.id}/pay`, KEYS, onClose);
  return (
    <Sheet
      open
      title={`Pay ₹${formatMoney(s.net)}`}
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.isPending} disabled={f.mode === 'CHEQUE' && !f.reference.trim()} onClick={() => save.mutate({ ...f, reference: f.reference.trim() || undefined, version: s.version })}>Record payout</Button></>}
    >
      <div className="flex flex-col gap-4 text-[15px]">
        <p>Record the payment once it has gone from the bank. This closes the settlement.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Paid on">{(id) => <Input id={id} type="date" value={f.paidOn} max={localToday()} onChange={(e) => setF({ ...f, paidOn: e.target.value })} />}</Field>
          <Field label="How">
            {(id) => <Select id={id} value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{PAY_MODES.map((m) => <option key={m} value={m}>{modeLabel(m)}</option>)}</Select>}
          </Field>
        </div>
        <Field label={f.mode === 'CHEQUE' ? 'Cheque number' : 'Bank reference (UTR)'}>{(id) => <Input id={id} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />}</Field>
        {save.error ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}

function CancelSettlement({ s, onClose }: { s: Settlement; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const save = useSave<object>('POST', `/v1/settlements/${s.id}/cancel`, KEYS, onClose);
  return (
    <Sheet
      open
      title={`Cancel ${s.settlementNo}`}
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Back</Button><Button variant="danger" busy={save.isPending} disabled={reason.trim().length < 5} onClick={() => save.mutate({ reason, version: s.version })}>Cancel settlement</Button></>}
    >
      <div className="flex flex-col gap-4 text-[15px]">
        <p>The settlement stays on record as cancelled. Its trips, fuel, expenses and advances are released so a corrected settlement can include them.</p>
        <Field label="Reason">{(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        {save.error ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}

function DiscardSettlement({ s, onClose, onDone }: { s: Settlement; onClose: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const discard = async () => {
    setBusy(true);
    try {
      await api(`/v1/settlements/${s.id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: ['settlements'] });
      onDone();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return (
    <Sheet
      open
      title="Discard this draft?"
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Keep it</Button><Button variant="danger" busy={busy} onClick={discard}>Discard draft</Button></>}
    >
      <p className="text-[15px]">Nothing has been numbered or paid yet. Everything in it becomes available for the next settlement.</p>
      {error ? <ErrorNote error={error} /> : null}
    </Sheet>
  );
}

// ------------------------------------------------------------------ on the fleet owner page
export function LeaseSection({ ownerId, ownerName }: { ownerId: string; ownerName: string }) {
  const { can, me } = useSession();
  const [sheet, setSheet] = useState<'terms' | 'advance' | 'settle' | null>(null);
  const lease = useQuery({ queryKey: ['lease', ownerId], queryFn: () => api<{ terms: LeaseTerms | null; tdsRate: number }>(`/v1/fleet-owners/${ownerId}/lease-terms`) });
  const advances = useQuery({ queryKey: ['advances', ownerId], queryFn: () => api<{ items: Advance[] }>(`/v1/fleet-owners/${ownerId}/advances`) });
  if (!can('settlement:read')) return null;
  const write = can('settlement:write') && !me.fleetOwnerId;
  const t = lease.data?.terms;
  const d = t ? describeTerms(t) : null;
  const open = advances.data?.items.filter((a) => !a.settledIn) ?? [];
  return (
    <>
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[20px] font-semibold">Lease terms</h2>
          {write ? (
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setSheet('terms')}>{t ? 'Change terms' : 'Set lease terms'}</Button>
              {t ? <Button variant="secondary" onClick={() => setSheet('settle')}>Prepare settlement</Button> : null}
            </div>
          ) : null}
        </div>
        {lease.isLoading ? <Loading /> : !t ? (
          <p className="text-[15px] text-muted">No lease terms yet. Set them to settle with {ownerName}.</p>
        ) : (
          <div className="flex flex-col gap-1 text-[15px]">
            <p className="text-[17px]">{d!.earn}</p>
            <p>{d!.less}</p>
            <p className="text-muted">
              From {formatDate(t.effectiveFrom)}. TDS at {lease.data!.tdsRate}%{t.tdsDeclaration ? ' (declaration of ten trucks or fewer received)' : ''}, once payments pass ₹30,000 at a time or ₹1,00,000 in the year.
            </p>
          </div>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[20px] font-semibold">Advances</h2>
          {write ? <Button variant="secondary" onClick={() => setSheet('advance')}>Record advance</Button> : null}
        </div>
        {advances.isLoading ? <Loading /> : !advances.data?.items.length ? (
          <p className="text-[15px] text-muted">No advances paid.</p>
        ) : (
          <>
            {open.length ? <p className="text-[15px]">₹{formatMoney(open.reduce((s, a) => s + a.amount, 0))} will be deducted in the next settlement.</p> : null}
            <Table head={['Date', 'What', 'Amount', 'Deducted in']}>
              {advances.data.items.map((a) => (
                <tr key={a.id}>
                  <Td className="tabular-nums">{formatDate(a.paidOn)}</Td>
                  <Td>{a.kind === 'CARRY_FORWARD' ? `Balance owed from ${a.reference}` : `${a.mode ? modeLabel(a.mode) : 'Advance'}${a.reference ? `, ${a.reference}` : ''}`}{a.notes && a.kind === 'ADVANCE' ? <span className="block text-[13px] text-muted">{a.notes}</span> : null}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(a.amount)}</Td>
                  <Td className="tabular-nums">{a.settledIn ?? <span className="text-muted">Not yet</span>}</Td>
                </tr>
              ))}
            </Table>
          </>
        )}
      </section>
      {sheet === 'terms' ? <TermsSheet ownerId={ownerId} current={t ?? null} onClose={() => setSheet(null)} /> : null}
      {sheet === 'advance' ? <AdvanceSheet ownerId={ownerId} ownerName={ownerName} onClose={() => setSheet(null)} /> : null}
      {sheet === 'settle' ? <PrepareSettlement ownerId={ownerId} onClose={() => setSheet(null)} /> : null}
    </>
  );
}

function TermsSheet({ ownerId, current, onClose }: { ownerId: string; current: LeaseTerms | null; onClose: () => void }) {
  const [f, setF] = useState({
    basis: current?.basis ?? ('REVENUE_SHARE' as LeaseBasis),
    sharePct: String(current?.sharePct ?? ''),
    perTripAmount: String(current?.perTripAmount ?? ''),
    monthlyRent: String(current?.monthlyRent ?? ''),
    deductFuel: current?.deductFuel ?? true,
    deductCategories: current?.deductCategories ?? ['TOLL'],
    tdsDeclaration: current?.tdsDeclaration ?? false,
    effectiveFrom: current?.effectiveFrom ?? `${localToday().slice(0, 8)}01`,
    notes: current?.notes ?? '',
  });
  const save = useSave<object>('PUT', `/v1/fleet-owners/${ownerId}/lease-terms`, KEYS, onClose);
  const e = save.errors;
  const num = (v: string) => (v === '' ? undefined : Number(v));
  const toggle = (c: string) => setF({ ...f, deductCategories: f.deductCategories.includes(c) ? f.deductCategories.filter((x) => x !== c) : [...f.deductCategories, c] });
  return (
    <Sheet
      open
      title="Lease terms"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            busy={save.isPending}
            onClick={() =>
              save.mutate({
                basis: f.basis,
                sharePct: f.basis === 'REVENUE_SHARE' ? num(f.sharePct) : undefined,
                perTripAmount: f.basis === 'PER_TRIP' ? num(f.perTripAmount) : undefined,
                monthlyRent: f.basis === 'FIXED_MONTHLY' ? num(f.monthlyRent) : undefined,
                deductFuel: f.deductFuel,
                deductCategories: f.deductCategories,
                tdsDeclaration: f.tdsDeclaration,
                effectiveFrom: f.effectiveFrom,
                notes: f.notes.trim() || undefined,
                ...(current ? { version: current.version } : {}),
              })
            }
          >
            Save terms
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-[15px]">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-medium">The owner earns</legend>
          {LEASE_BASES.map((b) => (
            <label key={b} className="flex items-center gap-2">
              <input type="radio" name="basis" checked={f.basis === b} onChange={() => setF({ ...f, basis: b })} className="size-4 accent-route" />
              {BASIS_LABEL[b]}
            </label>
          ))}
        </fieldset>
        {f.basis === 'REVENUE_SHARE' ? (
          <Field label="Owner’s share of freight (%)" error={e.sharePct}>{(id) => <Input id={id} type="number" min={0} max={100} step="0.01" value={f.sharePct} onChange={(x) => setF({ ...f, sharePct: x.target.value })} />}</Field>
        ) : f.basis === 'PER_TRIP' ? (
          <Field label="Amount per trip (₹)" error={e.perTripAmount}>{(id) => <Input id={id} type="number" min={0} step="0.01" value={f.perTripAmount} onChange={(x) => setF({ ...f, perTripAmount: x.target.value })} />}</Field>
        ) : (
          <Field label="Monthly hire per truck (₹)" hint="Part months are paid for the days in the period." error={e.monthlyRent}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} step="0.01" value={f.monthlyRent} onChange={(x) => setF({ ...f, monthlyRent: x.target.value })} />}
          </Field>
        )}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-medium">Deduct from the owner, when we paid</legend>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.deductFuel} onChange={(x) => setF({ ...f, deductFuel: x.target.checked })} className="size-4 accent-route" /> Fuel</label>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2">
            {EXPENSE_CATEGORIES.map((c) => (
              <label key={c} className="flex items-center gap-2">
                <input type="checkbox" checked={f.deductCategories.includes(c)} onChange={() => toggle(c)} className="size-4 accent-route" />
                {humanize(c)}
              </label>
            ))}
          </div>
          <p className="text-[13px] text-muted">Expenses billed on to the customer, or paid by the owner themselves, are never deducted.</p>
        </fieldset>
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={f.tdsDeclaration} onChange={(x) => setF({ ...f, tdsDeclaration: x.target.checked })} className="mt-1 size-4 accent-route" />
          <span>The owner has declared they own ten trucks or fewer (no TDS under section 194C(6), if their PAN is recorded)</span>
        </label>
        <Field label="Terms apply from" error={e.effectiveFrom}>{(id) => <Input id={id} type="date" value={f.effectiveFrom} onChange={(x) => setF({ ...f, effectiveFrom: x.target.value })} />}</Field>
        <Field label="Notes">{(id) => <Input id={id} value={f.notes} onChange={(x) => setF({ ...f, notes: x.target.value })} />}</Field>
        {save.error && !Object.keys(e).length ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}

function AdvanceSheet({ ownerId, ownerName, onClose }: { ownerId: string; ownerName: string; onClose: () => void }) {
  const [key] = useState(() => crypto.randomUUID());
  const [f, setF] = useState({ paidOn: localToday(), amount: '', mode: 'UPI', reference: '', notes: '' });
  const save = useSave<object>('POST', `/v1/fleet-owners/${ownerId}/advances`, KEYS, onClose);
  return (
    <Sheet
      open
      title={`Advance to ${ownerName}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            busy={save.isPending}
            disabled={!(Number(f.amount) > 0)}
            onClick={() => save.mutate({ idempotencyKey: key, paidOn: f.paidOn, amount: Number(f.amount), mode: f.mode, reference: f.reference.trim() || undefined, notes: f.notes.trim() || undefined })}
          >
            Save advance
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-[15px]">
        <p>Money paid to the owner ahead of settlement. It is deducted in their next settlement and cannot be edited afterwards.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount (₹)" error={save.errors.amount}>{(id) => <Input id={id} type="number" min={0} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />}</Field>
          <Field label="Paid on">{(id) => <Input id={id} type="date" value={f.paidOn} max={localToday()} onChange={(e) => setF({ ...f, paidOn: e.target.value })} />}</Field>
          <Field label="How">{(id) => <Select id={id} value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{PAY_MODES.map((m) => <option key={m} value={m}>{modeLabel(m)}</option>)}</Select>}</Field>
          <Field label="Reference">{(id) => <Input id={id} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />}</Field>
        </div>
        <Field label="Notes">{(id) => <Input id={id} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}</Field>
        {save.error && !Object.keys(save.errors).length ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}
