import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import type { CreditPosition, QuotationStatus } from '@viking/domain';
import { api } from '../lib/api';
import { clean, useFormState, useSave } from '../lib/form';
import { formatDate, formatNumber, formatRupees } from '../lib/format';
import { useSession } from '../lib/session';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Sheet, Status, Table, Td } from '../components/ui';

interface Quotation {
  id: string;
  quoteNo: string;
  customerId: string;
  customerName?: string | null;
  origin: string;
  destination: string;
  goodsSummary: string | null;
  vehicleType: string | null;
  weightKg: number | null;
  amount: number;
  freightSource: 'MANUAL' | 'RATE_CARD';
  validUntil: string;
  notes: string | null;
  status: QuotationStatus;
  expired: boolean;
  declineReason: string | null;
  tripId: string | null;
  tripNo?: string | null;
  version: number;
}
interface Detail extends Quotation {
  credit: CreditPosition & { customerName: string };
  overCredit: { over: boolean; by: number };
}
interface Customer {
  id: string;
  name: string;
  status: string;
}

const LABEL: Record<QuotationStatus, string> = { DRAFT: 'Not sent yet', SENT: 'Sent, waiting for an answer', ACCEPTED: 'Accepted, to be booked', DECLINED: 'Declined', CONVERTED: 'Booked as a trip' };
const TONE = { DRAFT: 'neutral', SENT: 'attention', ACCEPTED: 'progress', DECLINED: 'exception', CONVERTED: 'done' } as const;
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const inDays = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const KEYS = (id?: string) => [['quotations'], ['trips'], ...(id ? [['quotation', id]] : [])];
type View = 'OPEN' | 'ACCEPTED' | 'CONVERTED' | 'DECLINED';

function CreditNote({ credit, amount }: { credit: CreditPosition; amount: number }) {
  if (credit.creditLimit == null) {
    return <p className="text-[14px] text-muted">No credit limit is set for this customer. They owe {formatRupees(credit.outstanding)} on invoices, with {formatRupees(credit.unbilled)} of work not yet invoiced.</p>;
  }
  const over = credit.available != null && amount > credit.available;
  return (
    <div role={over ? 'alert' : undefined} className={over ? 'border border-signal/30 bg-signal-tint px-3 py-2.5 text-[14px] text-signal' : 'text-[14px] text-muted'}>
      {over ? <p className="font-medium">This job would take the customer {formatRupees(amount - (credit.available ?? 0))} over their credit limit.</p> : null}
      <p>
        Credit limit {formatRupees(credit.creditLimit)}. Unpaid invoices {formatRupees(credit.outstanding)}, work not yet invoiced {formatRupees(credit.unbilled)}, so {formatRupees(Math.max(credit.available ?? 0, 0))} is left.
      </p>
    </div>
  );
}

