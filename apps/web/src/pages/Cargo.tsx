import { useQuery } from '@tanstack/react-query';
import { Camera } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { DISCREPANCY_STATUSES } from '@viking/domain';
import { api } from '../lib/api';
import { formatDateTime, formatNumber, formatRupees, humanize } from '../lib/format';
import { useSave } from '../lib/form';
import { useSession } from '../lib/session';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Sheet, Status, Table, Td } from '../components/ui';

interface Stop {
  id: string;
  seq: number;
  kind: string;
  name: string;
}

interface Item {
  id: string;
  pickupStopId: string | null;
  stopId: string | null;
  description: string;
  hsnCode: string | null;
  uom: string;
  quantity: number;
  weightKg?: number | string | null;
  declaredValue: number | null;
  fragile: boolean;
  hazardous: boolean;
}
interface CargoEvent {
  id: string;
  kind: 'LOADING' | 'UNLOADING';
  recordedAt: string;
  recipientName: string | null;
  remarks: string | null;
  lines: Array<{ tripItemId: string; qtyGood: number; qtyDamaged: number; qtyRejected: number; conditionNote: string | null }>;
  evidenceIds: string[];
}
interface Case {
  id: string;
  kind: string;
  quantity: number;
  valueEstimate: number | null;
  status: string;
  tripItemId: string;
  version: number;
}
interface Pod {
  id: string;
  status: 'PENDING' | 'VERIFIED' | 'DISPUTED';
  verifiedAt: string | null;
  note: string | null;
}
interface Cargo {
  items: Item[];
  events: CargoEvent[];
  evidence: Array<{ id: string; kind: string }>;
  discrepancies: Case[];
  pods: Pod[];
}

const caseTone = (s: string) => (s === 'OPEN' ? 'exception' : s === 'INVESTIGATING' ? 'attention' : 'done');

/** Shrinks a photo on the device before upload (spec: compress, keep it legible as evidence). */
async function compress(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? file), 'image/jpeg', 0.82));
}

async function sha256(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function position(): Promise<{ lat?: number; lng?: number }> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({});
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve({}),
      { timeout: 8000, maximumAge: 60_000 },
    );
  });
}

/** Uploads photos straight to S3 through signed links; returns their evidence ids. */
function PhotoPicker({ tripId, value, onChange }: { tripId: string; value: string[]; onChange: (ids: string[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      const where = await position();
      const ids: string[] = [];
      for (const f of [...files].slice(0, 10)) {
        const blob = await compress(f);
        const { evidenceId, uploadUrl } = await api<{ evidenceId: string; uploadUrl: string }>(`/v1/trips/${tripId}/evidence`, {
          method: 'POST',
          body: { kind: 'PHOTO', contentType: 'image/jpeg', sizeBytes: blob.size, sha256: await sha256(blob), capturedAt: new Date().toISOString(), ...where },
        });
        const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: blob });
        if (!put.ok) throw new Error('A photo could not be uploaded. Check the connection and try again.');
        ids.push(evidenceId);
      }
      onChange([...value, ...ids]);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-md border border-rule bg-surface px-3 py-2 text-[15px] hover:bg-paper">
        <Camera size={17} aria-hidden />
        {busy ? 'Uploading…' : 'Add photos'}
        <input type="file" accept="image/*" capture="environment" multiple className="sr-only" disabled={busy} onChange={(e) => add(e.target.files)} />
      </label>
      {value.length ? <p className="text-[14px] text-route">{value.length} photo{value.length === 1 ? '' : 's'} attached</p> : null}
      <ErrorNote error={error} />
    </div>
  );
}

