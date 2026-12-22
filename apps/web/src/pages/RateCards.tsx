import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, Pencil, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { LANE_IMPORT_COLUMNS, laneKey, parseLaneImport, RATE_BASES, type LaneImportRow, type RateBasis } from '@viking/domain';
import { api } from '../lib/api';
import { formatDate, formatMoney } from '../lib/format';
import { useSave } from '../lib/form';
import { useSession } from '../lib/session';
import type { Customer } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Sheet, Status, Table, Td } from '../components/ui';

interface RateCard {
  id: string;
  customerId: string | null;
  customerName: string | null;
  name: string;
  validFrom: string;
  validTo: string | null;
  status: 'ACTIVE' | 'ARCHIVED';
  notes: string | null;
  detentionFreeHours: number | null;
  detentionPerDay: number | null;
  version: number;
  laneCount?: number;
}
interface Lane {
  id: string;
  origin: string;
  destination: string;
  vehicleType: string | null;
  basis: RateBasis;
  rate: number;
  minCharge: number | null;
  distanceKm: number | null;
  extraStopCharge: number | null;
}

const KEYS = [['rate-cards'], ['rate-card']];
const BASIS: Record<RateBasis, string> = { PER_TRIP: 'per trip', PER_TONNE: 'per tonne', PER_KM: 'per km' };
const localToday = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};
const inForce = (c: RateCard) => c.status === 'ACTIVE' && c.validFrom <= localToday() && (!c.validTo || c.validTo >= localToday());
const validity = (c: RateCard) => (c.validTo ? `${formatDate(c.validFrom)} to ${formatDate(c.validTo)}` : `From ${formatDate(c.validFrom)}`);