export function Quotations() {
  const { can } = useSession();
  const editable = can('quote:write');
  const [view, setView] = useState<View>('OPEN');
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['quotations'], queryFn: () => api<{ items: Quotation[] }>('/v1/quotations') });
  const all = q.data?.items ?? [];
  const rows = all.filter((x) => (view === 'OPEN' ? x.status === 'DRAFT' || x.status === 'SENT' : x.status === view));
  const count = (v: View) => all.filter((x) => (v === 'OPEN' ? x.status === 'DRAFT' || x.status === 'SENT' : x.status === v)).length;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Quotations"
        description="Price a job for a customer, record their answer, and turn an accepted quotation into a booked trip at the quoted price."
        actions={editable ? <Button onClick={() => setAdding(true)}>New quotation</Button> : undefined}
      />
      <div role="tablist" aria-label="What to show" className="flex w-fit flex-wrap border border-rule">
        {([
          ['OPEN', 'Waiting'],
          ['ACCEPTED', 'Accepted'],
          ['CONVERTED', 'Booked'],
          ['DECLINED', 'Declined'],
        ] as const).map(([v, label]) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'bg-ink px-3 py-1.5 text-[14px] font-medium text-white' : 'px-3 py-1.5 text-[14px]'} onClick={() => setView(v)}>
            {label} <span className="tabular-nums opacity-70">{formatNumber(count(v))}</span>
          </button>
        ))}
      </div>
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorNote error={q.error} />
      ) : !rows.length ? (
        view === 'OPEN' ? (
          <Empty title="No quotation is waiting">A new quotation takes its price from the customer's rate card, or you can type the price.</Empty>
        ) : view === 'ACCEPTED' ? (
          <Empty title="Nothing accepted is waiting to be booked">When a customer says yes, the quotation waits here until you make the trip.</Empty>
        ) : view === 'CONVERTED' ? (
          <Empty title="No quotation has become a trip yet">Booked quotations are kept here with their trip.</Empty>
        ) : (
          <Empty title="No declined quotations">Declined quotations are kept here with the reason.</Empty>
        )
      ) : (
        <Table head={['Number', 'Customer', 'Job', 'Price', view === 'CONVERTED' ? 'Trip' : view === 'DECLINED' ? 'Reason' : 'Valid until', 'Status', '']}>
          {rows.map((x) => (
            <tr key={x.id}>
              <Td className="font-medium tabular-nums">{x.quoteNo}</Td>
              <Td>{x.customerName}</Td>
              <Td>
                <div className="flex flex-col">
                  <span>
                    {x.origin} to {x.destination}
                  </span>
                  {x.goodsSummary ? <span className="text-[13px] text-muted">{x.goodsSummary}</span> : null}
                </div>
              </Td>
              <Td className="tabular-nums">{formatRupees(x.amount)}</Td>
              <Td>
                {view === 'CONVERTED' && x.tripId ? (
                  <Link className="underline" to={`/trips/${x.tripId}`}>
                    {x.tripNo}
                  </Link>
                ) : view === 'DECLINED' ? (
                  <span className="text-[14px]">{x.declineReason}</span>
                ) : (
                  <span className={x.expired ? 'text-signal' : ''}>
                    {formatDate(x.validUntil)}
                    {x.expired ? ' (ran out)' : ''}
                  </span>
                )}
              </Td>
              <Td>
                <Status value={LABEL[x.status]} tone={TONE[x.status]} />
              </Td>
              <Td>
                <Button variant="secondary" onClick={() => setOpenId(x.id)} aria-label={`Open quotation ${x.quoteNo}`}>
                  Open
                </Button>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {adding ? <NewQuotation onClose={() => setAdding(false)} /> : null}
      {openId ? <QuotationSheet id={openId} editable={editable} canBook={can('trip:write')} onClose={() => setOpenId(null)} /> : null}
    </div>
  );
}

function NewQuotation({ onClose }: { onClose: () => void }) {
  const f = useFormState({ customerId: '', origin: '', destination: '', goodsSummary: '', vehicleType: '', weightKg: '', amount: '', validUntil: inDays(7), notes: '' });
  const customers = useQuery({ queryKey: ['customers'], queryFn: () => api<{ items: Customer[] }>('/v1/customers') });
  const credit = useQuery({ queryKey: ['customer-credit', f.values.customerId], queryFn: () => api<CreditPosition>(`/v1/customers/${f.values.customerId}/credit`), enabled: !!f.values.customerId });
  const save = useSave<object>('POST', '/v1/quotations', KEYS(), onClose);
  const submit = () => {
    const { weightKg, amount, ...rest } = f.values;
    save.mutate({ ...clean(rest), ...(weightKg ? { weightKg: Number(weightKg) } : {}), ...(amount ? { amount: Number(amount) } : {}) });
  };
  return (
    <Sheet
      open
      title="New quotation"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit}>
            Save quotation
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Customer" error={save.errors['customerId']}>
          {(id) => (
            <Select id={id} {...f.bind('customerId')} required>
              <option value="">Choose a customer</option>
              {(customers.data?.items ?? []).filter((c) => c.status === 'ACTIVE').map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {credit.data ? <CreditNote credit={credit.data} amount={Number(f.values.amount || 0)} /> : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="From" error={save.errors['origin']}>
            {(id) => <Input id={id} placeholder="For example, Cuttack" {...f.bind('origin')} required />}
          </Field>
          <Field label="To" error={save.errors['destination']}>
            {(id) => <Input id={id} placeholder="For example, Paradip" {...f.bind('destination')} required />}
          </Field>
        </div>
        <Field label="Goods" error={save.errors['goodsSummary']}>
          {(id) => <Input id={id} placeholder="For example, 20 tonnes of cement bags" {...f.bind('goodsSummary')} />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Truck type" error={save.errors['vehicleType']}>
            {(id) => <Input id={id} {...f.bind('vehicleType')} />}
          </Field>
          <Field label="Weight (kg)" error={save.errors['weightKg']}>
            {(id) => <Input id={id} type="number" min={0} {...f.bind('weightKg')} />}
          </Field>
          <Field label="Price (₹)" hint="Leave empty to take it from the customer's rate card." error={save.errors['amount']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} step="0.01" {...f.bind('amount')} />}
          </Field>
          <Field label="Valid until" error={save.errors['validUntil']}>
            {(id) => <Input id={id} type="date" min={today()} {...f.bind('validUntil')} required />}
          </Field>
        </div>
        <Field label="Notes for your team" error={save.errors['notes']}>
          {(id) => <Input id={id} {...f.bind('notes')} />}
        </Field>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

type Doing = 'decline' | 'edit' | 'book' | null;

function QuotationSheet({ id, editable, canBook, onClose }: { id: string; editable: boolean; canBook: boolean; onClose: () => void }) {
  const q = useQuery({ queryKey: ['quotation', id], queryFn: () => api<Detail>(`/v1/quotations/${id}`) });
  const [doing, setDoing] = useState<Doing>(null);
  const d = q.data;
  const send = useSave<object>('POST', `/v1/quotations/${id}/send`, KEYS(id));
  const accept = useSave<object>('POST', `/v1/quotations/${id}/accept`, KEYS(id));
  const open = d && (d.status === 'DRAFT' || d.status === 'SENT');
  return (
    <Sheet open title={d ? `Quotation ${d.quoteNo}` : 'Quotation'} onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      {q.isLoading ? (
        <Loading />
      ) : q.error || !d ? (
        <ErrorNote error={q.error} />
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <p className="text-[15px]">
              {d.customerName}: {d.origin} to {d.destination}
              {d.goodsSummary ? `, ${d.goodsSummary}` : ''}.
            </p>
            <div>
              <Status value={LABEL[d.status]} tone={TONE[d.status]} />
            </div>
            {d.expired ? <p className="text-[14px] text-signal">It was valid until {formatDate(d.validUntil)}. Change the date before sending or accepting it.</p> : null}
            {d.status === 'DECLINED' ? <p className="text-[14px]">Declined: {d.declineReason}</p> : null}
            {d.status === 'CONVERTED' && d.tripId ? (
              <p className="text-[15px]">
                Booked as trip{' '}
                <Link className="underline" to={`/trips/${d.tripId}`}>
                  {d.tripNo}
                </Link>
                .
              </p>
            ) : null}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-y border-rule py-4 text-[14px]">
            {[
              ['Price', `${formatRupees(d.amount)}${d.freightSource === 'RATE_CARD' ? ' (from the rate card)' : ''}`],
              ['Valid until', formatDate(d.validUntil)],
              ['Truck type', d.vehicleType ?? 'Any'],
              ['Weight', d.weightKg ? `${formatNumber(d.weightKg)} kg` : 'Not given'],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-[13px] text-muted">{k}</dt>
                <dd className="tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          {d.notes ? <p className="text-[14px] text-muted">{d.notes}</p> : null}
          {d.status !== 'CONVERTED' && d.status !== 'DECLINED' ? <CreditNote credit={d.credit} amount={d.amount} /> : null}
          <ErrorNote error={send.error ?? accept.error} />
          {editable && !doing && d.status !== 'CONVERTED' && d.status !== 'DECLINED' ? (
            <div className="flex flex-wrap gap-2">
              {d.status === 'DRAFT' && !d.expired ? (
                <Button busy={send.isPending} onClick={() => send.mutate({ version: d.version })}>
                  Mark as sent
                </Button>
              ) : null}
              {open && !d.expired ? (
                <Button variant={d.status === 'SENT' ? 'primary' : 'secondary'} busy={accept.isPending} onClick={() => accept.mutate({ version: d.version })}>
                  Customer accepted
                </Button>
              ) : null}
              {d.status === 'ACCEPTED' && canBook ? <Button onClick={() => setDoing('book')}>Make the trip</Button> : null}
              {open ? (
                <Button variant="secondary" onClick={() => setDoing('edit')}>
                  Change price or date
                </Button>
              ) : null}
              <Button variant="ghost" onClick={() => setDoing('decline')}>
                Customer declined
              </Button>
            </div>
          ) : null}
          {doing === 'decline' ? <Decline q={d} onDone={() => setDoing(null)} /> : null}
          {doing === 'edit' ? <Edit q={d} onDone={() => setDoing(null)} /> : null}
          {doing === 'book' ? <Book q={d} onDone={() => setDoing(null)} /> : null}
        </div>
      )}
    </Sheet>
  );
}

function Buttons({ busy, label, onCancel, danger }: { busy: boolean; label: string; onCancel: () => void; danger?: boolean }) {
  return (
    <div className="flex gap-2">
      <Button busy={busy} type="submit" variant={danger ? 'danger' : 'primary'}>
        {label}
      </Button>
      <Button variant="secondary" type="button" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

function Decline({ q, onDone }: { q: Detail; onDone: () => void }) {
  const f = useFormState({ reason: '' });
  const save = useSave<object>('POST', `/v1/quotations/${q.id}/decline`, KEYS(q.id), onDone);
  return (
    <form className="flex flex-col gap-4 border border-rule p-4" onSubmit={(e) => { e.preventDefault(); save.mutate({ reason: f.values.reason, version: q.version }); }}>
      <Field label="Why did the customer say no?" hint="For example: price too high, or gave the job to someone else." error={save.errors['reason']}>
        {(id, d) => <Input id={id} aria-describedby={d} {...f.bind('reason')} required />}
      </Field>
      <ErrorNote error={save.error} />
      <Buttons busy={save.isPending} label="Mark as declined" onCancel={onDone} danger />
    </form>
  );
}

function Edit({ q, onDone }: { q: Detail; onDone: () => void }) {
  const f = useFormState({ amount: String(q.amount), validUntil: q.validUntil < today() ? inDays(7) : q.validUntil });
  const save = useSave<object>('PUT', `/v1/quotations/${q.id}`, KEYS(q.id), onDone);
  const submit = () =>
    save.mutate(
      clean({ origin: q.origin, destination: q.destination, goodsSummary: q.goodsSummary ?? '', vehicleType: q.vehicleType ?? '', weightKg: q.weightKg ?? undefined, notes: q.notes ?? '', amount: Number(f.values.amount || 0), validUntil: f.values.validUntil, version: q.version }),
    );
  return (
    <form className="flex flex-col gap-4 border border-rule p-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Price (₹)" error={save.errors['amount']}>
          {(id) => <Input id={id} type="number" min={0} step="0.01" {...f.bind('amount')} required />}
        </Field>
        <Field label="Valid until" error={save.errors['validUntil']}>
          {(id) => <Input id={id} type="date" min={today()} {...f.bind('validUntil')} required />}
        </Field>
      </div>
      <ErrorNote error={save.error} />
      <Buttons busy={save.isPending} label="Save changes" onCancel={onDone} />
    </form>
  );
}

function Book({ q, onDone }: { q: Detail; onDone: () => void }) {
  const f = useFormState({ plannedStart: '' });
  const save = useSave<object>('POST', `/v1/quotations/${q.id}/convert`, KEYS(q.id), onDone);
  return (
    <form
      className="flex flex-col gap-4 border border-rule p-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ version: q.version, ...(f.values.plannedStart ? { plannedStart: new Date(f.values.plannedStart).toISOString() } : {}) });
      }}
    >
      <p className="text-[15px]">
        This books a trip from {q.origin} to {q.destination} for {q.customerName} at {formatRupees(q.amount)}. You assign the truck and driver on the trip.
      </p>
      {q.overCredit.over ? <p role="alert" className="border border-signal/30 bg-signal-tint px-3 py-2.5 text-[14px] font-medium text-signal">The customer will be {formatRupees(q.overCredit.by)} over their credit limit. You can still book it.</p> : null}
      <Field label="Planned start (optional)" error={save.errors['plannedStart']}>
        {(id) => <Input id={id} type="datetime-local" {...f.bind('plannedStart')} />}
      </Field>
      <ErrorNote error={save.error} />
      <Buttons busy={save.isPending} label="Book the trip" onCancel={onDone} />
    </form>
  );
}