export function TripCargo({ tripId, status, stops }: { tripId: string; status: string; stops: Stop[] }) {
  const { can, me } = useSession();
  const cargo = useQuery({ queryKey: ['cargo', tripId], queryFn: () => api<Cargo>(`/v1/trips/${tripId}/cargo`) });
  const [sheet, setSheet] = useState<'items' | 'load' | 'unload' | null>(null);
  const pod = useSave<{ id: string; decision: string }>('POST', (b) => `/v1/pods/${b.id}/decision`, [['cargo', tripId], ['trip', tripId], ['trips']]);
  if (cargo.isLoading) return <Loading />;
  if (cargo.error || !cargo.data) return <ErrorNote error={cargo.error} />;
  const c = cargo.data;
  const vendor = Boolean(me.fleetOwnerId);
  const canRecord = can('cargo:write') && !vendor;
  const loadedQty = (itemId: string) =>
    c.events.filter((e) => e.kind === 'LOADING').flatMap((e) => e.lines).filter((l) => l.tripItemId === itemId).reduce((s, l) => s + l.qtyGood + l.qtyDamaged, 0);
  const deliveredQty = (itemId: string) =>
    c.events.filter((e) => e.kind === 'UNLOADING').flatMap((e) => e.lines).filter((l) => l.tripItemId === itemId).reduce((s, l) => s + l.qtyGood + l.qtyDamaged + l.qtyRejected, 0);

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[20px] font-semibold">Goods and delivery</h2>
        <div className="flex gap-2">
          {can('trip:write') && !vendor && ['BOOKED', 'ASSIGNED', 'TRUCK_ARRIVED'].includes(status) ? (
            <Button variant="secondary" onClick={() => setSheet('items')}>
              Add goods
            </Button>
          ) : null}
          {canRecord && c.items.length && ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING'].includes(status) ? (
            <Button variant={['IN_TRANSIT', 'ARRIVED', 'UNLOADING'].includes(status) ? 'secondary' : 'primary'} onClick={() => setSheet('load')}>
              Record loading
            </Button>
          ) : null}
          {canRecord && ['IN_TRANSIT', 'ARRIVED', 'UNLOADING', 'UNLOADED'].includes(status) && c.events.some((e) => e.kind === 'LOADING') ? (
            <Button onClick={() => setSheet('unload')}>Record delivery</Button>
          ) : null}
        </div>
      </div>
      {!c.items.length ? (
        <Empty title="No goods recorded">Add what this truck carries, so loading and delivery can be checked against it.</Empty>
      ) : (
        <Table head={['Goods', 'From', 'To', 'Booked', 'Loaded', 'Declared value']}>
          {c.items.map((i) => (
            <tr key={i.id}>
              <Td>
                {i.description}
                {i.fragile || i.hazardous ? <span className="ml-2 text-[13px] text-[#8a5a00]">{[i.fragile && 'fragile', i.hazardous && 'hazardous'].filter(Boolean).join(', ')}</span> : null}
              </Td>
              <Td className="text-[14px]">{stops.find((s) => s.id === i.pickupStopId)?.name ?? <span className="text-muted">Any pickup</span>}</Td>
              <Td className="text-[14px]">{stops.find((s) => s.id === i.stopId)?.name ?? <span className="text-muted">Any drop</span>}</Td>
              <Td className="tabular-nums">
                {formatNumber(i.quantity)} {i.uom.toLowerCase()}
                {i.weightKg != null && Number(i.weightKg) > 0 ? <span className="block text-[13px] text-muted">{formatNumber(Number(i.weightKg) / 1000)} t</span> : null}
              </Td>
              <Td className="tabular-nums">{c.events.some((e) => e.kind === 'LOADING') ? `${formatNumber(loadedQty(i.id))} ${i.uom.toLowerCase()}` : 'Not yet'}</Td>
              <Td className="tabular-nums">{formatRupees(i.declaredValue)}</Td>
            </tr>
          ))}
        </Table>
      )}

      {c.events.length ? (
        <ol className="flex flex-col divide-y divide-rule-soft border-y border-rule">
          {c.events.map((e) => (
            <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-[15px]">
              <span>
                {e.kind === 'LOADING' ? 'Loaded, confirmed by the driver' : `Delivered to ${e.recipientName}`}
                {(e as CargoEvent & { stopId?: string | null }).stopId ? <span className="text-muted"> at {stops.find((s) => s.id === (e as CargoEvent & { stopId?: string | null }).stopId)?.name}</span> : null}
                {e.evidenceIds.length ? <span className="text-muted">, {e.evidenceIds.length} photo{e.evidenceIds.length === 1 ? '' : 's'}</span> : null}
              </span>
              <span className="text-[14px] tabular-nums text-muted">{formatDateTime(e.recordedAt)}</span>
            </li>
          ))}
        </ol>
      ) : null}

      {c.discrepancies.length ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-[16px] font-semibold">Discrepancies</h3>
          <Table head={['Goods', 'Issue', 'Quantity', 'Estimated value', 'Case']}>
            {c.discrepancies.map((d) => {
              const item = c.items.find((i) => i.id === d.tripItemId);
              return (
                <tr key={d.id}>
                  <Td>{item?.description}</Td>
                  <Td>{humanize(d.kind)}</Td>
                  <Td className="tabular-nums">
                    {formatNumber(d.quantity)} {item?.uom.toLowerCase()}
                  </Td>
                  <Td className="tabular-nums">{formatRupees(d.valueEstimate)}</Td>
                  <Td>
                    {can('pod:verify') ? (
                      <Link to={`/discrepancies?case=${d.id}`}>
                        <Status value={d.status} tone={caseTone(d.status)} />
                      </Link>
                    ) : (
                      <Status value={d.status} tone={caseTone(d.status)} />
                    )}
                  </Td>
                </tr>
              );
            })}
          </Table>
        </div>
      ) : null}

      {c.pods.map((p) => (
        <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 border border-rule bg-surface px-4 py-3">
          <span className="text-[15px]">
            Proof of delivery:{' '}
            <Status value={p.status === 'VERIFIED' ? 'Verified' : p.status === 'DISPUTED' ? 'Disputed' : 'Waiting for verification'} tone={p.status === 'VERIFIED' ? 'done' : p.status === 'DISPUTED' ? 'exception' : 'attention'} />
            {p.verifiedAt ? <span className="ml-2 text-[14px] text-muted">{formatDateTime(p.verifiedAt)}</span> : null}
          </span>
          {can('pod:verify') && !vendor && p.status !== 'VERIFIED' ? (
            <div className="flex gap-2">
              <Button variant="danger" busy={pod.isPending && pod.variables?.decision === 'DISPUTED'} onClick={() => pod.mutate({ id: p.id, decision: 'DISPUTED' })} disabled={p.status === 'DISPUTED'}>
                Dispute
              </Button>
              <Button busy={pod.isPending && pod.variables?.decision === 'VERIFIED'} onClick={() => pod.mutate({ id: p.id, decision: 'VERIFIED' })}>
                Verify delivery
              </Button>
            </div>
          ) : null}
        </div>
      ))}
      <ErrorNote error={pod.error} />

      {sheet === 'items' ? <AddGoods tripId={tripId} stops={stops} onClose={() => setSheet(null)} /> : null}
      {sheet === 'load' || sheet === 'unload' ? (
        <RecordCargo tripId={tripId} kind={sheet} items={c.items} stops={stops} loadedQty={loadedQty} deliveredQty={deliveredQty} onClose={() => setSheet(null)} />
      ) : null}
    </section>
  );
}

