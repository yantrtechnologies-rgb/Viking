import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { allocateOldestFirst, PAYMENT_MODES } from '@viking/domain';
import { api } from '../lib/api';
import { formatDate, formatMoney, humanize } from '../lib/format';
import { useSave } from '../lib/form';
import { useSession } from '../lib/session';
import type { Customer } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Sheet, Status, Table, Td } from '../components/ui';

interface ReceivableRow {
  customerId: string;
  name: string;
  creditLimit: number | null;
  openInvoices: number;
  outstanding: number;
  overdue: number;
  ageing: Record<'current' | 'd1_30' | 'd31_60' | 'd61_90' | 'over90', number>;
  onAccount: number;
  overLimit: boolean;
}

interface OpenInvoice {
  id: string;
  invoiceNo: string;
  invoiceDate: string;
  dueDate: string;
  total: number;
  balance: number;
}

interface Statement {
  customer: { id: string; name: string; gstin: string | null; billingAddress: string | null; creditLimit: number | null };
  from: string;
  to: string;
  opening: number;
  closing: number;
  lines: Array<{ date: string; kind: string; reference: string; detail: string; debit: number; credit: number; balance: number }>;
  openInvoices: OpenInvoice[];
}

interface PaymentRow {
  id: string;
  receiptNo: string;
  customerId: string;
  customerName?: string;
  receivedOn: string;
  mode: string;
  reference: string | null;
  amount: number;
  tdsAmount: number;
  status: 'RECEIVED' | 'REVERSED';
  reverseReason: string | null;
  allocated: number;
  unallocated: number;
  version: number;
  allocations?: Array<{ id: string; invoiceId: string; invoiceNo: string; amount: number; active: boolean }>;
}

const localToday = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};
const AGE_HEAD: Array<[keyof ReceivableRow['ageing'], string]> = [
  ['current', 'Not yet due'],
  ['d1_30', '1–30 days late'],
  ['d31_60', '31–60'],
  ['d61_90', '61–90'],
  ['over90', 'Over 90'],
];
const MONEY_KEYS = [['money'], ['invoices'], ['invoice'], ['receivables'], ['statement'], ['payments'], ['billable'], ['trips']];

