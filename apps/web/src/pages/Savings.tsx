import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { SavingsCategory, SavingsStatus } from '@viking/domain';
import { api } from '../lib/api';
import { formatDate, formatMoney } from '../lib/format';
import { useSave } from '../lib/form';
import { useSession } from '../lib/session';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Sheet, Status, Table, Td } from '../components/ui';
import { PeriodPicker, presetPeriods } from './Profitability';

const CATEGORY_LABEL: Record<SavingsCategory, string> = {
  FUEL_EFFICIENCY: 'Better mileage',
  FUEL_CLAIM_REJECTED: 'Fuel claim stopped',
  EXPENSE_CLAIM_REJECTED: 'Expense claim stopped',
  CARGO_LOSS_RECOVERED: 'Goods recovered',
  OTHER: 'Other',
};
const STATUS_TONE: Record<SavingsStatus, 'neutral' | 'progress' | 'done' | 'exception'> = { ESTIMATED: 'neutral', VALIDATED: 'progress', VERIFIED: 'done', REJECTED: 'exception' };

interface BaselineRow {
  id: string;
  versionNo: number;
  effectiveFrom: string;
  status: 'DRAFT' | 'APPROVED' | 'WITHDRAWN';
  metrics: { kmPerLitre: number; monthlyFuelSpend?: number; monthlyClaims?: number; monthlyCargoLoss?: number; notes?: string };
  approvedAt: string | null;
  version: number;
}
interface Candidate { category: SavingsCategory; sourceId: string; sourcePeriod?: string; amount: number; occurredOn: string; label: string; basis: string }
interface Entry { id: string; category: SavingsCategory; amount: number; occurredOn: string; basis: string; status: SavingsStatus; note: string | null; validatedBy: string | null; version: number }
interface SavingsList {
  items: Entry[];
  totals: { estimated: number; validated: number; verified: number; rejected: number };
  byCategory: Array<{ category: SavingsCategory; verified: number; pending: number }>;
}

const KEYS = [['savings'], ['savings-candidates'], ['savings-baselines'], ['roi-actuals']];

