import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { DEFAULT_GST_RATE, GST_STATES, type GstRegime } from '@viking/domain';
import { api } from '../lib/api';
import { formatDate, formatMoney, formatRupees } from '../lib/format';
import { useSave } from '../lib/form';
import { useSession } from '../lib/session';
import type { Branch, Customer } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Sheet, Status, Table, Td } from '../components/ui';
import { CreditNoteSheet, RecordPayment } from './Receivables';

type InvoiceStatus = 'DRAFT' | 'ISSUED' | 'CANCELLED';

interface InvoiceRow {
  id: string;
  invoiceNo: string | null;
  status: InvoiceStatus;
  customerId: string;
  customerName: string;
  invoiceDate: string;
  dueDate: string;
  taxableValue: number;
  total: number;
  reverseCharge: boolean;
  version: number;
  balance: number;
  paymentState: 'UNPAID' | 'PART_PAID' | 'PAID' | null;
}

interface InvoiceLine {
  id: string;
  seq: number;
  kind: 'FREIGHT' | 'CHARGE' | 'DETENTION';
  description: string;
  sacCode: string;
  taxableValue: number;
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
}

interface InvoiceDetail extends Omit<InvoiceRow, 'customerName'> {
  gstRegime: GstRegime;
  gstRate: number;
  interState: boolean;
  supplierState: string | null;
  placeOfSupply: string | null;
  cgst: number;
  sgst: number;
  igst: number;
  taxOnReverseCharge: number;
  roundOff: number;
  amountInWords: string | null;
  includeCharges: boolean;
  notes: string | null;
  cancelReason: string | null;
  supplier: { legalName?: string; gstin?: string | null; branch?: string; address?: string | null; pan?: string | null; bankName?: string | null; bankAccountNo?: string | null; bankIfsc?: string | null; terms?: string | null } | null;
  buyer: { name?: string; gstin?: string | null; billingAddress?: string | null } | null;
  lines: InvoiceLine[];
  trips: Array<{ id: string; tripNo: string; status: string }>;
  received: number;
  credited: number;
  allocations: Array<{ id: string; paymentId: string; receiptNo: string; receivedOn: string; mode: string; amount: number }>;
  creditNotes: Array<{ id: string; creditNoteNo: string; noteDate: string; reason: string; taxableValue: number; total: number }>;
}

interface BillableTrip {
  id: string;
  tripNo: string;
  registrationNo: string | null;
  from: string | null;
  to: string | null;
  freightAmount: number | null;
  billableCharges: number;
  chargesAwaitingApproval: number;
  detention: number;
}

interface BillingSettings {
  legalName: string;
  gstRegime: GstRegime;
  gstRate: number;
  sacCode: string;
  invoicePrefix: string;
  pan: string | null;
  bankName: string | null;
  bankAccountNo: string | null;
  bankIfsc: string | null;
  terms: string | null;
  version: number;
}

const tone = (s: InvoiceStatus) => (s === 'ISSUED' ? 'done' : s === 'CANCELLED' ? 'exception' : 'attention');
const localToday = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};
const stateLabel = (code: string | null | undefined) => (code ? `${GST_STATES[code] ?? 'State'} (${code})` : 'Not known');