function AddGoods({ tripId, stops, onClose }: { tripId: string; stops: Stop[]; onClose: () => void }) {
  const pickups = stops.filter((s) => s.kind !== 'DELIVERY');
  const drops = stops.filter((s) => s.kind !== 'PICKUP');
  const blank = () => ({
    description: '',
    hsnCode: '',
    uom: 'NOS',
    quantity: '',
    weightTonnes: '',
    declaredValue: '',
    fragile: false,
    pickupStopId: pickups.length === 1 ? pickups[0]!.id : '',
    stopId: drops.length === 1 ? drops[0]!.id : '',
  });
  const [rows, setRows] = useState([blank()]);
  const save = useSave<object>('POST', `/v1/trips/${tripId}/items`, [['cargo', tripId]], onClose);
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const submit = () =>
    save.mutate({
      items: rows.map((r) => ({
        description: r.description,
        uom: r.uom || 'NOS',
        quantity: Number(r.quantity),
        fragile: r.fragile,
        ...(r.hsnCode ? { hsnCode: r.hsnCode } : {}),
        ...(r.weightTonnes ? { weightKg: Math.round(Number(r.weightTonnes) * 1000) } : {}),
        ...(r.declaredValue ? { declaredValue: Number(r.declaredValue) } : {}),
        ...(r.pickupStopId ? { pickupStopId: r.pickupStopId } : {}),
        ...(r.stopId ? { stopId: r.stopId } : {}),
      })),
    });
  return (
    <Sheet open title="Add goods" onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={save.isPending} onClick={submit}>Save goods</Button></>}>
      <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {rows.map((r, i) => (
          <fieldset key={i} className="flex flex-col gap-3 border-l-[3px] border-rule pl-3">
            <Field label="Description" error={save.errors[`items.${i}.description`]}>{(id) => <Input id={id} value={r.description} onChange={(e) => set(i, { description: e.target.value })} required />}</Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Quantity" error={save.errors[`items.${i}.quantity`]}>{(id) => <Input id={id} type="number" min={0} step="any" value={r.quantity} onChange={(e) => set(i, { quantity: e.target.value })} required />}</Field>
              <Field label="Unit">{(id) => <Input id={id} value={r.uom} onChange={(e) => set(i, { uom: e.target.value.toUpperCase() })} />}</Field>
              <Field label="HSN" error={save.errors[`items.${i}.hsnCode`]}>{(id) => <Input id={id} inputMode="numeric" value={r.hsnCode} onChange={(e) => set(i, { hsnCode: e.target.value })} />}</Field>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Picked up at">
                {(id) => (
                  <Select id={id} value={r.pickupStopId} onChange={(e) => set(i, { pickupStopId: e.target.value })}>
                    <option value="">Any pickup</option>
                    {pickups.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Delivered at" hint="Leave as any drop if it is split across drops.">
                {(id, d) => (
                  <Select id={id} aria-describedby={d} value={r.stopId} onChange={(e) => set(i, { stopId: e.target.value })}>
                    <option value="">Any drop</option>
                    {drops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                )}
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Total weight (tonnes)" hint="Needed when the rate is per tonne." error={save.errors[`items.${i}.weightKg`]}>
                {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} step="any" value={r.weightTonnes} onChange={(e) => set(i, { weightTonnes: e.target.value })} />}
              </Field>
              <Field label="Declared value (₹)">{(id) => <Input id={id} type="number" min={0} value={r.declaredValue} onChange={(e) => set(i, { declaredValue: e.target.value })} />}</Field>
            </div>
            <label className="flex items-center gap-2 text-[15px]">
              <input type="checkbox" className="accent-[#1e5b3f]" checked={r.fragile} onChange={(e) => set(i, { fragile: e.target.checked })} /> Fragile
            </label>
          </fieldset>
        ))}
        <Button type="button" variant="ghost" className="self-start" onClick={() => setRows((r) => [...r, blank()])}>
          Add another line
        </Button>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

function RecordCargo({
  tripId,
  kind,
  items,
  stops,
  loadedQty,
  deliveredQty,
  onClose,
}: {
  tripId: string;
  kind: 'load' | 'unload';
  items: Item[];
  stops: Stop[];
  loadedQty: (id: string) => number;
  deliveredQty: (id: string) => number;
  onClose: () => void;
}) {
  const loading = kind === 'load';
  const [key] = useState(() => crypto.randomUUID());
  const candidates = stops.filter((s) => (loading ? s.kind !== 'DELIVERY' : s.kind !== 'PICKUP'));
  const [stopId, setStopId] = useState(candidates.length === 1 ? candidates[0]!.id : '');
  // Goods that belong at this stop (or have no fixed stop) and still have something to load / deliver.
  const here = items.filter((i) => {
    const fixed = loading ? i.pickupStopId : i.stopId;
    if (stopId && fixed && fixed !== stopId) return false;
    return loading ? loadedQty(i.id) < i.quantity : loadedQty(i.id) > 0 && deliveredQty(i.id) < loadedQty(i.id);
  });
  const remaining = (i: Item) => (loading ? i.quantity - loadedQty(i.id) : loadedQty(i.id) - deliveredQty(i.id));
  const [lines, setLines] = useState(() =>
    Object.fromEntries(items.map((i) => [i.id, { good: String(Math.max(0, loading ? i.quantity - loadedQty(i.id) : loadedQty(i.id) - deliveredQty(i.id))), damaged: '0', rejected: '0', note: '' }])),
  );
  const [included, setIncluded] = useState<Record<string, boolean>>(() => Object.fromEntries(items.map((i) => [i.id, true])));
  const [photos, setPhotos] = useState<string[]>([]);
  const [recipient, setRecipient] = useState('');
  const [ack, setAck] = useState(false);
  const save = useSave<object>('POST', `/v1/trips/${tripId}/${loading ? 'loading' : 'unloading'}`, [['cargo', tripId], ['discrepancies']], onClose);
  const submit = async () => {
    const where = await position();
    save.mutate({
      idempotencyKey: key,
      evidenceIds: photos,
      ...(stopId ? { stopId } : {}),
      ...where,
      ...(loading ? { driverAcknowledged: ack || undefined } : { recipientName: recipient }),
      lines: here.filter((i) => included[i.id]).map((i) => ({
        tripItemId: i.id,
        qtyGood: Number(lines[i.id]!.good || 0),
        qtyDamaged: Number(lines[i.id]!.damaged || 0),
        ...(loading ? {} : { qtyRejected: Number(lines[i.id]!.rejected || 0) }),
        ...(lines[i.id]!.note ? { conditionNote: lines[i.id]!.note } : {}),
      })),
    });
  };
  const set = (id: string, patch: Partial<(typeof lines)[string]>) => setLines((l) => ({ ...l, [id]: { ...l[id]!, ...patch } }));
  return (
    <Sheet
      open
      title={loading ? 'Record loading' : 'Record delivery'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={save.isPending} onClick={submit} disabled={(candidates.length > 1 && !stopId) || !here.some((i) => included[i.id]) || (loading ? !ack : !recipient.trim())}>
            {loading ? 'Save loading' : 'Save delivery'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <p className="text-[15px] text-muted">
          {loading
            ? 'Enter what actually went on the truck. Take photos of the load.'
            : 'Enter what the receiver accepted in good condition, what was damaged and what they refused. Anything missing is worked out automatically and opens a case.'}
        </p>
        {candidates.length > 1 ? (
          <Field label={loading ? 'Pickup stop' : 'Delivery stop'}>
            {(id) => (
              <Select id={id} value={stopId} onChange={(e) => setStopId(e.target.value)}>
                <option value="">Choose the stop</option>
                {candidates.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            )}
          </Field>
        ) : null}
        {!here.length ? <p className="text-[15px] text-muted">Nothing left to {loading ? 'load' : 'deliver'} at this stop.</p> : null}
        {here.map((i) => (
          <fieldset key={i.id} className="flex flex-col gap-2 border-l-[3px] border-rule pl-3">
            <legend className="flex items-center gap-2 text-[15px] font-medium">
              <input type="checkbox" className="accent-[#1e5b3f]" checked={included[i.id]} onChange={(e) => setIncluded((x) => ({ ...x, [i.id]: e.target.checked }))} aria-label={`Include ${i.description}`} />
              {i.description} <span className="font-normal text-muted">({formatNumber(remaining(i))} {i.uom.toLowerCase()} {loading ? 'still to load' : 'on the truck'})</span>
            </legend>
            <div className={loading ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-3 gap-2'}>
              <Field label="Good">{(id) => <Input id={id} type="number" min={0} step="any" value={lines[i.id]!.good} onChange={(e) => set(i.id, { good: e.target.value })} />}</Field>
              <Field label="Damaged">{(id) => <Input id={id} type="number" min={0} step="any" value={lines[i.id]!.damaged} onChange={(e) => set(i.id, { damaged: e.target.value })} />}</Field>
              {!loading ? <Field label="Refused">{(id) => <Input id={id} type="number" min={0} step="any" value={lines[i.id]!.rejected} onChange={(e) => set(i.id, { rejected: e.target.value })} />}</Field> : null}
            </div>
            <Input aria-label={`Condition of ${i.description}`} placeholder="Condition notes (optional)" value={lines[i.id]!.note} onChange={(e) => set(i.id, { note: e.target.value })} />
          </fieldset>
        ))}
        <PhotoPicker tripId={tripId} value={photos} onChange={setPhotos} />
        {loading ? (
          <label className="flex items-start gap-3 rounded-md border border-rule px-3 py-2.5 text-[15px] has-[:checked]:border-route has-[:checked]:bg-route-tint">
            <input type="checkbox" className="mt-1 accent-[#1e5b3f]" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            The driver has checked and accepts these goods on the truck.
          </label>
        ) : (
          <Field label="Received by" hint="Name of the person who signed for the goods.">
            {(id, d) => <Input id={id} aria-describedby={d} value={recipient} onChange={(e) => setRecipient(e.target.value)} required />}
          </Field>
        )}
        <ErrorNote error={save.error} />
      </div>
    </Sheet>
  );
}

// ------------------------------------------------------------------ discrepancy cases
interface CaseRow {
  id: string;
  kind: string;
  quantity: number;
  valueEstimate: number | null;
  status: string;
  createdAt: string;
  version: number;
  tripId: string;
  tripNo: string;
  item: string;
  uom: string;
}

export function Discrepancies() {
  const [status, setStatus] = useState('OPEN');
  const initial = new URLSearchParams(location.search).get('case');
  const [open, setOpen] = useState<string | null>(initial);
  const cases = useQuery({ queryKey: ['discrepancies', status], queryFn: () => api<{ items: CaseRow[] }>(`/v1/discrepancies${status ? `?status=${status}` : ''}`) });
  const all = useQuery({ queryKey: ['discrepancies', ''], queryFn: () => api<{ items: CaseRow[] }>('/v1/discrepancies'), enabled: Boolean(open) });
  const selected = [...(cases.data?.items ?? []), ...(all.data?.items ?? [])].find((c) => c.id === open);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Goods discrepancies" description="Shortages, excess, damage and refusals found at delivery. Investigate each one and record how it was settled." />
      <div className="flex items-center gap-3">
        <label htmlFor="case-status" className="text-[14px] text-muted">Show</label>
        <Select id="case-status" className="w-52" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All cases</option>
          {DISCREPANCY_STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
        </Select>
      </div>
      {cases.isLoading ? <Loading /> : cases.error ? <ErrorNote error={cases.error} /> : !cases.data?.items.length ? (
        <Empty title={status === 'OPEN' ? 'No open cases' : 'No cases'}>Cases open automatically when a delivery does not match what was loaded.</Empty>
      ) : (
        <Table head={['Trip', 'Goods', 'Issue', 'Quantity', 'Estimated value', 'Status']}>
          {cases.data.items.map((c) => (
            <tr key={c.id} className="cursor-pointer hover:bg-paper/70" onClick={() => setOpen(c.id)}>
              <Td><Link to={`/trips/${c.tripId}`} onClick={(e) => e.stopPropagation()} className="tabular-nums text-route hover:underline">{c.tripNo}</Link></Td>
              <Td>{c.item}</Td>
              <Td>{humanize(c.kind)}</Td>
              <Td className="tabular-nums">{formatNumber(c.quantity)} {c.uom.toLowerCase()}</Td>
              <Td className="tabular-nums">{formatRupees(c.valueEstimate)}</Td>
              <Td><Status value={c.status} tone={caseTone(c.status)} /></Td>
            </tr>
          ))}
        </Table>
      )}
      {open && selected ? <CaseSheet row={selected} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function CaseSheet({ row, onClose }: { row: CaseRow; onClose: () => void }) {
  const detail = useQuery({ queryKey: ['discrepancy', row.id], queryFn: () => api<CaseRow & { resolution: string | null; notes: Array<{ id: number; note: string; statusTo: string | null; createdAt: string }> }>(`/v1/discrepancies/${row.id}`) });
  const [note, setNote] = useState('');
  const [next, setNext] = useState('');
  const [resolution, setResolution] = useState('');
  const save = useSave<object>('PATCH', `/v1/discrepancies/${row.id}`, [['discrepancies'], ['discrepancy', row.id], ['cargo', row.tripId]], () => { setNote(''); setNext(''); setResolution(''); });
  const closed = detail.data && ['RESOLVED', 'WRITTEN_OFF'].includes(detail.data.status);
  const closing = next === 'RESOLVED' || next === 'WRITTEN_OFF';
  return (
    <Sheet
      open
      title={`${humanize(row.kind)}: ${row.item}`}
      onClose={onClose}
      footer={closed ? <Button onClick={onClose}>Close</Button> : (
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={save.isPending} disabled={note.trim().length < 2} onClick={() => save.mutate({ note, version: detail.data!.version, ...(next ? { status: next } : {}), ...(closing ? { resolution } : {}) })}>
            Add to case
          </Button>
        </>
      )}
    >
      {detail.isLoading || !detail.data ? <Loading /> : (
        <div className="flex flex-col gap-5">
          <p className="text-[15px]">
            {formatNumber(row.quantity)} {row.uom.toLowerCase()} on trip {row.tripNo}
            {row.valueEstimate ? `, about ${formatRupees(row.valueEstimate)}` : ''}. <Status value={detail.data.status} tone={caseTone(detail.data.status)} />
          </p>
          {detail.data.resolution ? <p className="border-l-[3px] border-route bg-route-tint px-3 py-2 text-[15px]">Resolution: {detail.data.resolution}</p> : null}
          <ol className="flex flex-col divide-y divide-rule-soft border-y border-rule">
            {detail.data.notes.map((n) => (
              <li key={n.id} className="py-2.5 text-[15px]">
                {n.note}
                <span className="block text-[13px] text-muted">{formatDateTime(n.createdAt)}{n.statusTo ? `, moved to ${humanize(n.statusTo).toLowerCase()}` : ''}</span>
              </li>
            ))}
            {!detail.data.notes.length ? <li className="py-2.5 text-[15px] text-muted">No notes yet.</li> : null}
          </ol>
          {!closed ? (
            <>
              <Field label="Note">{(id) => <textarea id={id} rows={3} className="w-full rounded-md border border-rule px-3 py-2 text-[15px]" value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
              <Field label="Move to">
                {(id) => (
                  <Select id={id} value={next} onChange={(e) => setNext(e.target.value)}>
                    <option value="">Keep as {humanize(detail.data!.status).toLowerCase()}</option>
                    {DISCREPANCY_STATUSES.filter((s) => s !== detail.data!.status && s !== 'OPEN').map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
                  </Select>
                )}
              </Field>
              {closing ? <Field label="How it was settled" error={save.errors['resolution']}>{(id) => <Input id={id} value={resolution} onChange={(e) => setResolution(e.target.value)} required />}</Field> : null}
              <ErrorNote error={save.error} />
            </>
          ) : null}
        </div>
      )}
    </Sheet>
  );
}