// ------------------------------------------------------------------ list
export function RateCards() {
  const { can } = useSession();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: ['rate-cards'], queryFn: () => api<{ items: RateCard[] }>('/v1/rate-cards') });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Rate cards"
        description="Agreed freight by lane. New trips take their freight from the customer’s own card, or the standard card when the customer has none for that lane."
        actions={can('rate:write') ? <Button onClick={() => setAdding(true)}>New rate card</Button> : null}
      />
      {q.isLoading ? <Loading /> : q.error ? <ErrorNote error={q.error} /> : !q.data?.items.length ? (
        <Empty title="No rate cards yet" action={can('rate:write') ? <Button onClick={() => setAdding(true)}>Create the standard rate card</Button> : undefined}>
          Start with a standard card for all customers, then add contract rates for customers who have them.
        </Empty>
      ) : (
        <Table head={['Card', 'For', 'Valid', 'Lanes', 'Status']}>
          {q.data.items.map((c) => (
            <tr key={c.id} className="cursor-pointer hover:bg-paper/70" onClick={() => navigate(`/rates/${c.id}`)}>
              <Td><Link to={`/rates/${c.id}`} className="font-medium text-route hover:underline">{c.name}</Link></Td>
              <Td>{c.customerName ?? <span className="text-muted">All customers</span>}</Td>
              <Td className="tabular-nums">{validity(c)}</Td>
              <Td className="text-right tabular-nums">{c.laneCount}</Td>
              <Td>{c.status === 'ARCHIVED' ? <Status value="Archived" tone="exception" /> : inForce(c) ? <Status value="In force" tone="done" /> : <Status value={c.validFrom > localToday() ? 'Not yet in force' : 'Expired'} tone="attention" />}</Td>
            </tr>
          ))}
        </Table>
      )}
      {adding ? <CardSheet onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function CardSheet({ onClose, card }: { onClose: () => void; card?: RateCard }) {
  const navigate = useNavigate();
  const customers = useQuery({ queryKey: ['customers', ''], queryFn: () => api<{ items: Customer[] }>('/v1/customers'), enabled: !card });
  const [f, setF] = useState({ customerId: card?.customerId ?? '', name: card?.name ?? '', validFrom: card?.validFrom ?? localToday(), validTo: card?.validTo ?? '', notes: card?.notes ?? '', freeHours: card?.detentionFreeHours?.toString() ?? '', perDay: card?.detentionPerDay?.toString() ?? '' });
  const create = useSave<object, RateCard>('POST', '/v1/rate-cards', KEYS, (c) => navigate(`/rates/${c.id}`));
  const update = useSave<object>('PATCH', `/v1/rate-cards/${card?.id}`, KEYS, onClose);
  const save = card ? update : create;
  const e = save.errors;
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const detention = { detentionFreeHours: num(f.freeHours), detentionPerDay: num(f.perDay) };
  const submit = () =>
    card
      ? update.mutate({ name: f.name, validFrom: f.validFrom, validTo: f.validTo || null, notes: f.notes.trim() || null, ...detention, version: card.version })
      : create.mutate({
          ...(f.customerId ? { customerId: f.customerId } : {}),
          name: f.name,
          validFrom: f.validFrom,
          ...(f.validTo ? { validTo: f.validTo } : {}),
          ...(f.notes.trim() ? { notes: f.notes.trim() } : {}),
          ...(detention.detentionFreeHours !== null ? { detentionFreeHours: detention.detentionFreeHours } : {}),
          ...(detention.detentionPerDay !== null ? { detentionPerDay: detention.detentionPerDay } : {}),
        });
  return (
    <Sheet
      open
      title={card ? 'Change rate card' : 'New rate card'}
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.isPending} onClick={submit}>{card ? 'Save' : 'Create card'}</Button></>}
    >
      <div className="flex flex-col gap-4">
        {!card ? (
          <Field label="For" hint="A standard card applies to every customer without their own rate for the lane.">
            {(id, d) => (
              <Select id={id} aria-describedby={d} value={f.customerId} onChange={(x) => setF({ ...f, customerId: x.target.value })}>
                <option value="">All customers (standard rates)</option>
                {customers.data?.items.filter((c) => c.status === 'ACTIVE').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            )}
          </Field>
        ) : null}
        <Field label="Name" error={e.name}>{(id) => <Input id={id} value={f.name} placeholder="For example: Standard rates 2026–27" onChange={(x) => setF({ ...f, name: x.target.value })} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Valid from" error={e.validFrom}>{(id) => <Input id={id} type="date" value={f.validFrom} onChange={(x) => setF({ ...f, validFrom: x.target.value })} />}</Field>
          <Field label="Valid until" hint="Leave empty for no end date." error={e.validTo}>{(id, d) => <Input id={id} aria-describedby={d} type="date" min={f.validFrom} value={f.validTo} onChange={(x) => setF({ ...f, validTo: x.target.value })} />}</Field>
        </div>
        <Field label="Notes">{(id) => <Input id={id} value={f.notes} onChange={(x) => setF({ ...f, notes: x.target.value })} />}</Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-[15px] font-semibold text-ink">Detention</legend>
          <p className="text-[14px] text-ink-muted">When a truck is kept waiting at loading or unloading beyond the free hours, each extra day or part of a day is charged on the invoice. Leave both empty for no detention.</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Free hours" error={e.detentionFreeHours}>{(id) => <Input id={id} inputMode="numeric" value={f.freeHours} placeholder="24" onChange={(x) => setF({ ...f, freeHours: x.target.value })} />}</Field>
            <Field label="Charge per day (₹)" error={e.detentionPerDay}>{(id) => <Input id={id} inputMode="decimal" value={f.perDay} placeholder="1500" onChange={(x) => setF({ ...f, perDay: x.target.value })} />}</Field>
          </div>
        </fieldset>
        {save.error && !Object.keys(e).length ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}

// ------------------------------------------------------------------ one card
export function RateCardPage() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const [sheet, setSheet] = useState<'edit' | 'lane' | 'import' | null>(null);
  const [lane, setLane] = useState<Lane | null>(null);
  const q = useQuery({ queryKey: ['rate-card', id], queryFn: () => api<RateCard & { lanes: Lane[] }>(`/v1/rate-cards/${id}`) });
  const archive = useSave<object>('PATCH', `/v1/rate-cards/${id}`, KEYS);
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const c = q.data;
  const write = can('rate:write');
  return (
    <div className="flex flex-col gap-6">
      <Link to="/rates" className="inline-flex items-center gap-1.5 text-[15px] text-route hover:underline"><ArrowLeft className="size-4" aria-hidden /> Rate cards</Link>
      <PageHeader
        title={c.name}
        description={`${c.customerName ?? 'All customers'}. ${validity(c)}.${c.detentionPerDay != null ? ` Detention ₹${c.detentionPerDay.toLocaleString('en-IN')} a day after ${c.detentionFreeHours} free hours.` : ''}${c.notes ? ` ${c.notes}` : ''}`}
        actions={
          write ? (
            <>
              <Button variant="secondary" onClick={() => setSheet('edit')}>Change details</Button>
              <Button variant="secondary" busy={archive.isPending} onClick={() => archive.mutate({ status: c.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE', version: c.version })}>
                {c.status === 'ACTIVE' ? 'Archive' : 'Restore'}
              </Button>
              {c.status === 'ACTIVE' ? <Button variant="secondary" onClick={() => setSheet('import')}><Upload className="size-4" aria-hidden /> Import lanes</Button> : null}
              {c.status === 'ACTIVE' ? <Button onClick={() => { setLane(null); setSheet('lane'); }}>Add lane</Button> : null}
            </>
          ) : undefined
        }
      />
      {c.status === 'ARCHIVED' ? <p className="text-[15px] text-muted">This card is archived and no longer prices trips.</p> : null}
      <ErrorNote error={archive.error} />
      {!c.lanes.length ? (
        <Empty title="No lanes yet" action={write ? <Button onClick={() => setSheet('lane')}>Add the first lane</Button> : undefined}>
          A lane is a route with its price, for example Paradip to Raipur at ₹1,850 a tonne.
        </Empty>
      ) : (
        <Table head={['From', 'To', 'Truck', 'Rate', 'Minimum', 'Each extra drop', ...(write ? [''] : [])]}>
          {c.lanes.map((l) => (
            <tr key={l.id}>
              <Td className="font-medium">{l.origin}</Td>
              <Td className="font-medium">{l.destination}</Td>
              <Td>{l.vehicleType ?? <span className="text-muted">Any</span>}</Td>
              <Td className="tabular-nums">₹{formatMoney(l.rate)} {BASIS[l.basis]}{l.basis === 'PER_KM' ? <span className="block text-[13px] text-muted">{l.distanceKm} km</span> : null}</Td>
              <Td className="text-right tabular-nums">{l.minCharge ? formatMoney(l.minCharge) : '–'}</Td>
              <Td className="text-right tabular-nums">{l.extraStopCharge ? formatMoney(l.extraStopCharge) : '–'}</Td>
              {write ? (
                <Td className="text-right">
                  <span className="inline-flex gap-1">
                    <button type="button" className="rounded p-1.5 text-muted hover:bg-rule-soft hover:text-ink" aria-label={`Change ${l.origin} to ${l.destination}`} onClick={() => { setLane(l); setSheet('lane'); }}><Pencil size={16} /></button>
                    <RemoveLane lane={l} />
                  </span>
                </Td>
              ) : null}
            </tr>
          ))}
        </Table>
      )}
      <p className="text-[14px] text-muted">Places match regardless of capitals and punctuation, so “Kolkata” and “KOLKATA.” are the same lane. Use the same place names as on trips.</p>
      {sheet === 'edit' ? <CardSheet card={c} onClose={() => setSheet(null)} /> : null}
      {sheet === 'lane' ? <LaneSheet cardId={c.id} lane={lane} onClose={() => setSheet(null)} /> : null}
      {sheet === 'import' ? <ImportSheet cardId={c.id} lanes={c.lanes} onClose={() => setSheet(null)} /> : null}
    </div>
  );
}

function RemoveLane({ lane }: { lane: Lane }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      className="rounded p-1.5 text-muted hover:bg-rule-soft hover:text-[#a3341f] disabled:opacity-40"
      aria-label={`Remove ${lane.origin} to ${lane.destination}`}
      onClick={async () => {
        if (!confirm(`Remove the rate from ${lane.origin} to ${lane.destination}? Trips already priced keep their freight.`)) return;
        setBusy(true);
        try {
          await api(`/v1/rate-lanes/${lane.id}`, { method: 'DELETE' });
          await qc.invalidateQueries({ queryKey: ['rate-card'] });
          await qc.invalidateQueries({ queryKey: ['rate-cards'] });
        } finally {
          setBusy(false);
        }
      }}
    >
      <Trash2 size={16} />
    </button>
  );
}

function LaneSheet({ cardId, lane, onClose }: { cardId: string; lane: Lane | null; onClose: () => void }) {
  const [f, setF] = useState({
    origin: lane?.origin ?? '',
    destination: lane?.destination ?? '',
    vehicleType: lane?.vehicleType ?? '',
    basis: lane?.basis ?? ('PER_TRIP' as RateBasis),
    rate: String(lane?.rate ?? ''),
    minCharge: String(lane?.minCharge ?? ''),
    distanceKm: String(lane?.distanceKm ?? ''),
    extraStopCharge: String(lane?.extraStopCharge ?? ''),
  });
  const add = useSave<object>('POST', `/v1/rate-cards/${cardId}/lanes`, KEYS, onClose);
  const change = useSave<object>('PUT', `/v1/rate-lanes/${lane?.id}`, KEYS, onClose);
  const save = lane ? change : add;
  const num = (v: string) => (v === '' ? undefined : Number(v));
  const body = {
    origin: f.origin,
    destination: f.destination,
    ...(f.vehicleType.trim() ? { vehicleType: f.vehicleType.trim() } : {}),
    basis: f.basis,
    rate: Number(f.rate),
    ...(num(f.minCharge) !== undefined ? { minCharge: num(f.minCharge) } : {}),
    ...(f.basis === 'PER_KM' && num(f.distanceKm) !== undefined ? { distanceKm: num(f.distanceKm) } : {}),
    ...(num(f.extraStopCharge) !== undefined ? { extraStopCharge: num(f.extraStopCharge) } : {}),
  };
  const errs = Object.fromEntries(Object.entries(save.errors).map(([k, v]) => [k.replace(/^lanes\.0\./, ''), v]));
  return (
    <Sheet
      open
      title={lane ? 'Change lane' : 'Add lane'}
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.isPending} onClick={() => (lane ? change.mutate(body) : add.mutate({ lanes: [body] }))}>Save lane</Button></>}
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="From" error={errs.origin}>{(id) => <Input id={id} value={f.origin} placeholder="Paradip" onChange={(x) => setF({ ...f, origin: x.target.value })} />}</Field>
          <Field label="To" error={errs.destination}>{(id) => <Input id={id} value={f.destination} placeholder="Raipur" onChange={(x) => setF({ ...f, destination: x.target.value })} />}</Field>
        </div>
        <Field label="Truck type" hint="Leave empty for any truck. Must match the vehicle type on the truck, for example 14 Wheeler.">
          {(id, d) => <Input id={id} aria-describedby={d} value={f.vehicleType} onChange={(x) => setF({ ...f, vehicleType: x.target.value })} />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Charged">
            {(id) => (
              <Select id={id} value={f.basis} onChange={(x) => setF({ ...f, basis: x.target.value as RateBasis })}>
                {RATE_BASES.map((b) => <option key={b} value={b}>{b === 'PER_TRIP' ? 'Per trip' : b === 'PER_TONNE' ? 'Per tonne of goods' : 'Per kilometre'}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Rate (₹)" error={errs.rate}>{(id) => <Input id={id} type="number" min={0} step="0.01" value={f.rate} onChange={(x) => setF({ ...f, rate: x.target.value })} />}</Field>
        </div>
        {f.basis === 'PER_KM' ? (
          <Field label="Agreed distance (km)" error={errs.distanceKm}>{(id) => <Input id={id} type="number" min={0} step="0.1" value={f.distanceKm} onChange={(x) => setF({ ...f, distanceKm: x.target.value })} />}</Field>
        ) : null}
        {f.basis === 'PER_TONNE' ? <p className="text-[14px] text-muted">Trips on this lane are priced once their goods are recorded with a weight.</p> : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Minimum charge (₹)" error={errs.minCharge}>{(id) => <Input id={id} type="number" min={0} step="0.01" value={f.minCharge} onChange={(x) => setF({ ...f, minCharge: x.target.value })} />}</Field>
          <Field label="Each extra delivery (₹)" error={errs.extraStopCharge}>{(id) => <Input id={id} type="number" min={0} step="0.01" value={f.extraStopCharge} onChange={(x) => setF({ ...f, extraStopCharge: x.target.value })} />}</Field>
        </div>
        {save.error && !Object.keys(errs).length ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}

// ------------------------------------------------------------------ import from a spreadsheet
const TEMPLATE = `${LANE_IMPORT_COLUMNS.join(',')}
Paradip,Raipur,,per tonne,1850,40000,,
Jharsuguda,Visakhapatnam,14 Wheeler,per trip,46000,,,1500
Angul,Haldia,,per km,62,,410,
`;

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'rate-lanes.csv';
  a.click();
  URL.revokeObjectURL(url);
}

const laneText = (l: { origin: string; destination: string; vehicleType?: string | null; basis: RateBasis; rate: number }) =>
  `${l.origin} to ${l.destination}, ${l.vehicleType ?? 'any truck'}: ₹${formatMoney(l.rate)} ${BASIS[l.basis]}`;

function ImportSheet({ cardId, lanes, onClose }: { cardId: string; lanes: Lane[]; onClose: () => void }) {
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [done, setDone] = useState<{ added: number; updated: number } | null>(null);
  const save = useSave<object, { added: number; updated: number }>('POST', `/v1/rate-cards/${cardId}/lanes/import`, KEYS, (r) => setDone(r));
  const parsed = text.trim() ? parseLaneImport(text) : null;
  const rows: LaneImportRow[] = parsed?.rows ?? [];
  const bad = rows.filter((r) => r.error);
  const good = rows.filter((r) => r.lane);
  const onCard = new Map(lanes.map((l) => [laneKey(l), l]));
  const updates = good.filter((r) => onCard.has(laneKey(r.lane!)));
  const ready = parsed && !parsed.error && good.length > 0 && !bad.length;

  if (done) {
    return (
      <Sheet open title="Lanes imported" onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
        <p className="text-[15px]">
          {done.added ? `${done.added} new ${done.added === 1 ? 'lane' : 'lanes'} added` : 'No new lanes'}
          {done.updated ? `, ${done.updated} ${done.updated === 1 ? 'price' : 'prices'} changed` : ''}. New trips are priced from them; trips already priced keep their freight.
        </p>
      </Sheet>
    );
  }
  return (
    <Sheet
      open
      title="Import lanes"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={save.isPending} disabled={!ready} onClick={() => save.mutate({ lanes: good.map((r) => r.lane) })}>
            {ready ? `Import ${good.length} ${good.length === 1 ? 'lane' : 'lanes'}` : 'Import lanes'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-[15px]">
        <p>
          Save your rate sheet as CSV from Excel, or copy the cells and paste them below. The first row names the columns:
          {' '}{LANE_IMPORT_COLUMNS.join(', ')}. Only From, To and Rate are needed; Charged is per trip unless it says per tonne or per km.
        </p>
        <button type="button" onClick={downloadTemplate} className="inline-flex items-center gap-1.5 self-start font-medium text-route hover:underline">
          <Download className="size-4" aria-hidden /> Download a sample sheet
        </button>
        <Field label="Rate sheet file (CSV)">
          {(id) => (
            <input
              id={id}
              type="file"
              accept=".csv,.txt,text/csv"
              className="text-[15px] file:mr-3 file:rounded-md file:border file:border-rule file:bg-surface file:px-3 file:py-1.5 file:text-[15px]"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setFileName(f.name);
                setText(await f.text());
              }}
            />
          )}
        </Field>
        <Field label={fileName ? `Contents of ${fileName}` : 'Or paste the cells here'}>
          {(id) => (
            <textarea
              id={id}
              rows={6}
              value={text}
              onChange={(e) => { setText(e.target.value); setFileName(null); }}
              placeholder={TEMPLATE.split('\n').slice(0, 2).join('\n')}
              className="w-full rounded-md border border-rule bg-surface px-3 py-2 font-mono text-[13px] focus:outline-2 focus:outline-route"
            />
          )}
        </Field>
        {parsed?.error ? <p className="text-[#a3341f]" role="alert">{parsed.error}</p> : null}
        {rows.length ? (
          <section aria-label="What will be imported" className="flex flex-col gap-2">
            <p className="font-medium">
              {good.length} {good.length === 1 ? 'lane' : 'lanes'} read
              {updates.length ? `, of which ${updates.length} change a price already on this card` : ''}
              {bad.length ? `. ${bad.length} ${bad.length === 1 ? 'row needs' : 'rows need'} fixing before anything is saved` : ''}.
            </p>
            <ul className="max-h-72 divide-y divide-rule-soft overflow-auto border-y border-rule text-[14px]">
              {rows.map((r) => {
                const before = r.lane ? onCard.get(laneKey(r.lane)) : undefined;
                return (
                  <li key={r.line} className="flex gap-3 py-1.5">
                    <span className="w-14 shrink-0 tabular-nums text-muted">Line {r.line}</span>
                    {r.error ? (
                      <span className="text-[#a3341f]">{r.error}</span>
                    ) : (
                      <span>
                        {laneText(r.lane!)}
                        {before ? <span className="block text-[13px] text-muted">Now {laneText(before)}</span> : <span className="block text-[13px] text-route">New lane</span>}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
        {save.error ? <ErrorNote error={save.error} /> : null}
      </div>
    </Sheet>
  );
}
