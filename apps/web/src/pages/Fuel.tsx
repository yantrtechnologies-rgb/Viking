import { useQuery } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { EXPENSE_CATEGORIES, FUEL_TYPES } from '@viking/domain';
import { api } from '../lib/api';
import { formatDateTime, formatNumber, formatRupees, humanize } from '../lib/format';
import { useSave } from '../lib/form';
import { useSession } from '../lib/session';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Plate, Select, Sheet, Status, Table, Td } from '../components/ui';

type Decision = 'PENDING' | 'APPROVED' | 'REJECTED';

interface FuelRow {
  id: string;
  vehicleId: string;
  tripId: string | null;
  registrationNo: string;
  tripNo: string | null;
  fuelType: string;
  litres: number;
  pricePerLitre: number;
  amount: number;
  odometerKm: number | null;
  fullTank: boolean;
  stationName: string | null;
  receiptNo: string | null;
  filledAt: string;
  anomalies: Array<{ code: string; detail: string }>;
  status: Decision;
  recordedBy: string | null;
  decisionNote: string | null;
  version: number;
}

interface ExpenseRow {
  id: string;
  tripId: string | null;
  tripNo: string | null;
  registrationNo: string | null;
  category: string;
  amount: number;
  description: string | null;
  incurredAt: string;
  paidBy: string;
  recoverable: boolean;
  status: Decision;
  recordedBy: string | null;
  decisionNote: string | null;
  version: number;
}

interface SummaryRow {
  vehicleId: string;
  registrationNo: string;
  fills: number;
  litres: number;
  amount: number;
  km: number | null;
  kmpl: number | null;
  expectedKmpl: number | null;
  costPerKm: number | null;
  variancePct: number | null;
}

interface TripCostsData {
  freight: number;
  fuelCost: number;
  expenses: Record<string, number>;
  totalCost: number;
  recoverable: number;
  profit: number;
  pending: { fuel: number; expenses: number };
}

const tone = (s: Decision) => (s === 'APPROVED' ? 'done' : s === 'REJECTED' ? 'exception' : 'attention');
const nowLocal = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};
const toIso = (local: string) => new Date(local).toISOString();

// ------------------------------------------------------------------ page
export function FuelAndExpenses() {
  const { can, has } = useSession();
  const [tab, setTab] = useState<'fuel' | 'expenses' | 'mileage'>('fuel');
  const [status, setStatus] = useState<string>(can('expense:approve') && has('EXPENSE_CONTROL') ? 'PENDING' : '');
  const [sheet, setSheet] = useState<'fuel' | 'expense' | null>(null);
  const tabs = [
    { id: 'fuel', label: 'Fuel' },
    { id: 'expenses', label: 'Trip expenses' },
    ...(can('expense:read') ? [{ id: 'mileage', label: 'Mileage' }] : []),
  ] as const;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Fuel and expenses"
        description="Every fill and trip cost, checked by someone other than the person who recorded it. Unusual fills are flagged for a second look."
        actions={
          can('expense:write') ? (
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setSheet('expense')}>Add expense</Button>
              <Button onClick={() => setSheet('fuel')}>Record fuel</Button>
            </div>
          ) : null
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" className="flex gap-1 rounded-md bg-rule-soft p-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              className={`rounded px-3 py-1.5 text-[15px] ${tab === t.id ? 'bg-surface font-medium shadow-sm' : 'text-muted hover:text-ink'}`}
              onClick={() => setTab(t.id as typeof tab)}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab !== 'mileage' ? (
          <div className="flex items-center gap-3">
            <label htmlFor="cost-status" className="text-[14px] text-muted">Show</label>
            <Select id="cost-status" className="w-48" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Everything</option>
              <option value="PENDING">Waiting for approval</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
            </Select>
          </div>
        ) : null}
      </div>
      {tab === 'fuel' ? <FuelList status={status} /> : tab === 'expenses' ? <ExpenseList status={status} /> : <Mileage />}
      {sheet === 'fuel' ? <RecordFuel onClose={() => setSheet(null)} /> : null}
      {sheet === 'expense' ? <AddExpense onClose={() => setSheet(null)} /> : null}
    </div>
  );
}