export function Savings() {
  const { can } = useSession();
  const [period, setPeriod] = useState(() => {
    const fy = presetPeriods()[2]!;
    return { from: fy.from, to: fy.to };
  });
  const qs = `from=${period.from}&to=${period.to}`;
  const list = useQuery({ queryKey: ['savings', period], queryFn: () => api<SavingsList>(`/v1/savings?${qs}`) });
  const candidates = useQuery({ queryKey: ['savings-candidates', period], queryFn: () => api<{ items: Candidate[]; noBaseline: boolean }>(`/v1/savings/candidates?${qs}`), enabled: can('savings:write') });
  const [other, setOther] = useState(false);
  const [rejecting, setRejecting] = useState<Entry | null>(null);
  const record = useSave<object>('POST', '/v1/savings', KEYS);
  const move = useSave<{ id: string; status: string; version: number; note?: string }>('POST', (b) => `/v1/savings/${b.id}/status`, KEYS, () => setRejecting(null));

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Savings"
        description="Money Viking helped keep, each saving tied to one record so nothing is counted twice. A saving is estimated when found, validated by the office, and verified by the company admin."
        actions={can('savings:write') ? <Button variant="secondary" onClick={() => setOther(true)}>Record another saving</Button> : null}
      />
      <Baselines />
      <PeriodPicker value={period} onChange={setPeriod} />
      {list.isLoading ? <Loading /> : list.error ? <ErrorNote error={list.error} /> : list.data ? (
        <>
          <section aria-label="Totals" className="grid grid-cols-2 divide-x divide-rule border-y border-rule lg:grid-cols-4">
            {([['Verified', list.data.totals.verified], ['Validated, awaiting verification', list.data.totals.validated], ['Estimated, to check', list.data.totals.estimated], ['Rejected', list.data.totals.rejected]] as const).map(([l, v], i) => (
              <div key={l} className="px-6 py-5 first:pl-0">
                <p className={`text-[28px] font-semibold leading-none tabular-nums ${i === 0 ? 'text-route' : ''}`}>₹{formatMoney(v)}</p>
                <p className="mt-2 text-[15px] text-muted">{l}</p>
              </div>
            ))}
          </section>
          {list.data.byCategory.length ? (
            <p className="text-[15px] text-muted">
              {list.data.byCategory.map((c) => `${CATEGORY_LABEL[c.category]}: ₹${formatMoney(c.verified)} verified${c.pending ? `, ₹${formatMoney(c.pending)} to check` : ''}`).join('. ')}.
            </p>
          ) : null}
        </>
      ) : null}

      {can('savings:write') ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-[20px] font-semibold">Found in your records</h2>
          {candidates.isLoading ? <Loading /> : candidates.error ? <ErrorNote error={candidates.error} /> : (
            <>
              {candidates.data?.noBaseline ? <p className="text-[15px] text-[#8a5a00]">Some months have no approved baseline, so their mileage savings cannot be measured.</p> : null}
              {!candidates.data?.items.length ? (
                <p className="text-[15px] text-muted">Nothing new in this period. Rejected claims, recovered goods and months of better mileage show here once they happen.</p>
              ) : (
                <Table head={['Saving', 'How it is worked out', 'Amount', '']}>
                  {candidates.data.items.map((c) => (
                    <tr key={`${c.category}:${c.sourceId}:${c.sourcePeriod ?? ''}`}>
                      <Td><span className="font-medium">{CATEGORY_LABEL[c.category]}</span><span className="block text-[13px] text-muted">{c.label}, {formatDate(c.occurredOn)}</span></Td>
                      <Td className="max-w-[46ch] text-[14px] text-ink-soft">{c.basis}</Td>
                      <Td className="text-right tabular-nums">{formatMoney(c.amount)}</Td>
                      <Td className="text-right">
                        <Button variant="secondary" busy={record.isPending && (record.variables as { sourceId?: string })?.sourceId === c.sourceId} onClick={() => record.mutate({ category: c.category, sourceId: c.sourceId, sourcePeriod: c.sourcePeriod, amount: c.amount, occurredOn: c.occurredOn, basis: c.basis })}>Count it</Button>
                      </Td>
                    </tr>
                  ))}
                </Table>
              )}
              {record.error ? <ErrorNote error={record.error} /> : null}
            </>
          )}
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-[20px] font-semibold">Counted savings</h2>
        {!list.data?.items.length ? (
          <Empty title="No savings counted in this period">Count the savings Viking finds in your records, or record one yourself.</Empty>
        ) : (
          <Table head={['Date', 'Saving', 'Amount', 'Status', '']}>
            {list.data.items.map((e) => (
              <tr key={e.id}>
                <Td className="whitespace-nowrap">{formatDate(e.occurredOn)}</Td>
                <Td>
                  <span className="font-medium">{CATEGORY_LABEL[e.category]}</span>
                  <span className="block max-w-[56ch] text-[13px] text-muted">{e.basis}{e.note ? ` Note: ${e.note}` : ''}</span>
                </Td>
                <Td className="text-right tabular-nums">{formatMoney(e.amount)}</Td>
                <Td><Status value={e.status} tone={STATUS_TONE[e.status]} /></Td>
                <Td className="whitespace-nowrap text-right">
                  {e.status === 'ESTIMATED' && can('savings:write') ? <Button variant="secondary" onClick={() => move.mutate({ id: e.id, status: 'VALIDATED', version: e.version })}>Validate</Button> : null}
                  {e.status === 'VALIDATED' && can('savings:verify') ? <Button variant="secondary" onClick={() => move.mutate({ id: e.id, status: 'VERIFIED', version: e.version })}>Verify</Button> : null}
                  {(e.status === 'ESTIMATED' || e.status === 'VALIDATED') && can('savings:write') ? <Button variant="ghost" onClick={() => setRejecting(e)}>Reject</Button> : null}
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {move.error && !rejecting ? <ErrorNote error={move.error} /> : null}
      </section>

      {rejecting ? <RejectSheet entry={rejecting} busy={move.isPending} error={move.error} onClose={() => setRejecting(null)} onReject={(note) => move.mutate({ id: rejecting.id, status: 'REJECTED', version: rejecting.version, note })} /> : null}
      {other ? <OtherSheet onClose={() => setOther(false)} /> : null}
    </div>
  );
}

function RejectSheet({ entry, busy, error, onClose, onReject }: { entry: Entry; busy: boolean; error: unknown; onClose: () => void; onReject: (note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <Sheet open title="Reject this saving" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" busy={busy} disabled={note.trim().length < 3} onClick={() => onReject(note.trim())}>Reject saving</Button></>}>
      <div className="flex flex-col gap-4">
        <p className="text-[15px]">{CATEGORY_LABEL[entry.category]}, ₹{formatMoney(entry.amount)}. A rejected saving stays on record and its source cannot be counted again.</p>
        <Field label="Why it is not a saving">{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        {error ? <ErrorNote error={error} /> : null}
      </div>
    </Sheet>
  );
}

function OtherSheet({ onClose }: { onClose: () => void }) {
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ amount: '', occurredOn: today, basis: '' });
  const save = useSave<object>('POST', '/v1/savings', KEYS, onClose);
  const e = save.errors;
  return (
    <Sheet
      open
      title="Record another saving"
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.isPending} onClick={() => save.mutate({ category: 'OTHER', amount: Number(f.amount), occurredOn: f.occurredOn, basis: f.basis })}>Record saving</Button></>}
    >
      <div className="flex flex-col gap-4">
        <p className="text-[15px]">For savings Viking cannot see in its records, such as a better diesel rate negotiated with a pump. Say how the amount is worked out so the admin can verify it.</p>
        <Field label="Amount (₹)" error={e.amount}>{(id) => <Input id={id} inputMode="decimal" value={f.amount} onChange={(x) => setF({ ...f, amount: x.target.value })} />}</Field>
        <Field label="Date" error={e.occurredOn}>{(id) => <Input id={id} type="date" value={f.occurredOn} onChange={(x) => setF({ ...f, occurredOn: x.target.value })} />}</Field>
        <Field label="How it is worked out" error={e.basis}>{(id) => <Input id={id} value={f.basis} onChange={(x) => setF({ ...f, basis: x.target.value })} />}</Field>
        {save.error && !Object.keys(e).length ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}

function Baselines() {
  const { can } = useSession();
  const q = useQuery({ queryKey: ['savings-baselines'], queryFn: () => api<{ items: BaselineRow[] }>('/v1/savings/baselines') });
  const [adding, setAdding] = useState(false);
  const decide = useSave<{ id: string; action: 'approve' | 'withdraw'; version: number }>('POST', (b) => `/v1/savings/baselines/${b.id}/${b.action}`, KEYS);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorNote error={q.error} />;
  const items = q.data?.items ?? [];
  const current = items.find((b) => b.status === 'APPROVED');
  const drafts = items.filter((b) => b.status === 'DRAFT');
  return (
    <section className="flex flex-col gap-3 border-l-4 border-route bg-surface px-5 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-[17px] font-semibold">Baseline</h2>
        {can('savings:write') ? <Button variant="ghost" onClick={() => setAdding(true)}>Propose a new baseline</Button> : null}
      </div>
      {current ? (
        <p className="text-[15px]">
          Version {current.versionNo}, from {formatDate(current.effectiveFrom)}: fleet mileage of <strong className="tabular-nums">{current.metrics.kmPerLitre} km/l</strong> before Viking
          {current.metrics.monthlyFuelSpend ? `, ₹${formatMoney(current.metrics.monthlyFuelSpend)} a month on fuel` : ''}. Mileage savings are measured against it.
        </p>
      ) : (
        <p className="text-[15px] text-[#8a5a00]">No approved baseline yet. Propose your fleet’s mileage before Viking; the company admin approves it, and mileage savings are measured from then.</p>
      )}
      {drafts.map((d) => (
        <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 text-[15px]">
          <span>Proposed version {d.versionNo}: {d.metrics.kmPerLitre} km/l from {formatDate(d.effectiveFrom)}{d.metrics.notes ? ` (${d.metrics.notes})` : ''}</span>
          {can('savings:verify') ? (
            <span className="flex gap-2">
              <Button variant="secondary" onClick={() => decide.mutate({ id: d.id, action: 'approve', version: d.version })}>Approve</Button>
              <Button variant="ghost" onClick={() => decide.mutate({ id: d.id, action: 'withdraw', version: d.version })}>Withdraw</Button>
            </span>
          ) : <span className="text-muted">Awaiting the company admin</span>}
        </div>
      ))}
      {decide.error ? <ErrorNote error={decide.error} /> : null}
      {adding ? <BaselineSheet onClose={() => setAdding(false)} /> : null}
    </section>
  );
}

function BaselineSheet({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ effectiveFrom: new Date().toISOString().slice(0, 8) + '01', kmPerLitre: '', monthlyFuelSpend: '', monthlyClaims: '', monthlyCargoLoss: '', notes: '' });
  const save = useSave<object>('POST', '/v1/savings/baselines', KEYS, onClose);
  const e = save.errors;
  const num = (s: string) => (s.trim() ? Number(s) : undefined);
  const field = (k: keyof typeof f, label: string, hint?: string, type = 'text') => (
    <Field key={k} label={label} hint={hint} error={e[k]}>{(id, d) => <Input id={id} aria-describedby={d} type={type} inputMode={type === 'text' && k !== 'notes' ? 'decimal' : undefined} value={f[k]} onChange={(x) => setF({ ...f, [k]: x.target.value })} />}</Field>
  );
  return (
    <Sheet
      open
      title="Propose a baseline"
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.isPending} onClick={() => save.mutate({ effectiveFrom: f.effectiveFrom, kmPerLitre: num(f.kmPerLitre), monthlyFuelSpend: num(f.monthlyFuelSpend), monthlyClaims: num(f.monthlyClaims), monthlyCargoLoss: num(f.monthlyCargoLoss), notes: f.notes.trim() || undefined })}>Propose baseline</Button></>}
    >
      <div className="flex flex-col gap-4">
        <p className="text-[15px]">Use your figures from before Viking, for example the average of the last six months from your books. Once the company admin approves a baseline it cannot be changed; a new version replaces it from its start date.</p>
        {field('effectiveFrom', 'Applies from', undefined, 'date')}
        {field('kmPerLitre', 'Fleet mileage (km per litre)', 'Total km driven over total litres bought')}
        {field('monthlyFuelSpend', 'Fuel spend a month (₹)', 'Optional')}
        {field('monthlyClaims', 'Trip expense claims a month (₹)', 'Optional')}
        {field('monthlyCargoLoss', 'Goods lost or damaged a month (₹)', 'Optional')}
        {field('notes', 'Where the figures come from', 'Optional')}
        {save.error && !Object.keys(e).length ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}