// ------------------------------------------------------------------ receivables
export function Receivables() {
  const { can } = useSession();
  const navigate = useNavigate();
  const [sheet, setSheet] = useState<'pay' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const r = useQuery({ queryKey: ['receivables'], queryFn: () => api<{ asOf: string; items: ReceivableRow[] }>('/v1/receivables') });
  const payments = useQuery({ queryKey: ['payments'], queryFn: () => api<{ items: PaymentRow[] }>('/v1/payments') });
  const totals = useMemo(() => {
    const items = r.data?.items ?? [];
    return { outstanding: items.reduce((s, x) => s + x.outstanding, 0), overdue: items.reduce((s, x) => s + x.overdue, 0) };
  }, [r.data]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Receivables"
        description="What each customer owes on issued invoices, by how late it is. Record money as it arrives; it settles the oldest invoices first unless you split it."
        actions={can('payment:write') ? <Button onClick={() => setSheet('pay')}>Record payment</Button> : null}
      />
      {r.isLoading ? <Loading /> : r.error ? <ErrorNote error={r.error} /> : !r.data?.items.length ? (
        <Empty title="Nothing outstanding">Issued invoices that are not yet paid appear here.</Empty>
      ) : (
        <>
          <p className="text-[15px]">
            <span className="text-[24px] font-semibold tabular-nums">₹{formatMoney(totals.outstanding)}</span>
            <span className="ml-2 text-muted">outstanding</span>
            {totals.overdue > 0 ? <span className="ml-4 tabular-nums text-[#a3341f]">₹{formatMoney(totals.overdue)} overdue</span> : null}
          </p>
          <Table head={['Customer', 'Outstanding', ...AGE_HEAD.map(([, l]) => l), 'On account', 'Credit limit']}>
            {r.data.items.map((x) => (
              <tr key={x.customerId} className="cursor-pointer hover:bg-paper/70" onClick={() => navigate(`/receivables/${x.customerId}`)}>
                <Td>
                  <Link to={`/receivables/${x.customerId}`} className="font-medium text-route hover:underline">{x.name}</Link>
                  <span className="block text-[13px] text-muted">{x.openInvoices} open {x.openInvoices === 1 ? 'invoice' : 'invoices'}</span>
                </Td>
                <Td className="text-right font-medium tabular-nums">{formatMoney(x.outstanding)}</Td>
                {AGE_HEAD.map(([k]) => (
                  <Td key={k} className={`text-right tabular-nums ${x.ageing[k] && k !== 'current' ? 'text-[#a3341f]' : x.ageing[k] ? '' : 'text-muted'}`}>{x.ageing[k] ? formatMoney(x.ageing[k]) : '–'}</Td>
                ))}
                <Td className="text-right tabular-nums">{x.onAccount ? formatMoney(x.onAccount) : <span className="text-muted">–</span>}</Td>
                <Td className="text-right tabular-nums">
                  {x.creditLimit != null ? <span className={x.overLimit ? 'font-medium text-[#a3341f]' : ''}>{formatMoney(x.creditLimit)}{x.overLimit ? ' exceeded' : ''}</span> : <span className="text-muted">None</span>}
                </Td>
              </tr>
            ))}
          </Table>
        </>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-[20px] font-semibold">Receipts</h2>
        {payments.isLoading ? <Loading /> : payments.error ? <ErrorNote error={payments.error} /> : !payments.data?.items.length ? (
          <p className="text-[15px] text-muted">No payments recorded yet.</p>
        ) : (
          <PaymentTable rows={payments.data.items} onOpen={setOpen} showCustomer />
        )}
      </section>
      {sheet === 'pay' ? <RecordPayment onClose={() => setSheet(null)} /> : null}
      {open ? <PaymentSheet id={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function PaymentTable({ rows, onOpen, showCustomer }: { rows: PaymentRow[]; onOpen: (id: string) => void; showCustomer?: boolean }) {
  return (
    <Table head={['Receipt', 'Received', ...(showCustomer ? ['Customer'] : []), 'How', 'Amount', 'TDS', 'Not yet applied', 'Status']}>
      {rows.map((p) => (
        <tr key={p.id} className="cursor-pointer hover:bg-paper/70" onClick={() => onOpen(p.id)}>
          <Td className="font-medium tabular-nums">{p.receiptNo}</Td>
          <Td className="tabular-nums">{formatDate(p.receivedOn)}</Td>
          {showCustomer ? <Td>{p.customerName}</Td> : null}
          <Td>{p.mode}{p.reference ? <span className="block text-[13px] text-muted">{p.reference}</span> : null}</Td>
          <Td className="text-right tabular-nums">{formatMoney(p.amount)}</Td>
          <Td className="text-right tabular-nums">{p.tdsAmount ? formatMoney(p.tdsAmount) : '–'}</Td>
          <Td className="text-right tabular-nums">{p.unallocated ? formatMoney(p.unallocated) : '–'}</Td>
          <Td><Status value={p.status} tone={p.status === 'REVERSED' ? 'exception' : 'done'} /></Td>
        </tr>
      ))}
    </Table>
  );
}

// ------------------------------------------------------------------ statement
export function CustomerStatementPage() {
  const { id } = useParams();
  const { can } = useSession();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sheet, setSheet] = useState<'pay' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const qs = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString();
  const s = useQuery({ queryKey: ['statement', id, from, to], queryFn: () => api<Statement>(`/v1/customers/${id}/statement${qs ? `?${qs}` : ''}`) });
  const payments = useQuery({ queryKey: ['payments', id], queryFn: () => api<{ items: PaymentRow[] }>(`/v1/payments?customerId=${id}`) });
  if (s.isLoading) return <Loading />;
  if (s.error || !s.data) return <ErrorNote error={s.error} />;
  const st = s.data;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link to="/receivables" className="inline-flex items-center gap-1.5 text-[15px] text-route hover:underline"><ArrowLeft className="size-4" aria-hidden /> Receivables</Link>
        <div className="flex gap-2">
          {can('payment:write') ? <Button variant="secondary" onClick={() => setSheet('pay')}>Record payment</Button> : null}
          <Button onClick={() => window.print()}><Printer className="size-4" aria-hidden /> Print statement</Button>
        </div>
      </div>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-semibold leading-tight">{st.customer.name}</h1>
          <p className="text-[15px] text-muted">Statement of account{st.customer.gstin ? `, GSTIN ${st.customer.gstin}` : ''}</p>
        </div>
        <div className="flex items-end gap-3 print:hidden">
          <Field label="From">{(fid) => <Input id={fid} type="date" value={from || st.from} max={to || st.to} onChange={(e) => setFrom(e.target.value)} />}</Field>
          <Field label="To">{(fid) => <Input id={fid} type="date" value={to || st.to} min={from || st.from} max={localToday()} onChange={(e) => setTo(e.target.value)} />}</Field>
        </div>
        <p className="hidden text-[15px] print:block">{formatDate(st.from)} to {formatDate(st.to)}</p>
      </header>
      <Table head={['Date', 'Entry', 'Reference', 'Details', 'Debit', 'Credit', 'Balance']}>
        <tr className="bg-paper/60">
          <Td className="tabular-nums">{formatDate(st.from)}</Td>
          <Td>Opening balance</Td>
          <Td /><Td /><Td /><Td />
          <Td className="text-right font-medium tabular-nums">{formatMoney(st.opening)}</Td>
        </tr>
        {st.lines.map((l, i) => (
          <tr key={`${l.reference}-${l.kind}-${i}`}>
            <Td className="tabular-nums">{formatDate(l.date)}</Td>
            <Td>{humanize(l.kind)}</Td>
            <Td className="tabular-nums">{l.reference}</Td>
            <Td className="text-[14px] text-ink-soft">{l.detail}</Td>
            <Td className="text-right tabular-nums">{l.debit ? formatMoney(l.debit) : ''}</Td>
            <Td className="text-right tabular-nums">{l.credit ? formatMoney(l.credit) : ''}</Td>
            <Td className="text-right tabular-nums">{formatMoney(l.balance)}</Td>
          </tr>
        ))}
        <tr className="border-t-2 border-ink">
          <Td className="tabular-nums">{formatDate(st.to)}</Td>
          <Td className="font-medium">Closing balance</Td>
          <Td /><Td /><Td /><Td />
          <Td className="text-right font-semibold tabular-nums">{formatMoney(st.closing)}</Td>
        </tr>
      </Table>
      <p className="text-[14px] text-muted">A positive balance is owed to us; a negative one is money received ahead of invoices.</p>

      <section className="flex flex-col gap-3 print:hidden">
        <h2 className="text-[20px] font-semibold">Open invoices</h2>
        {!st.openInvoices.length ? <p className="text-[15px] text-muted">All invoices are settled.</p> : (
          <Table head={['Invoice', 'Date', 'Due', 'Total', 'Still due']}>
            {st.openInvoices.map((i) => (
              <tr key={i.id}>
                <Td><Link to={`/invoices/${i.id}`} className="tabular-nums text-route hover:underline">{i.invoiceNo}</Link></Td>
                <Td className="tabular-nums">{formatDate(i.invoiceDate)}</Td>
                <Td className={`tabular-nums ${i.dueDate < localToday() ? 'text-[#a3341f]' : ''}`}>{formatDate(i.dueDate)}</Td>
                <Td className="text-right tabular-nums">{formatMoney(i.total)}</Td>
                <Td className="text-right font-medium tabular-nums">{formatMoney(i.balance)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </section>
      <section className="flex flex-col gap-3 print:hidden">
        <h2 className="text-[20px] font-semibold">Receipts</h2>
        {payments.data?.items.length ? <PaymentTable rows={payments.data.items} onOpen={setOpen} /> : <p className="text-[15px] text-muted">No payments recorded yet.</p>}
      </section>
      {sheet === 'pay' ? <RecordPayment customerId={st.customer.id} onClose={() => setSheet(null)} /> : null}
      {open ? <PaymentSheet id={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

// ------------------------------------------------------------------ record a payment
export function RecordPayment({ onClose, customerId: fixedCustomer, invoiceId }: { onClose: () => void; customerId?: string; invoiceId?: string }) {
  const customers = useQuery({ queryKey: ['customers'], queryFn: () => api<{ items: Customer[] }>('/v1/customers'), enabled: !fixedCustomer });
  const [key] = useState(() => crypto.randomUUID());
  const [customerId, setCustomerId] = useState(fixedCustomer ?? '');
  const [f, setF] = useState({ receivedOn: localToday(), mode: 'NEFT', reference: '', amount: '', tdsAmount: '', notes: '' });
  const [split, setSplit] = useState<Record<string, string> | null>(null);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const open = useQuery({
    queryKey: ['statement', customerId, 'open'],
    queryFn: () => api<Statement>(`/v1/customers/${customerId}/statement`),
    enabled: Boolean(customerId),
    select: (s) => s.openInvoices,
  });
  const invoices = open.data ?? [];
  const available = Number(f.amount || 0) + Number(f.tdsAmount || 0);
  // Until the person edits the split, follow the money: a chosen invoice first, then oldest first.
  const ordered = invoiceId ? [...invoices.filter((i) => i.id === invoiceId), ...invoices.filter((i) => i.id !== invoiceId)] : invoices;
  const auto = Object.fromEntries(allocateOldestFirst(available, ordered).map((a) => [a.invoiceId, String(a.amount)]));
  const values = split ?? auto;
  const allocated = invoices.reduce((s, i) => s + Math.round(Number(values[i.id] || 0) * 100), 0) / 100;
  const left = Math.round((available - allocated) * 100) / 100;
  const save = useSave<object>('POST', '/v1/payments', MONEY_KEYS, onClose);
  const e = save.errors;
  const submit = () =>
    save.mutate({
      idempotencyKey: key,
      customerId,
      receivedOn: f.receivedOn,
      mode: f.mode,
      ...(f.reference.trim() ? { reference: f.reference.trim() } : {}),
      amount: Number(f.amount || 0),
      tdsAmount: Number(f.tdsAmount || 0),
      ...(f.notes.trim() ? { notes: f.notes.trim() } : {}),
      allocations: invoices.filter((i) => Number(values[i.id] || 0) > 0).map((i) => ({ invoiceId: i.id, amount: Number(values[i.id]) })),
    });
  return (
    <Sheet
      open
      title="Record payment"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={save.isPending} disabled={!customerId || available <= 0 || left < 0} onClick={submit}>Save payment</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {!fixedCustomer ? (
          <Field label="Customer">
            {(id) => (
              <Select id={id} value={customerId} onChange={(x) => { setCustomerId(x.target.value); setSplit(null); }}>
                <option value="">Choose a customer</option>
                {customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            )}
          </Field>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount received (₹)" error={e.amount}>{(id) => <Input id={id} type="number" inputMode="decimal" min={0} step="0.01" value={f.amount} onChange={(x) => set({ amount: x.target.value })} />}</Field>
          <Field label="TDS deducted (₹)" hint="Usually 1% (individuals) or 2% (companies) of the freight.">
            {(id, d) => <Input id={id} aria-describedby={d} type="number" inputMode="decimal" min={0} step="0.01" value={f.tdsAmount} onChange={(x) => set({ tdsAmount: x.target.value })} />}
          </Field>
          <Field label="Received on" error={e.receivedOn}>{(id) => <Input id={id} type="date" value={f.receivedOn} max={localToday()} onChange={(x) => set({ receivedOn: x.target.value })} />}</Field>
          <Field label="How">
            {(id) => (
              <Select id={id} value={f.mode} onChange={(x) => set({ mode: x.target.value })}>
                {PAYMENT_MODES.map((m) => <option key={m} value={m}>{m === 'CHEQUE' || m === 'CASH' || m === 'OTHER' ? humanize(m) : m}</option>)}
              </Select>
            )}
          </Field>
        </div>
        <Field label={f.mode === 'CHEQUE' ? 'Cheque number' : 'Bank reference (UTR)'} error={e.reference}>{(id) => <Input id={id} value={f.reference} onChange={(x) => set({ reference: x.target.value })} />}</Field>

        {customerId ? (
          open.isLoading ? <Loading /> : !invoices.length ? (
            <p className="text-[15px] text-muted">This customer has no open invoices; the payment will be kept on account as an advance.</p>
          ) : (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 flex w-full items-center justify-between text-[15px] font-medium">
                Settles
                {split ? <button type="button" className="text-[14px] font-normal text-route hover:underline" onClick={() => setSplit(null)}>Oldest first again</button> : null}
              </legend>
              {invoices.map((i) => (
                <div key={i.id} className="grid grid-cols-[1fr_9rem] items-center gap-3">
                  <label htmlFor={`alloc-${i.id}`} className="text-[15px]">
                    <span className="font-medium tabular-nums">{i.invoiceNo}</span>
                    <span className="block text-[13px] text-muted">₹{formatMoney(i.balance)} due {formatDate(i.dueDate)}</span>
                  </label>
                  <Input
                    id={`alloc-${i.id}`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={i.balance}
                    step="0.01"
                    value={values[i.id] ?? ''}
                    onChange={(x) => setSplit({ ...values, [i.id]: x.target.value })}
                  />
                </div>
              ))}
              <p className={`text-[14px] ${left < 0 ? 'text-[#a3341f]' : 'text-muted'}`}>
                {left < 0 ? `The split is ₹${formatMoney(-left)} more than received.` : left > 0 ? `₹${formatMoney(left)} stays on account as an advance.` : 'Fully applied.'}
              </p>
            </fieldset>
          )
        ) : null}
        {save.error && !Object.keys(e).length ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}

// ------------------------------------------------------------------ one payment
function PaymentSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { can } = useSession();
  const q = useQuery({ queryKey: ['money', 'payment', id], queryFn: () => api<PaymentRow>(`/v1/payments/${id}`) });
  const [mode, setMode] = useState<'view' | 'reverse' | 'apply'>('view');
  const [reason, setReason] = useState('');
  const [apply, setApply] = useState<Record<string, string>>({});
  const reverse = useSave<object>('POST', `/v1/payments/${id}/reverse`, MONEY_KEYS, onClose);
  const allocate = useSave<object>('POST', `/v1/payments/${id}/allocate`, MONEY_KEYS, onClose);
  const open = useQuery({
    queryKey: ['statement', q.data?.customerId, 'open'],
    queryFn: () => api<Statement>(`/v1/customers/${q.data!.customerId}/statement`),
    enabled: mode === 'apply' && Boolean(q.data),
    select: (s) => s.openInvoices,
  });
  const p = q.data;
  const canChange = can('payment:write') && p?.status === 'RECEIVED';
  const applied = Object.values(apply).reduce((s, v) => s + Number(v || 0), 0);
  return (
    <Sheet
      open
      title={p ? `Receipt ${p.receiptNo}` : 'Receipt'}
      onClose={onClose}
      footer={
        mode === 'reverse' ? (
          <><Button variant="secondary" onClick={() => setMode('view')}>Back</Button><Button variant="danger" busy={reverse.isPending} disabled={reason.trim().length < 5} onClick={() => reverse.mutate({ reason, version: p!.version })}>Reverse payment</Button></>
        ) : mode === 'apply' ? (
          <><Button variant="secondary" onClick={() => setMode('view')}>Back</Button><Button busy={allocate.isPending} disabled={applied <= 0 || applied > (p?.unallocated ?? 0)} onClick={() => allocate.mutate({ allocations: Object.entries(apply).filter(([, v]) => Number(v) > 0).map(([invoiceId, v]) => ({ invoiceId, amount: Number(v) })), version: p!.version })}>Apply</Button></>
        ) : (
          <>
            {canChange && p!.unallocated > 0 ? <Button variant="secondary" onClick={() => setMode('apply')}>Apply to invoices</Button> : null}
            {canChange ? <Button variant="danger" onClick={() => setMode('reverse')}>Reverse</Button> : null}
            <Button onClick={onClose}>Close</Button>
          </>
        )
      }
    >
      {q.isLoading || !p ? <Loading /> : (
        <div className="flex flex-col gap-4 text-[15px]">
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
            <dt className="text-muted">Received</dt><dd className="tabular-nums">{formatDate(p.receivedOn)}, {p.mode}{p.reference ? ` ${p.reference}` : ''}</dd>
            <dt className="text-muted">Amount</dt><dd className="tabular-nums">₹{formatMoney(p.amount)}</dd>
            {p.tdsAmount ? (<><dt className="text-muted">TDS deducted</dt><dd className="tabular-nums">₹{formatMoney(p.tdsAmount)}</dd></>) : null}
            <dt className="text-muted">Not yet applied</dt><dd className="tabular-nums">₹{formatMoney(p.unallocated)}</dd>
          </dl>
          {p.status === 'REVERSED' ? <p className="rounded-md border border-[#a3341f]/40 bg-[#a3341f]/5 p-3">Reversed: {p.reverseReason}</p> : null}
          {p.allocations?.length ? (
            <ul className="flex flex-col divide-y divide-rule-soft border-y border-rule">
              {p.allocations.map((a) => (
                <li key={a.id} className="flex justify-between py-2">
                  <Link to={`/invoices/${a.invoiceId}`} className={`tabular-nums ${a.active ? 'text-route hover:underline' : 'text-muted line-through'}`}>{a.invoiceNo}</Link>
                  <span className={`tabular-nums ${a.active ? '' : 'text-muted line-through'}`}>₹{formatMoney(a.amount)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {mode === 'reverse' ? (
            <>
              <p>Use this for a bounced cheque or a payment entered by mistake. The receipt stays on record and the invoices it settled are open again.</p>
              <Field label="Reason">{(fid) => <Input id={fid} value={reason} onChange={(x) => setReason(x.target.value)} />}</Field>
              {reverse.error ? <ErrorNote error={reverse.error} /> : null}
            </>
          ) : null}
          {mode === 'apply' ? (
            open.isLoading ? <Loading /> : !open.data?.length ? <p className="text-muted">No open invoices for this customer.</p> : (
              <div className="flex flex-col gap-2">
                {open.data.map((i) => (
                  <div key={i.id} className="grid grid-cols-[1fr_9rem] items-center gap-3">
                    <label htmlFor={`apply-${i.id}`}><span className="font-medium tabular-nums">{i.invoiceNo}</span><span className="block text-[13px] text-muted">₹{formatMoney(i.balance)} due</span></label>
                    <Input id={`apply-${i.id}`} type="number" min={0} max={i.balance} step="0.01" value={apply[i.id] ?? ''} onChange={(x) => setApply((s) => ({ ...s, [i.id]: x.target.value }))} />
                  </div>
                ))}
                {allocate.error ? <ErrorNote error={allocate.error} /> : null}
              </div>
            )
          ) : null}
        </div>
      )}
    </Sheet>
  );
}

// ------------------------------------------------------------------ credit note
export function CreditNoteSheet({ invoiceId, invoiceNo, balance, gstRate, reverseCharge, onClose }: { invoiceId: string; invoiceNo: string; balance: number; gstRate: number; reverseCharge: boolean; onClose: () => void }) {
  const [taxable, setTaxable] = useState('');
  const [reason, setReason] = useState('');
  const save = useSave<object>('POST', `/v1/invoices/${invoiceId}/credit-notes`, MONEY_KEYS, onClose);
  const t = Number(taxable || 0);
  const estimate = reverseCharge ? t : t * (1 + gstRate / 100);
  return (
    <Sheet
      open
      title={`Credit note on ${invoiceNo}`}
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.isPending} disabled={t <= 0 || reason.trim().length < 5 || estimate > balance + 0.5} onClick={() => save.mutate({ taxableValue: t, reason })}>Issue credit note</Button></>}
    >
      <div className="flex flex-col gap-4 text-[15px]">
        <p>Reduces what the customer owes, for example for a shortage claim or an agreed discount. It takes the next credit note number and cannot be changed later.</p>
        <Field label="Reduce the freight by (₹)" hint={`GST at ${gstRate}% is reduced in proportion${reverseCharge ? '; under reverse charge only the freight is credited' : ''}.`}>
          {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} step="0.01" value={taxable} onChange={(e) => setTaxable(e.target.value)} />}
        </Field>
        <Field label="Reason">{(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        {t > 0 ? (
          <p className={estimate > balance + 0.5 ? 'text-[#a3341f]' : 'text-muted'}>
            Credit of about ₹{formatMoney(estimate)} against ₹{formatMoney(balance)} still due.
          </p>
        ) : null}
        {save.error ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}