function FuelList({ status, tripId }: { status: string; tripId?: string }) {
  const [open, setOpen] = useState<FuelRow | null>(null);
  const q = useQuery({ queryKey: ['fuel', status], queryFn: () => api<{ items: FuelRow[] }>(`/v1/fuel${status ? `?status=${status}` : ''}`) });
  const items = (q.data?.items ?? []).filter((f) => !tripId || f.tripId === tripId);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorNote error={q.error} />;
  if (!items.length) return <Empty title={status === 'PENDING' ? 'Nothing waiting for approval' : 'No fuel recorded'}>Drivers record fills from the trip; the office can record fuel-card fills here.</Empty>;
  return (
    <>
      <Table head={['Filled', 'Truck', 'Trip', 'Litres', 'Amount', 'Odometer', 'Checks', 'Status']}>
        {items.map((f) => (
          <tr key={f.id} className="cursor-pointer hover:bg-paper/70" onClick={() => setOpen(f)}>
            <Td className="tabular-nums">{formatDateTime(f.filledAt)}</Td>
            <Td><Plate reg={f.registrationNo} size="sm" /></Td>
            <Td>{f.tripNo ? <Link to={`/trips/${f.tripId}`} onClick={(e) => e.stopPropagation()} className="tabular-nums text-route hover:underline">{f.tripNo}</Link> : <span className="text-muted">None</span>}</Td>
            <Td className="tabular-nums">{formatNumber(f.litres)} L</Td>
            <Td className="tabular-nums">{formatRupees(f.amount)}</Td>
            <Td className="tabular-nums">{f.odometerKm != null ? `${formatNumber(f.odometerKm)} km` : ''}</Td>
            <Td>
              {f.anomalies.length ? (
                <span className="inline-flex items-center gap-1 text-[14px] text-[#8a5a00]">
                  <TriangleAlert className="size-4" aria-hidden /> {f.anomalies.length === 1 ? humanize(f.anomalies[0]!.code) : `${f.anomalies.length} to check`}
                </span>
              ) : <span className="text-[14px] text-muted">None</span>}
            </Td>
            <Td><Status value={f.status} tone={tone(f.status)} /></Td>
          </tr>
        ))}
      </Table>
      {open ? <DecideSheet kind="fuel" row={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function ExpenseList({ status, tripId }: { status: string; tripId?: string }) {
  const [open, setOpen] = useState<ExpenseRow | null>(null);
  const path = `/v1/expenses?${new URLSearchParams({ ...(status ? { status } : {}), ...(tripId ? { tripId } : {}) })}`;
  const q = useQuery({ queryKey: ['expenses', status, tripId ?? ''], queryFn: () => api<{ items: ExpenseRow[] }>(path) });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorNote error={q.error} />;
  if (!q.data?.items.length) return <Empty title={status === 'PENDING' ? 'Nothing waiting for approval' : 'No expenses recorded'}>Tolls, parking, loading charges and allowances appear here once recorded.</Empty>;
  return (
    <>
      <Table head={['Date', 'Kind', 'Trip', 'Amount', 'Paid by', 'Billable', 'Status']}>
        {q.data.items.map((e) => (
          <tr key={e.id} className="cursor-pointer hover:bg-paper/70" onClick={() => setOpen(e)}>
            <Td className="tabular-nums">{formatDateTime(e.incurredAt)}</Td>
            <Td>{humanize(e.category)}{e.description ? <span className="block text-[13px] text-muted">{e.description}</span> : null}</Td>
            <Td>{e.tripNo ? <Link to={`/trips/${e.tripId}`} onClick={(x) => x.stopPropagation()} className="tabular-nums text-route hover:underline">{e.tripNo}</Link> : e.registrationNo ? <Plate reg={e.registrationNo} size="sm" /> : null}</Td>
            <Td className="tabular-nums">{formatRupees(e.amount)}</Td>
            <Td>{humanize(e.paidBy)}</Td>
            <Td>{e.recoverable ? 'Yes' : <span className="text-muted">No</span>}</Td>
            <Td><Status value={e.status} tone={tone(e.status)} /></Td>
          </tr>
        ))}
      </Table>
      {open ? <DecideSheet kind="expense" row={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function Mileage() {
  // Local calendar dates (the browser's own day, not UTC).
  const localDate = (ms: number) => { const d = new Date(ms); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const today = localDate(Date.now());
  const [from, setFrom] = useState(localDate(Date.now() - 30 * 86_400_000));
  const [to, setTo] = useState(today);
  const q = useQuery({ queryKey: ['fuel-summary', from, to], queryFn: () => api<{ items: SummaryRow[] }>(`/v1/fuel/summary?from=${from}&to=${to}`) });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="From">{(id) => <Input id={id} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />}</Field>
        <Field label="To">{(id) => <Input id={id} type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} />}</Field>
      </div>
      <p className="max-w-[70ch] text-[14px] text-muted">
        Mileage uses approved full-tank fills: kilometres between the first and last odometer reading, divided by the fuel that refilled the tank in between.
      </p>
      {q.isLoading ? <Loading /> : q.error ? <ErrorNote error={q.error} /> : !q.data?.items.length ? (
        <Empty title="No approved fills in this period" />
      ) : (
        <Table head={['Truck', 'Fills', 'Litres', 'Spent', 'Distance', 'Mileage', 'Expected', 'Cost per km']}>
          {q.data.items.map((r) => (
            <tr key={r.vehicleId}>
              <Td><Link to={`/vehicles/${r.vehicleId}`}><Plate reg={r.registrationNo} size="sm" /></Link></Td>
              <Td className="tabular-nums">{r.fills}</Td>
              <Td className="tabular-nums">{formatNumber(r.litres)} L</Td>
              <Td className="tabular-nums">{formatRupees(r.amount)}</Td>
              <Td className="tabular-nums">{r.km != null ? `${formatNumber(r.km)} km` : <span className="text-muted">Needs two readings</span>}</Td>
              <Td className="tabular-nums">
                {r.kmpl != null ? `${r.kmpl} km/l` : ''}
                {r.variancePct != null ? (
                  <span className={`ml-2 text-[13px] ${r.variancePct < -10 ? 'text-[#a3341f]' : 'text-muted'}`}>{r.variancePct > 0 ? '+' : ''}{r.variancePct}%</span>
                ) : null}
              </Td>
              <Td className="tabular-nums">{r.expectedKmpl != null ? `${r.expectedKmpl} km/l` : <span className="text-muted">Not set</span>}</Td>
              <Td className="tabular-nums">{r.costPerKm != null ? formatRupees(r.costPerKm) : ''}</Td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ approve / reject
function DecideSheet({ kind, row, onClose }: { kind: 'fuel' | 'expense'; row: FuelRow | ExpenseRow; onClose: () => void }) {
  const { can, me } = useSession();
  const [note, setNote] = useState('');
  const base = kind === 'fuel' ? 'fuel' : 'expenses';
  const save = useSave<{ decision: 'APPROVED' | 'REJECTED'; note?: string; version: number }>('POST', `/v1/${base}/${row.id}/decision`, [['fuel'], ['expenses'], ['fuel-summary'], ['trip-costs'], ['vehicle']], onClose);
  const own = row.recordedBy === me.userId;
  const canDecide = can('expense:approve') && row.status === 'PENDING' && !own;
  const fuel = kind === 'fuel' ? (row as FuelRow) : null;
  const exp = kind === 'expense' ? (row as ExpenseRow) : null;
  const facts: Array<[string, string]> = fuel
    ? [
        ['Truck', fuel.registrationNo],
        ['Filled', formatDateTime(fuel.filledAt)],
        ['Fuel', `${formatNumber(fuel.litres)} L ${humanize(fuel.fuelType).toLowerCase()} at ${formatRupees(fuel.pricePerLitre)}/L`],
        ['Amount', formatRupees(fuel.amount)],
        ['Odometer', fuel.odometerKm != null ? `${formatNumber(fuel.odometerKm)} km${fuel.fullTank ? ', tank filled' : ', part fill'}` : 'Not given'],
        ['Station', [fuel.stationName, fuel.receiptNo && `receipt ${fuel.receiptNo}`].filter(Boolean).join(', ') || 'Not given'],
      ]
    : [
        ['Kind', humanize(exp!.category)],
        ['Date', formatDateTime(exp!.incurredAt)],
        ['Amount', formatRupees(exp!.amount)],
        ['Paid by', humanize(exp!.paidBy)],
        ['Billable to customer', exp!.recoverable ? 'Yes' : 'No'],
        ...(exp!.description ? [['Details', exp!.description] as [string, string]] : []),
      ];
  return (
    <Sheet
      open
      title={fuel ? 'Fuel fill' : 'Trip expense'}
      onClose={onClose}
      footer={
        canDecide ? (
          <>
            <Button variant="danger" busy={save.isPending && save.variables?.decision === 'REJECTED'} disabled={note.trim().length < 3} onClick={() => save.mutate({ decision: 'REJECTED', note, version: row.version })}>Reject</Button>
            <Button busy={save.isPending && save.variables?.decision === 'APPROVED'} onClick={() => save.mutate({ decision: 'APPROVED', ...(note.trim() ? { note } : {}), version: row.version })}>Approve</Button>
          </>
        ) : <Button onClick={onClose}>Close</Button>
      }
    >
      <div className="flex flex-col gap-5">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-[15px]">
          {facts.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted">{k}</dt>
              <dd className="tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
        {fuel?.anomalies.length ? (
          <div className="flex flex-col gap-2 rounded-md border border-[#e3a21a]/60 bg-[#e3a21a]/10 p-3">
            <p className="text-[15px] font-medium">Check before approving</p>
            <ul className="flex flex-col gap-1 text-[14px]">
              {fuel.anomalies.map((a) => <li key={a.code}><span className="font-medium">{humanize(a.code)}:</span> {a.detail}</li>)}
            </ul>
            <p className="text-[13px] text-muted">These are prompts, not findings. There may be a good reason; note it when you approve.</p>
          </div>
        ) : null}
        {row.status !== 'PENDING' ? (
          <p className="text-[15px]"><Status value={row.status} tone={tone(row.status)} />{row.decisionNote ? <span className="ml-2 text-muted">{row.decisionNote}</span> : null}</p>
        ) : own ? (
          <p className="text-[14px] text-muted">You recorded this, so someone else has to approve it.</p>
        ) : canDecide ? (
          <Field label="Note" hint="Needed when rejecting.">
            {(id, d) => <Input id={id} aria-describedby={d} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
        ) : null}
        {save.error ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}

// ------------------------------------------------------------------ record
interface VehicleOption { id: string; registrationNo: string }

function useVehicles(enabled: boolean) {
  return useQuery({ queryKey: ['vehicles'], queryFn: () => api<{ items: VehicleOption[] }>('/v1/vehicles'), enabled });
}

export function RecordFuel({ onClose, tripId, vehicleId: fixedVehicle }: { onClose: () => void; tripId?: string; vehicleId?: string }) {
  const vehicles = useVehicles(!fixedVehicle);
  const [key] = useState(() => crypto.randomUUID());
  const [f, setF] = useState({ vehicleId: fixedVehicle ?? '', fuelType: 'DIESEL', litres: '', pricePerLitre: '', amount: '', odometerKm: '', fullTank: true, stationName: '', receiptNo: '', filledAt: nowLocal() });
  const set = (p: Partial<typeof f>) => setF((x) => {
    const n = { ...x, ...p };
    // Work out the amount from litres and price while the person has not typed their own.
    if (('litres' in p || 'pricePerLitre' in p) && n.litres && n.pricePerLitre) n.amount = (Number(n.litres) * Number(n.pricePerLitre)).toFixed(2);
    return n;
  });
  const save = useSave<object>('POST', '/v1/fuel', [['fuel'], ['trip-costs']], onClose);
  const submit = () =>
    save.mutate({
      idempotencyKey: key,
      vehicleId: f.vehicleId,
      ...(tripId ? { tripId } : {}),
      fuelType: f.fuelType,
      litres: Number(f.litres),
      pricePerLitre: Number(f.pricePerLitre),
      amount: Number(f.amount),
      ...(f.odometerKm ? { odometerKm: Number(f.odometerKm) } : {}),
      fullTank: f.fullTank,
      ...(f.stationName.trim() ? { stationName: f.stationName.trim() } : {}),
      ...(f.receiptNo.trim() ? { receiptNo: f.receiptNo.trim() } : {}),
      filledAt: toIso(f.filledAt),
    });
  const e = save.errors;
  return (
    <Sheet
      open
      title="Record fuel"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={save.isPending} disabled={!f.vehicleId || !f.litres || !f.pricePerLitre || !f.amount} onClick={submit}>Save fill</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {!fixedVehicle ? (
          <Field label="Truck" error={e.vehicleId}>
            {(id) => (
              <Select id={id} value={f.vehicleId} onChange={(x) => set({ vehicleId: x.target.value })}>
                <option value="">Choose a truck</option>
                {vehicles.data?.items.map((v) => <option key={v.id} value={v.id}>{v.registrationNo}</option>)}
              </Select>
            )}
          </Field>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Litres" error={e.litres}>{(id) => <Input id={id} type="number" inputMode="decimal" min={0} step="0.01" value={f.litres} onChange={(x) => set({ litres: x.target.value })} />}</Field>
          <Field label="Price per litre (₹)" error={e.pricePerLitre}>{(id) => <Input id={id} type="number" inputMode="decimal" min={0} step="0.01" value={f.pricePerLitre} onChange={(x) => set({ pricePerLitre: x.target.value })} />}</Field>
          <Field label="Amount paid (₹)" error={e.amount}>{(id) => <Input id={id} type="number" inputMode="decimal" min={0} step="0.01" value={f.amount} onChange={(x) => setF((y) => ({ ...y, amount: x.target.value }))} />}</Field>
          <Field label="Fuel">
            {(id) => (
              <Select id={id} value={f.fuelType} onChange={(x) => set({ fuelType: x.target.value })}>
                {FUEL_TYPES.map((t) => <option key={t} value={t}>{humanize(t)}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Odometer (km)" error={e.odometerKm}>{(id) => <Input id={id} type="number" inputMode="numeric" min={0} value={f.odometerKm} onChange={(x) => set({ odometerKm: x.target.value })} />}</Field>
          <Field label="Filled at" error={e.filledAt}>{(id) => <Input id={id} type="datetime-local" value={f.filledAt} max={nowLocal()} onChange={(x) => set({ filledAt: x.target.value })} />}</Field>
          <Field label="Pump">{(id) => <Input id={id} value={f.stationName} onChange={(x) => set({ stationName: x.target.value })} />}</Field>
          <Field label="Receipt number">{(id) => <Input id={id} value={f.receiptNo} onChange={(x) => set({ receiptNo: x.target.value })} />}</Field>
        </div>
        <label className="flex items-center gap-2 text-[15px]">
          <input type="checkbox" className="accent-[#1e5b3f]" checked={f.fullTank} onChange={(x) => set({ fullTank: x.target.checked })} />
          Tank filled to the top
        </label>
        {save.error && !Object.keys(e).length ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}

export function AddExpense({ onClose, tripId }: { onClose: () => void; tripId?: string }) {
  const vehicles = useVehicles(!tripId);
  const [key] = useState(() => crypto.randomUUID());
  const [f, setF] = useState({ vehicleId: '', category: 'TOLL', amount: '', description: '', incurredAt: nowLocal(), paidBy: 'DRIVER_CASH', recoverable: false });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const save = useSave<object>('POST', '/v1/expenses', [['expenses'], ['trip-costs']], onClose);
  const e = save.errors;
  return (
    <Sheet
      open
      title="Add expense"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            busy={save.isPending}
            disabled={!f.amount || (!tripId && !f.vehicleId)}
            onClick={() =>
              save.mutate({
                idempotencyKey: key,
                ...(tripId ? { tripId } : { vehicleId: f.vehicleId }),
                category: f.category,
                amount: Number(f.amount),
                ...(f.description.trim() ? { description: f.description.trim() } : {}),
                incurredAt: toIso(f.incurredAt),
                paidBy: f.paidBy,
                recoverable: f.recoverable,
              })
            }
          >
            Save expense
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {!tripId ? (
          <Field label="Truck" error={e.vehicleId ?? e.tripId}>
            {(id) => (
              <Select id={id} value={f.vehicleId} onChange={(x) => set({ vehicleId: x.target.value })}>
                <option value="">Choose a truck</option>
                {vehicles.data?.items.map((v) => <option key={v.id} value={v.id}>{v.registrationNo}</option>)}
              </Select>
            )}
          </Field>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Kind">
            {(id) => (
              <Select id={id} value={f.category} onChange={(x) => set({ category: x.target.value })}>
                {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Amount (₹)" error={e.amount}>{(id) => <Input id={id} type="number" inputMode="decimal" min={0} step="0.01" value={f.amount} onChange={(x) => set({ amount: x.target.value })} />}</Field>
          <Field label="Paid by">
            {(id) => (
              <Select id={id} value={f.paidBy} onChange={(x) => set({ paidBy: x.target.value })}>
                <option value="DRIVER_CASH">Driver, in cash</option>
                <option value="COMPANY">Company</option>
                <option value="FASTAG">FASTag</option>
                <option value="FLEET_OWNER">Fleet owner</option>
              </Select>
            )}
          </Field>
          <Field label="When" error={e.incurredAt}>{(id) => <Input id={id} type="datetime-local" value={f.incurredAt} max={nowLocal()} onChange={(x) => set({ incurredAt: x.target.value })} />}</Field>
        </div>
        <Field label="Details">{(id) => <Input id={id} value={f.description} onChange={(x) => set({ description: x.target.value })} />}</Field>
        <label className="flex items-center gap-2 text-[15px]">
          <input type="checkbox" className="accent-[#1e5b3f]" checked={f.recoverable} onChange={(x) => set({ recoverable: x.target.checked })} />
          Bill this to the customer
        </label>
        {save.error && !Object.keys(e).length ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}

// ------------------------------------------------------------------ on the trip page
export function TripCosts({ tripId, vehicleId, status }: { tripId: string; vehicleId: string | null; status: string }) {
  const { can, me } = useSession();
  // Freight and margin are the company's business, not the fleet owner's.
  if (me.fleetOwnerId) return null;
  return <TripCostsInner tripId={tripId} vehicleId={vehicleId} status={status} can={can} />;
}

function TripCostsInner({ tripId, vehicleId, status, can }: { tripId: string; vehicleId: string | null; status: string; can: ReturnType<typeof useSession>['can'] }) {
  const [sheet, setSheet] = useState<'fuel' | 'expense' | null>(null);
  const costs = useQuery({ queryKey: ['trip-costs', tripId], queryFn: () => api<TripCostsData>(`/v1/trips/${tripId}/costs`), enabled: can('expense:read') });
  const recording = can('expense:write') && vehicleId && !['DRAFT', 'CANCELLED', 'CLOSED'].includes(status);
  if (!can('expense:read') && !recording) return null;
  const c = costs.data;
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[20px] font-semibold">Costs</h2>
        {recording ? (
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setSheet('expense')}>Add expense</Button>
            <Button variant="secondary" onClick={() => setSheet('fuel')}>Record fuel</Button>
          </div>
        ) : null}
      </div>
      {can('expense:read') ? (
        costs.isLoading ? <Loading /> : costs.error ? <ErrorNote error={costs.error} /> : c ? (
          <div className="flex flex-col gap-3">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-[15px] sm:grid-cols-[auto_auto] sm:justify-start">
              <dt className="text-muted">Freight</dt><dd className="tabular-nums">{formatRupees(c.freight)}</dd>
              {c.recoverable ? (<><dt className="text-muted">Charges billable to customer</dt><dd className="tabular-nums">{formatRupees(c.recoverable)}</dd></>) : null}
              <dt className="text-muted">Fuel</dt><dd className="tabular-nums">{formatRupees(c.fuelCost)}</dd>
              {Object.entries(c.expenses).map(([k, v]) => (<div key={k} className="contents"><dt className="text-muted">{humanize(k)}</dt><dd className="tabular-nums">{formatRupees(v)}</dd></div>))}
              <dt className="border-t border-rule pt-1 font-medium">Trip margin</dt>
              <dd className={`border-t border-rule pt-1 font-semibold tabular-nums ${c.profit < 0 ? 'text-[#a3341f]' : ''}`}>{formatRupees(c.profit)}</dd>
            </dl>
            {c.pending.fuel + c.pending.expenses ? (
              <p className="text-[14px] text-muted">
                Approved costs only. {c.pending.fuel + c.pending.expenses} still waiting for approval, <Link to="/costs" className="text-route hover:underline">review them</Link>.
              </p>
            ) : null}
            <ExpenseList status="" tripId={tripId} />
          </div>
        ) : null
      ) : (
        <p className="text-[15px] text-muted">Record each fill and each toll or charge as it happens; the office approves them.</p>
      )}
      {sheet === 'fuel' && vehicleId ? <RecordFuel tripId={tripId} vehicleId={vehicleId} onClose={() => setSheet(null)} /> : null}
      {sheet === 'expense' ? <AddExpense tripId={tripId} onClose={() => setSheet(null)} /> : null}
    </section>
  );
}