// ------------------------------------------------------------------ list
export function Invoices() {
  const { can } = useSession();
  const navigate = useNavigate();
  const [status, setStatus] = useState('');
  const [sheet, setSheet] = useState<'new' | 'settings' | null>(null);
  const settings = useQuery({ queryKey: ['billing-settings'], queryFn: () => api<BillingSettings | null>('/v1/billing-settings') });
  const list = useQuery({ queryKey: ['invoices', status], queryFn: () => api<{ items: InvoiceRow[] }>(`/v1/invoices${status ? `?status=${status}` : ''}`) });
  const ready = Boolean(settings.data);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Invoices"
        description="GST invoices for delivered trips. Drafts can be changed; an issued invoice takes the next number and can only be cancelled."
        actions={
          <div className="flex gap-2">
            {can('invoice:issue') ? <Button variant="secondary" onClick={() => setSheet('settings')}>Billing settings</Button> : null}
            {can('invoice:write') && ready ? <Button onClick={() => setSheet('new')}>New invoice</Button> : null}
          </div>
        }
      />
      {settings.isSuccess && !ready ? (
        <div className="rounded-md border border-[#e3a21a]/60 bg-[#e3a21a]/10 p-4 text-[15px]">
          <p className="font-medium">Billing is not set up yet</p>
          <p className="mt-1 text-ink-soft">
            Add the company's legal name, its GST option for freight and an invoice prefix before preparing invoices.
            {can('invoice:issue') ? '' : ' Ask an accountant or the company admin to do this.'}
          </p>
          {can('invoice:issue') ? <Button className="mt-3" onClick={() => setSheet('settings')}>Set up billing</Button> : null}
        </div>
      ) : null}
      <div className="flex items-center gap-3">
        <label htmlFor="invoice-status" className="text-[14px] text-muted">Show</label>
        <Select id="invoice-status" className="w-44" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All invoices</option>
          <option value="DRAFT">Drafts</option>
          <option value="ISSUED">Issued</option>
          <option value="CANCELLED">Cancelled</option>
        </Select>
      </div>
      {list.isLoading ? <Loading /> : list.error ? <ErrorNote error={list.error} /> : !list.data?.items.length ? (
        <Empty title="No invoices">Trips appear for billing once their proof of delivery is verified.</Empty>
      ) : (
        <Table head={['Number', 'Date', 'Customer', 'Invoice total', 'Still due', 'Due date', 'Status']}>
          {list.data.items.map((i) => (
            <tr key={i.id} className="cursor-pointer hover:bg-paper/70" onClick={() => navigate(`/invoices/${i.id}`)}>
              <Td>
                <Link to={`/invoices/${i.id}`} className="font-medium tabular-nums text-route hover:underline">{i.invoiceNo ?? 'Draft'}</Link>
              </Td>
              <Td className="tabular-nums">{formatDate(i.invoiceDate)}</Td>
              <Td>{i.customerName}</Td>
              <Td className="text-right tabular-nums">{formatMoney(i.total)}</Td>
              <Td className="text-right tabular-nums">{i.status === 'ISSUED' ? (i.balance > 0 ? formatMoney(i.balance) : '–') : ''}</Td>
              <Td className={`tabular-nums ${i.status === 'ISSUED' && i.balance > 0 && i.dueDate < localToday() ? 'text-[#a3341f]' : ''}`}>{i.status === 'ISSUED' ? formatDate(i.dueDate) : ''}</Td>
              <Td>{i.paymentState ? <Status value={i.paymentState} tone={i.paymentState === 'PAID' ? 'done' : i.paymentState === 'PART_PAID' ? 'progress' : 'attention'} /> : <Status value={i.status} tone={tone(i.status)} />}</Td>
            </tr>
          ))}
        </Table>
      )}
      {sheet === 'new' ? <NewInvoice onClose={() => setSheet(null)} /> : null}
      {sheet === 'settings' ? <BillingSettingsSheet current={settings.data ?? null} onClose={() => setSheet(null)} /> : null}
    </div>
  );
}

// ------------------------------------------------------------------ new invoice
function NewInvoice({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const customers = useQuery({ queryKey: ['customers'], queryFn: () => api<{ items: Customer[] }>('/v1/customers') });
  const [customerId, setCustomerId] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [includeCharges, setIncludeCharges] = useState(true);
  const [invoiceDate, setInvoiceDate] = useState(localToday());
  const billable = useQuery({
    queryKey: ['billable', customerId],
    queryFn: () => api<{ items: BillableTrip[]; credit: { limit: number | null; outstanding: number } | null }>(`/v1/invoices/billable?customerId=${customerId}`),
    enabled: Boolean(customerId),
  });
  const save = useSave<object, { id: string }>('POST', '/v1/invoices', [['invoices'], ['billable']], (r) => navigate(`/invoices/${r.id}`));
  const trips = billable.data?.items ?? [];
  const chosen = trips.filter((t) => picked.has(t.id));
  const estimate = chosen.reduce((s, t) => s + (t.freightAmount ?? 0) + (includeCharges ? t.billableCharges + t.detention : 0), 0);
  const waiting = chosen.reduce((s, t) => s + t.chargesAwaitingApproval, 0);
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <Sheet
      open
      title="New invoice"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={save.isPending} disabled={!chosen.length} onClick={() => save.mutate({ customerId, tripIds: chosen.map((t) => t.id), includeCharges, invoiceDate })}>
            Prepare draft
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Customer">
          {(id) => (
            <Select id={id} value={customerId} onChange={(e) => { setCustomerId(e.target.value); setPicked(new Set()); }}>
              <option value="">Choose a customer</option>
              {customers.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          )}
        </Field>
        {customerId ? (
          billable.isLoading ? <Loading /> : billable.error ? <ErrorNote error={billable.error} /> : !trips.length ? (
            <p className="text-[15px] text-muted">No trips for this customer are ready to bill. A trip is ready once its proof of delivery is verified.</p>
          ) : (
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-2 flex w-full items-center justify-between text-[15px] font-medium">
                Trips ready to bill
                <button type="button" className="text-[14px] font-normal text-route hover:underline" onClick={() => setPicked(picked.size === trips.length ? new Set() : new Set(trips.map((t) => t.id)))}>
                  {picked.size === trips.length ? 'Clear' : 'Select all'}
                </button>
              </legend>
              {trips.map((t) => (
                <label key={t.id} className="flex cursor-pointer items-start gap-3 rounded-md border border-rule px-3 py-2.5 hover:bg-paper/70 has-[:checked]:border-route has-[:checked]:bg-route/5">
                  <input type="checkbox" className="mt-1 accent-[#1e5b3f]" checked={picked.has(t.id)} onChange={() => toggle(t.id)} />
                  <span className="flex-1">
                    <span className="flex justify-between gap-3">
                      <span className="font-medium tabular-nums">{t.tripNo}</span>
                      <span className="tabular-nums">{formatRupees(t.freightAmount)}</span>
                    </span>
                    <span className="block text-[14px] text-muted">
                      {[t.from && t.to ? `${t.from} to ${t.to}` : null, t.registrationNo].filter(Boolean).join(', ')}
                      {t.billableCharges ? `; charges ${formatRupees(t.billableCharges)}` : ''}
                      {t.detention ? `; detention ${formatRupees(t.detention)}` : ''}
                    </span>
                    {t.freightAmount == null ? <span className="block text-[14px] text-[#a3341f]">No freight amount; set it on the trip first.</span> : null}
                  </span>
                </label>
              ))}
            </fieldset>
          )
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Invoice date">{(id) => <Input id={id} type="date" value={invoiceDate} max={localToday()} onChange={(e) => setInvoiceDate(e.target.value)} />}</Field>
        </div>
        <label className="flex items-center gap-2 text-[15px]">
          <input type="checkbox" className="accent-[#1e5b3f]" checked={includeCharges} onChange={(e) => setIncludeCharges(e.target.checked)} />
          Add approved charges marked as billable to the customer
        </label>
        {chosen.length ? (
          <p className="text-[15px]">
            {chosen.length} {chosen.length === 1 ? 'trip' : 'trips'}, {formatRupees(estimate)} before GST.
            {billable.data?.credit?.limit != null && billable.data.credit.outstanding + estimate > billable.data.credit.limit ? (
              <span className="block text-[14px] text-[#a3341f]">
                This customer already owes ₹{formatMoney(billable.data.credit.outstanding)}; with this invoice they go past their ₹{formatMoney(billable.data.credit.limit)} credit limit.
              </span>
            ) : null}
            {waiting ? <span className="block text-[14px] text-[#8a5a00]">{waiting} billable {waiting === 1 ? 'charge is' : 'charges are'} still waiting for approval and will be left out.</span> : null}
          </p>
        ) : null}
        {save.error ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}

// ------------------------------------------------------------------ billing settings
const REGIMES: Array<{ value: GstRegime; label: string; detail: string }> = [
  { value: 'RCM', label: 'Reverse charge, 5%', detail: 'The customer pays the GST to the government. The invoice states the tax but does not collect it.' },
  { value: 'FCM_5', label: 'Forward charge, 5%', detail: 'You charge 5% and pay it; no input tax credit on your own purchases.' },
  { value: 'FCM_18', label: 'Forward charge, 18%', detail: 'You charge 18% and pay it, and claim input tax credit.' },
];

function BillingSettingsSheet({ current, onClose }: { current: BillingSettings | null; onClose: () => void }) {
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<{ items: Branch[] }>('/v1/branches') });
  const [f, setF] = useState({
    legalName: current?.legalName ?? '',
    gstRegime: current?.gstRegime ?? ('RCM' as GstRegime),
    gstRate: String(current?.gstRate ?? 5),
    sacCode: current?.sacCode ?? '996791',
    invoicePrefix: current?.invoicePrefix ?? '',
    pan: current?.pan ?? '',
    bankName: current?.bankName ?? '',
    bankAccountNo: current?.bankAccountNo ?? '',
    bankIfsc: current?.bankIfsc ?? '',
    terms: current?.terms ?? '',
  });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const save = useSave<object>('PUT', '/v1/billing-settings', [['billing-settings']], onClose);
  const e = save.errors;
  const opt = (v: string) => (v.trim() ? v.trim() : undefined);
  return (
    <Sheet
      open
      title="Billing settings"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            busy={save.isPending}
            disabled={!f.legalName.trim() || !f.invoicePrefix.trim()}
            onClick={() =>
              save.mutate({
                legalName: f.legalName.trim(),
                gstRegime: f.gstRegime,
                gstRate: Number(f.gstRate),
                sacCode: f.sacCode.trim(),
                invoicePrefix: f.invoicePrefix.trim().toUpperCase(),
                pan: opt(f.pan),
                bankName: opt(f.bankName),
                bankAccountNo: opt(f.bankAccountNo),
                bankIfsc: opt(f.bankIfsc),
                terms: opt(f.terms),
                ...(current ? { version: current.version } : {}),
              })
            }
          >
            Save settings
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <Field label="Legal name on invoices" error={e.legalName}>{(id) => <Input id={id} value={f.legalName} onChange={(x) => set({ legalName: x.target.value })} />}</Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[15px] font-medium">GST on freight</legend>
          {REGIMES.map((r) => (
            <label key={r.value} className="flex cursor-pointer gap-3 rounded-md border border-rule px-3 py-2.5 has-[:checked]:border-route has-[:checked]:bg-route/5">
              <input type="radio" name="regime" className="mt-1 accent-[#1e5b3f]" checked={f.gstRegime === r.value} onChange={() => set({ gstRegime: r.value, gstRate: String(DEFAULT_GST_RATE[r.value]) })} />
              <span>
                <span className="block text-[15px] font-medium">{r.label}</span>
                <span className="block text-[14px] text-muted">{r.detail}</span>
              </span>
            </label>
          ))}
          <p className="text-[13px] text-muted">The option is chosen once a year with the GST department. Confirm it with your CA.</p>
        </fieldset>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Rate (%)" error={e.gstRate}>{(id) => <Input id={id} type="number" min={0} max={28} step="0.01" value={f.gstRate} onChange={(x) => set({ gstRate: x.target.value })} />}</Field>
          <Field label="SAC code" error={e.sacCode}>{(id) => <Input id={id} inputMode="numeric" value={f.sacCode} onChange={(x) => set({ sacCode: x.target.value })} />}</Field>
          <Field label="Invoice prefix" error={e.invoicePrefix} hint={f.invoicePrefix ? `First number: ${f.invoicePrefix.toUpperCase()}/2627/0001` : 'Up to 5 letters or digits'}>
            {(id, d) => <Input id={id} aria-describedby={d} maxLength={5} value={f.invoicePrefix} onChange={(x) => set({ invoicePrefix: x.target.value.toUpperCase() })} />}
          </Field>
        </div>
        <Field label="PAN" error={e.pan}>{(id) => <Input id={id} maxLength={10} value={f.pan} onChange={(x) => set({ pan: x.target.value.toUpperCase() })} />}</Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Bank" error={e.bankName}>{(id) => <Input id={id} value={f.bankName} onChange={(x) => set({ bankName: x.target.value })} />}</Field>
          <Field label="Account number" error={e.bankAccountNo}>{(id) => <Input id={id} inputMode="numeric" value={f.bankAccountNo} onChange={(x) => set({ bankAccountNo: x.target.value })} />}</Field>
          <Field label="IFSC" error={e.bankIfsc}>{(id) => <Input id={id} maxLength={11} value={f.bankIfsc} onChange={(x) => set({ bankIfsc: x.target.value.toUpperCase() })} />}</Field>
        </div>
        <Field label="Terms printed on invoices" error={e.terms}>{(id) => <Input id={id} value={f.terms} onChange={(x) => set({ terms: x.target.value })} />}</Field>
        {save.error && !Object.keys(e).length ? <ErrorNote error={save.error} /> : null}

        <section className="flex flex-col gap-2 border-t border-rule pt-4">
          <h3 className="text-[15px] font-medium">Branch GSTINs</h3>
          <p className="text-[14px] text-muted">Invoices are issued from a branch and carry its GSTIN. Its first two digits set the state for CGST and SGST or IGST.</p>
          {branches.data?.items.map((b) => <BranchGstin key={b.id} branch={b} />)}
        </section>
      </div>
    </Sheet>
  );
}

function BranchGstin({ branch }: { branch: Branch }) {
  const [gstin, setGstin] = useState(branch.gstin ?? '');
  const [address, setAddress] = useState(branch.address ?? '');
  const save = useSave<object>('PATCH', `/v1/branches/${branch.id}`, [['branches']]);
  const changed = gstin !== (branch.gstin ?? '') || address !== (branch.address ?? '');
  return (
    <div className="flex flex-col gap-2 rounded-md border border-rule p-3">
      <p className="text-[15px] font-medium">{branch.name}</p>
      <div className="grid grid-cols-[1fr_2fr] gap-3">
        <Field label="GSTIN" error={save.errors.gstin}>{(id) => <Input id={id} maxLength={15} value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} />}</Field>
        <Field label="Address on invoices">{(id) => <Input id={id} value={address} onChange={(e) => setAddress(e.target.value)} />}</Field>
      </div>
      {changed ? (
        <Button variant="secondary" className="self-start" busy={save.isPending} onClick={() => save.mutate({ gstin: gstin.trim() || null, address: address.trim() || undefined, version: branch.version })}>
          Save branch
        </Button>
      ) : null}
      {save.error && !Object.keys(save.errors).length ? <ErrorNote error={save.error} /> : null}
    </div>
  );
}

// ------------------------------------------------------------------ invoice document
export function InvoiceDetailPage() {
  const { id } = useParams();
  const { can } = useSession();
  const navigate = useNavigate();
  const [sheet, setSheet] = useState<'issue' | 'cancel' | 'discard' | 'pay' | 'credit' | null>(null);
  const q = useQuery({ queryKey: ['invoice', id], queryFn: () => api<InvoiceDetail>(`/v1/invoices/${id}`) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const inv = q.data;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link to="/invoices" className="inline-flex items-center gap-1.5 text-[15px] text-route hover:underline"><ArrowLeft className="size-4" aria-hidden /> Invoices</Link>
        <div className="flex flex-wrap gap-2">
          {inv.status === 'DRAFT' && can('invoice:write') ? <Button variant="secondary" onClick={() => setSheet('discard')}>Discard draft</Button> : null}
          {inv.status === 'DRAFT' && can('invoice:issue') ? <Button onClick={() => setSheet('issue')}>Issue invoice</Button> : null}
          {inv.status === 'ISSUED' && can('invoice:issue') && !inv.allocations.length && !inv.creditNotes.length ? <Button variant="secondary" onClick={() => setSheet('cancel')}>Cancel invoice</Button> : null}
          {inv.status === 'ISSUED' && inv.balance > 0 && can('invoice:issue') ? <Button variant="secondary" onClick={() => setSheet('credit')}>Credit note</Button> : null}
          {inv.status === 'ISSUED' && inv.balance > 0 && can('payment:write') ? <Button variant="secondary" onClick={() => setSheet('pay')}>Record payment</Button> : null}
          {inv.status !== 'DRAFT' ? <Button onClick={() => window.print()}><Printer className="size-4" aria-hidden /> Print or save as PDF</Button> : null}
        </div>
      </div>
      {inv.status === 'DRAFT' ? (
        <p className="max-w-[75ch] text-[15px] text-ink-soft print:hidden">
          This is a draft. Amounts are worked out again from the trips, approved charges and billing settings when it is issued.
          {!can('invoice:issue') ? ' An accountant or the company admin issues it.' : ''}
        </p>
      ) : null}
      {inv.status === 'CANCELLED' ? (
        <p className="rounded-md border border-[#a3341f]/40 bg-[#a3341f]/5 p-3 text-[15px]">Cancelled: {inv.cancelReason}</p>
      ) : null}
      <InvoiceDocument inv={inv} />
      {inv.status === 'ISSUED' ? <InvoiceMoney inv={inv} /> : null}
      <p className="text-[14px] text-muted print:hidden">
        Trips: {inv.trips.map((t, i) => <span key={t.id}>{i ? ', ' : ''}<Link to={`/trips/${t.id}`} className="tabular-nums text-route hover:underline">{t.tripNo}</Link></span>)}
      </p>
      {sheet === 'issue' ? <IssueSheet inv={inv} onClose={() => setSheet(null)} /> : null}
      {sheet === 'cancel' ? <CancelSheet inv={inv} onClose={() => setSheet(null)} /> : null}
      {sheet === 'pay' ? <RecordPayment customerId={inv.customerId} invoiceId={inv.id} onClose={() => setSheet(null)} /> : null}
      {sheet === 'credit' ? <CreditNoteSheet invoiceId={inv.id} invoiceNo={inv.invoiceNo!} balance={inv.balance} gstRate={inv.gstRate} reverseCharge={inv.reverseCharge} onClose={() => setSheet(null)} /> : null}
      {sheet === 'discard' ? <DiscardSheet inv={inv} onClose={() => setSheet(null)} onDone={() => navigate('/invoices')} /> : null}
    </div>
  );
}

function InvoiceMoney({ inv }: { inv: InvoiceDetail }) {
  return (
    <section className="mx-auto flex w-full max-w-[860px] flex-col gap-3 print:hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-[20px] font-semibold">Payments</h2>
        <p className="text-[15px]">
          {inv.balance > 0 ? <>Still due <span className="font-semibold tabular-nums">₹{formatMoney(inv.balance)}</span></> : <span className="font-medium text-route">Settled in full</span>}
        </p>
      </div>
      {!inv.allocations.length && !inv.creditNotes.length ? (
        <p className="text-[15px] text-muted">Nothing received yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-rule-soft border-y border-rule text-[15px]">
          {inv.allocations.map((a) => (
            <li key={a.id} className="flex justify-between gap-4 py-2">
              <span>Receipt <span className="tabular-nums">{a.receiptNo}</span>, {formatDate(a.receivedOn)}, {a.mode}</span>
              <span className="tabular-nums">₹{formatMoney(a.amount)}</span>
            </li>
          ))}
          {inv.creditNotes.map((n) => (
            <li key={n.id} className="flex justify-between gap-4 py-2">
              <span>Credit note <Link to={`/credit-notes/${n.id}`} className="tabular-nums text-route hover:underline">{n.creditNoteNo}</Link>, {formatDate(n.noteDate)}: {n.reason}</span>
              <span className="tabular-nums">₹{formatMoney(n.total)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function InvoiceDocument({ inv }: { inv: InvoiceDetail }) {
  const s = inv.supplier ?? {};
  const b = inv.buyer ?? {};
  const half = inv.gstRate / 2;
  const taxHead = inv.interState ? [`IGST ${inv.gstRate}%`] : [`CGST ${half}%`, `SGST ${half}%`];
  return (
    <article className="relative mx-auto w-full max-w-[860px] bg-surface p-8 text-[14px] leading-relaxed text-ink shadow-[0_0_0_1px_var(--color-rule)] print:max-w-none print:p-0 print:shadow-none">
      {inv.status !== 'ISSUED' ? (
        <p aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center font-plate text-[96px] font-bold uppercase tracking-[0.08em] text-ink/[0.05] [transform:rotate(-18deg)]">
          {inv.status === 'DRAFT' ? 'Draft' : 'Cancelled'}
        </p>
      ) : null}
      <header className="flex flex-wrap items-start justify-between gap-6 border-b-2 border-ink pb-4">
        <div>
          <p className="text-[20px] font-semibold leading-tight">{s.legalName ?? 'Legal name not set'}</p>
          {s.address ? <p className="max-w-[44ch] text-ink-soft">{s.address}</p> : null}
          <p className="tabular-nums">GSTIN {s.gstin ?? <span className="text-[#a3341f]">not set</span>}{s.pan ? `, PAN ${s.pan}` : ''}</p>
        </div>
        <div className="text-right">
          <p className="font-plate text-[24px] font-bold leading-none tracking-[0.02em]">Tax invoice</p>
          <dl className="mt-2 grid grid-cols-[auto_auto] justify-end gap-x-3 tabular-nums">
            <dt className="text-muted">Number</dt><dd className="font-medium">{inv.invoiceNo ?? 'Given at issue'}</dd>
            <dt className="text-muted">Date</dt><dd>{formatDate(inv.invoiceDate)}</dd>
            <dt className="text-muted">Due</dt><dd>{formatDate(inv.dueDate)}</dd>
          </dl>
        </div>
      </header>

      <section className="grid gap-6 border-b border-rule py-4 sm:grid-cols-2">
        <div>
          <p className="text-[13px] text-muted">Billed to</p>
          <p className="text-[16px] font-medium">{b.name}</p>
          {b.billingAddress ? <p className="text-ink-soft">{b.billingAddress}</p> : null}
          <p className="tabular-nums">{b.gstin ? `GSTIN ${b.gstin}` : 'Unregistered'}</p>
        </div>
        <dl className="grid grid-cols-[auto_1fr] content-start gap-x-4">
          <dt className="text-muted">Place of supply</dt><dd>{stateLabel(inv.placeOfSupply)}</dd>
          <dt className="text-muted">Service</dt><dd>Transport of goods by road</dd>
          <dt className="text-muted">Reverse charge</dt><dd>{inv.reverseCharge ? 'Yes' : 'No'}</dd>
        </dl>
      </section>

      <table className="mt-4 w-full border-collapse">
        <thead>
          <tr className="border-b border-ink text-left text-[13px] text-muted">
            <th className="py-2 pr-2 font-medium">#</th>
            <th className="py-2 pr-2 font-medium">Description</th>
            <th className="py-2 pr-2 font-medium">SAC</th>
            <th className="py-2 pr-2 text-right font-medium">Taxable value</th>
            {taxHead.map((h) => <th key={h} className="py-2 pr-2 text-right font-medium">{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {inv.lines.map((l) => (
            <tr key={l.id} className="border-b border-rule-soft align-top">
              <td className="py-2 pr-2 tabular-nums text-muted">{l.seq}</td>
              <td className="py-2 pr-2">{l.description}</td>
              <td className="py-2 pr-2 tabular-nums">{l.sacCode}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{formatMoney(l.taxableValue)}</td>
              {inv.interState
                ? <td className="py-2 pr-2 text-right tabular-nums">{formatMoney(l.igst)}</td>
                : (<><td className="py-2 pr-2 text-right tabular-nums">{formatMoney(l.cgst)}</td><td className="py-2 pr-2 text-right tabular-nums">{formatMoney(l.sgst)}</td></>)}
            </tr>
          ))}
        </tbody>
      </table>

      <section className="mt-4 flex flex-wrap justify-between gap-6">
        <div className="max-w-[46ch] flex-1">
          <p className="text-[13px] text-muted">Amount in words</p>
          <p className="font-medium">{inv.amountInWords}</p>
          {inv.reverseCharge ? (
            <p className="mt-3 rounded border border-rule p-2">
              Tax is payable by the recipient on reverse charge: GST of ₹{formatMoney(inv.taxOnReverseCharge)} at {inv.gstRate}%
              {inv.interState ? ' (IGST)' : ` (CGST ₹${formatMoney(inv.cgst)}, SGST ₹${formatMoney(inv.sgst)})`}. It is not included in the amount payable to us.
            </p>
          ) : null}
        </div>
        <dl className="grid min-w-[280px] grid-cols-[1fr_auto] gap-x-6 gap-y-1 tabular-nums">
          <dt className="text-ink-soft">Taxable value</dt><dd className="text-right">{formatMoney(inv.taxableValue)}</dd>
          {inv.reverseCharge ? (
            <><dt className="text-ink-soft">GST (reverse charge, paid by recipient)</dt><dd className="text-right">0.00</dd></>
          ) : inv.interState ? (
            <><dt className="text-ink-soft">IGST {inv.gstRate}%</dt><dd className="text-right">{formatMoney(inv.igst)}</dd></>
          ) : (
            <><dt className="text-ink-soft">CGST {half}%</dt><dd className="text-right">{formatMoney(inv.cgst)}</dd><dt className="text-ink-soft">SGST {half}%</dt><dd className="text-right">{formatMoney(inv.sgst)}</dd></>
          )}
          {inv.roundOff ? (<><dt className="text-ink-soft">Round off</dt><dd className="text-right">{formatMoney(inv.roundOff)}</dd></>) : null}
          <dt className="border-t-2 border-ink pt-1 text-[16px] font-semibold">Amount payable</dt>
          <dd className="border-t-2 border-ink pt-1 text-right text-[16px] font-semibold">₹{formatMoney(inv.total)}</dd>
        </dl>
      </section>

      <footer className="mt-8 flex flex-wrap items-end justify-between gap-6 border-t border-rule pt-4">
        <div className="max-w-[50ch] text-ink-soft">
          {s.bankAccountNo ? <p>Pay to {s.bankName ? `${s.bankName}, ` : ''}account {s.bankAccountNo}{s.bankIfsc ? `, IFSC ${s.bankIfsc}` : ''}.</p> : null}
          {s.terms ? <p className="mt-1">{s.terms}</p> : null}
          {inv.notes ? <p className="mt-1">{inv.notes}</p> : null}
        </div>
        <div className="text-right">
          <p>For {s.legalName}</p>
          <p className="mt-10 border-t border-ink pt-1 text-[13px] text-muted">Authorised signatory</p>
        </div>
      </footer>
    </article>
  );
}

function IssueSheet({ inv, onClose }: { inv: InvoiceDetail; onClose: () => void }) {
  const save = useSave<{ version: number }>('POST', `/v1/invoices/${inv.id}/issue`, [['invoice', inv.id], ['invoices'], ['billable'], ['trips']], onClose);
  return (
    <Sheet open title="Issue this invoice?" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Not yet</Button><Button busy={save.isPending} onClick={() => save.mutate({ version: inv.version })}>Issue invoice</Button></>}>
      <div className="flex flex-col gap-3 text-[15px]">
        <p>It gets the next invoice number, its details are fixed, and its {inv.trips.length === 1 ? 'trip moves' : `${inv.trips.length} trips move`} to invoiced.</p>
        <p>After this it can only be cancelled with a reason; the number is never reused.</p>
        {save.error ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}

function CancelSheet({ inv, onClose }: { inv: InvoiceDetail; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const save = useSave<{ reason: string; version: number }>('POST', `/v1/invoices/${inv.id}/cancel`, [['invoice', inv.id], ['invoices'], ['billable'], ['trips']], onClose);
  return (
    <Sheet open title={`Cancel invoice ${inv.invoiceNo}?`} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Keep it</Button><Button variant="danger" busy={save.isPending} disabled={reason.trim().length < 5} onClick={() => save.mutate({ reason, version: inv.version })}>Cancel invoice</Button></>}>
      <div className="flex flex-col gap-3 text-[15px]">
        <p>The trips become ready to bill again. The cancelled invoice stays on record with its number.</p>
        <p className="text-[14px] text-muted">If it is already reported in your GST return, raise a credit note instead; ask your CA.</p>
        <Field label="Reason">{(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        {save.error ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}

function DiscardSheet({ inv, onClose, onDone }: { inv: InvoiceDetail; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const discard = async () => {
    setBusy(true);
    try {
      await api(`/v1/invoices/${inv.id}`, { method: 'DELETE' });
      onDone();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return (
    <Sheet open title="Discard this draft?" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Keep draft</Button><Button variant="danger" busy={busy} onClick={discard}>Discard draft</Button></>}>
      <p className="text-[15px]">Its trips become ready to bill again. Nothing is numbered, so nothing is lost.</p>
      {error ? <ErrorNote error={error} /> : null}
    </Sheet>
  );
}
