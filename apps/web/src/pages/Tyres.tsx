import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { TYRE_POSITIONS, TYRE_REMOVAL_REASONS, tyrePositionLabel, type TyreEventKind, type TyreRemovalReason, type TyreStatus, type TyreWear } from '@viking/domain';
import { api } from '../lib/api';
import { clean, useFormState, useSave } from '../lib/form';
import { formatDate, formatNumber, formatRupees } from '../lib/format';
import { useSession } from '../lib/session';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Plate, Select, Sheet, Status, Table, Td } from '../components/ui';

interface Tyre {
  id: string;
  serialNo: string;
  brand: string;
  model: string | null;
  size: string;
  retreadCount: number;
  purchasedOn: string;
  supplier: string | null;
  purchaseCost: number;
  totalCost: number;
  expectedLifeKm: number;
  status: TyreStatus;
  vehicleId: string | null;
  registrationNo: string | null;
  position: string | null;
  positionLabel: string | null;
  fittedOn: string | null;
  fittedKm: number | null;
  treadMm: number | null;
  treadCheckedOn: string | null;
  scrappedOn: string | null;
  scrapReason: string | null;
  lifeKm: number;
  totalKm: number;
  kmLeft: number;
  wear: TyreWear;
  costPerKm: number | null;
}
interface TyreEvent {
  id: string;
  kind: TyreEventKind;
  on: string;
  registrationNo: string | null;
  positionLabel: string | null;
  odometerKm: number | null;
  kmRun: number | null;
  treadMm: number | null;
  pressurePsi: number | null;
  cost: number | null;
  reason: string | null;
  note: string | null;
}
interface TyreList {
  summary: { fitted: number; inStock: number; atRetread: number; needAttention: number; scrapped: number };
  brands: Array<{ brand: string; tyres: number; totalKm: number; totalCost: number; costPerKm: number | null }>;
  items: Tyre[];
}
interface VehicleOption {
  id: string;
  registrationNo: string;
  odometerKm: number;
  status: string;
}

const WEAR_LABEL: Record<TyreWear, string> = { LOW_TREAD: 'Low tread', WORN_OUT: 'Past its expected life', WEARING_OUT: 'Wearing out', OK: 'Good' };
const WEAR_TONE = { LOW_TREAD: 'exception', WORN_OUT: 'exception', WEARING_OUT: 'attention', OK: 'done' } as const;
const REASON_LABEL: Record<TyreRemovalReason, string> = { ROTATION: 'Rotation or moving to another truck', PUNCTURE: 'Puncture', WORN: 'Worn out', DAMAGE: 'Damaged', OTHER: 'Other' };
const EVENT_LABEL: Record<TyreEventKind, string> = {
  PURCHASED: 'Bought',
  FITTED: 'Fitted',
  REMOVED: 'Taken off',
  INSPECTED: 'Tread checked',
  SENT_FOR_RETREAD: 'Sent for retreading',
  RETREADED: 'Back from retreading',
  SCRAPPED: 'Scrapped',
};
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const tyres = (n: number) => `${formatNumber(n)} ${n === 1 ? 'tyre' : 'tyres'}`;
const perKm = (n: number | null) => (n == null ? 'Not run yet' : `₹${n.toFixed(2)} a km`);
const leftText = (t: Tyre) => (t.kmLeft > 0 ? `${formatNumber(t.kmLeft)} km left` : `${formatNumber(-t.kmLeft)} km past`);
const refresh = (t?: { id: string; vehicleId?: string | null }, vehicleId?: string) => [
  ['tyres'],
  ['vehicles'],
  ...(t ? [['tyre', t.id]] : []),
  ...[t?.vehicleId, vehicleId].filter(Boolean).map((v) => ['vehicle', v as string]),
];

type View = 'FITTED' | 'IN_STOCK' | 'AT_RETREAD' | 'SCRAPPED' | 'BRANDS';
type Action = 'fit' | 'remove' | 'inspect' | 'send' | 'retread' | 'scrap';

export function Tyres() {
  const { can } = useSession();
  const editable = can('maintenance:write');
  const [view, setView] = useState<View>('FITTED');
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['tyres'], queryFn: () => api<TyreList>('/v1/tyres') });
  const s = list.data?.summary;
  const rows = (list.data?.items ?? []).filter((t) => t.status === view);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Tyres"
        description="Every tyre by its serial number: which truck and wheel it is on, how far it has run, what it has cost, and when it is wearing out."
        actions={editable ? <Button onClick={() => setAdding(true)}>Add a tyre</Button> : undefined}
      />
      {s ? (
        <dl className="grid grid-cols-2 gap-y-4 border-y border-rule py-5 sm:grid-cols-4">
          {[
            ['Need attention', tyres(s.needAttention), s.needAttention ? 'text-signal' : ''],
            ['On trucks', tyres(s.fitted), ''],
            ['In stock', tyres(s.inStock), ''],
            ['Away for retreading', tyres(s.atRetread), ''],
          ].map(([k, v, cls]) => (
            <div key={k} className="pr-4">
              <dt className="text-[13px] text-muted">{k}</dt>
              <dd className={`text-[22px] font-semibold tabular-nums ${cls}`}>{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div role="tablist" aria-label="What to show" className="flex w-fit flex-wrap border border-rule">
        {([
          ['FITTED', 'On trucks'],
          ['IN_STOCK', 'In stock'],
          ['AT_RETREAD', 'Away for retreading'],
          ['SCRAPPED', 'Scrapped'],
          ['BRANDS', 'Cost by brand'],
        ] as const).map(([v, label]) => (
          <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'bg-ink px-3 py-1.5 text-[14px] font-medium text-white' : 'px-3 py-1.5 text-[14px]'} onClick={() => setView(v)}>
            {label}
          </button>
        ))}
      </div>
      {list.isLoading ? (
        <Loading />
      ) : list.error ? (
        <ErrorNote error={list.error} />
      ) : view === 'BRANDS' ? (
        <Brands brands={list.data!.brands} />
      ) : !rows.length ? (
        <EmptyView view={view} any={!!list.data!.items.length} />
      ) : (
        <TyreTable rows={rows} showTruck={view === 'FITTED'} onOpen={setOpenId} />
      )}
      {adding ? <AddTyre onClose={() => setAdding(false)} /> : null}
      {openId ? <TyreSheet id={openId} editable={editable} onClose={() => setOpenId(null)} /> : null}
    </div>
  );
}

function EmptyView({ view, any }: { view: View; any: boolean }) {
  if (!any) return <Empty title="No tyres recorded yet">Add each tyre with the serial number moulded on its side wall. Then fit it to a truck to start counting its kilometres.</Empty>;
  if (view === 'FITTED') return <Empty title="No tyre is fitted yet">Open a tyre in stock and choose “Fit to a truck”.</Empty>;
  if (view === 'IN_STOCK') return <Empty title="No tyres in stock">New tyres, and tyres taken off a truck, wait here.</Empty>;
  if (view === 'AT_RETREAD') return <Empty title="No tyre is away for retreading">Tyres you send to the retreader show here until they are back.</Empty>;
  return <Empty title="No scrapped tyres">Scrapped tyres are kept here with their full history and cost.</Empty>;
}

function TyreTable({ rows, showTruck, onOpen }: { rows: Tyre[]; showTruck: boolean; onOpen: (id: string) => void }) {
  return (
    <Table head={['Serial number', 'Tyre', ...(showTruck ? ['Truck and wheel'] : []), 'Run', 'Condition', 'Cost', '']}>
      {rows.map((t) => (
        <tr key={t.id}>
          <Td className="font-medium tabular-nums">{t.serialNo}</Td>
          <Td>
            <div className="flex flex-col">
              <span>
                {t.brand} {t.model ?? ''}
              </span>
              <span className="text-[13px] text-muted">
                {t.size}
                {t.retreadCount ? `, retreaded ${t.retreadCount === 1 ? 'once' : `${t.retreadCount} times`}` : ''}
              </span>
            </div>
          </Td>
          {showTruck ? (
            <Td>
              {t.vehicleId && t.registrationNo ? (
                <div className="flex flex-col gap-1">
                  <Link to={`/vehicles/${t.vehicleId}`} aria-label={`Truck ${t.registrationNo}`}>
                    <Plate reg={t.registrationNo} size="sm" />
                  </Link>
                  <span className="text-[13px] text-muted">{t.positionLabel}</span>
                </div>
              ) : null}
            </Td>
          ) : null}
          <Td className="tabular-nums">
            <div className="flex flex-col">
              <span>{formatNumber(t.lifeKm)} km</span>
              {t.status !== 'SCRAPPED' ? <span className="text-[13px] text-muted">{leftText(t)}</span> : null}
            </div>
          </Td>
          <Td>
            {t.status === 'SCRAPPED' ? (
              <span className="text-[14px] text-muted">
                {formatDate(t.scrappedOn)}: {t.scrapReason}
              </span>
            ) : (
              <div className="flex flex-col gap-1">
                <Status value={WEAR_LABEL[t.wear]} tone={WEAR_TONE[t.wear]} />
                {t.treadMm != null ? <span className="text-[13px] text-muted">Tread {t.treadMm} mm</span> : null}
              </div>
            )}
          </Td>
          <Td className="tabular-nums">
            <div className="flex flex-col">
              <span>{formatRupees(t.totalCost)}</span>
              <span className="text-[13px] text-muted">{perKm(t.costPerKm)}</span>
            </div>
          </Td>
          <Td>
            <Button variant="secondary" onClick={() => onOpen(t.id)} aria-label={`Open tyre ${t.serialNo}`}>
              Open
            </Button>
          </Td>
        </tr>
      ))}
    </Table>
  );
}

function Brands({ brands }: { brands: TyreList['brands'] }) {
  if (!brands.length) return <Empty title="Nothing to compare yet">Once tyres have run on your trucks, each brand's cost for every kilometre shows here.</Empty>;
  return (
    <>
      <p className="max-w-[70ch] text-[14px] text-muted">Everything spent on a brand's tyres, retreads included, divided by everything they have run. The cheapest to run comes first; a brand needs a fair distance behind it before the figure means much.</p>
      <Table head={['Brand', 'Tyres', 'Distance run', 'Spent', 'Cost for each km']}>
        {brands.map((b) => (
          <tr key={b.brand}>
            <Td className="font-medium">{b.brand}</Td>
            <Td className="tabular-nums">{formatNumber(b.tyres)}</Td>
            <Td className="tabular-nums">{formatNumber(b.totalKm)} km</Td>
            <Td className="tabular-nums">{formatRupees(b.totalCost)}</Td>
            <Td className="tabular-nums">{perKm(b.costPerKm)}</Td>
          </tr>
        ))}
      </Table>
    </>
  );
}

// ------------------------------------------------------------------ add
function AddTyre({ onClose }: { onClose: () => void }) {
  const f = useFormState({ serialNo: '', brand: '', model: '', size: '', retreaded: 'no', purchasedOn: today(), cost: '', supplier: '', expectedLifeKm: '60000' });
  const save = useSave<object>('POST', '/v1/tyres', refresh(), onClose);
  const submit = () => {
    const { retreaded, cost, expectedLifeKm, ...rest } = f.values;
    save.mutate({ ...clean(rest), retreaded: retreaded === 'yes', cost: Number(cost || 0), expectedLifeKm: Number(expectedLifeKm) });
  };
  return (
    <Sheet
      open
      title="Add a tyre"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit}>
            Add tyre
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Serial number" hint="Moulded on the side wall of the tyre. It is how this tyre is told from every other." error={save.errors['serialNo']}>
          {(id, d) => <Input id={id} aria-describedby={d} {...f.bind('serialNo')} required />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Brand" error={save.errors['brand']}>
            {(id) => <Input id={id} placeholder="For example, MRF" {...f.bind('brand')} required />}
          </Field>
          <Field label="Model" error={save.errors['model']}>
            {(id) => <Input id={id} {...f.bind('model')} />}
          </Field>
          <Field label="Size" error={save.errors['size']}>
            {(id) => <Input id={id} placeholder="For example, 10.00R20" {...f.bind('size')} required />}
          </Field>
          <Field label="New or retreaded">
            {(id) => (
              <Select id={id} {...f.bind('retreaded')}>
                <option value="no">New</option>
                <option value="yes">Bought retreaded</option>
              </Select>
            )}
          </Field>
          <Field label="Bought on" error={save.errors['purchasedOn']}>
            {(id) => <Input id={id} type="date" max={today()} {...f.bind('purchasedOn')} required />}
          </Field>
          <Field label="Price (₹)" error={save.errors['cost']}>
            {(id) => <Input id={id} type="number" min={0} step="0.01" {...f.bind('cost')} required />}
          </Field>
        </div>
        <Field label="Bought from" error={save.errors['supplier']}>
          {(id) => <Input id={id} {...f.bind('supplier')} />}
        </Field>
        <Field label="Expected life (km)" hint="How far you expect it to run before replacing or retreading. You are warned when it has run 90% of this." error={save.errors['expectedLifeKm']}>
          {(id, d) => <Input id={id} aria-describedby={d} type="number" min={5000} step={1000} {...f.bind('expectedLifeKm')} required />}
        </Field>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

// ------------------------------------------------------------------ one tyre
function TyreSheet({ id, editable, onClose }: { id: string; editable: boolean; onClose: () => void }) {
  const q = useQuery({ queryKey: ['tyre', id], queryFn: () => api<Tyre & { events: TyreEvent[] }>(`/v1/tyres/${id}`) });
  const [action, setAction] = useState<Action | null>(null);
  const t = q.data;
  const actions: Array<[Action, string]> = !t
    ? []
    : t.status === 'IN_STOCK'
      ? [['fit', 'Fit to a truck'], ['inspect', 'Record a tread check'], ['send', 'Send for retreading'], ['scrap', 'Scrap']]
      : t.status === 'FITTED'
        ? [['remove', 'Take off the truck'], ['inspect', 'Record a tread check']]
        : t.status === 'AT_RETREAD'
          ? [['retread', 'Back from retreading'], ['scrap', 'Scrap']]
          : [];
  return (
    <Sheet open title={t ? `Tyre ${t.serialNo}` : 'Tyre'} onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      {q.isLoading ? (
        <Loading />
      ) : q.error || !t ? (
        <ErrorNote error={q.error} />
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-1">
            <p className="text-[15px]">
              {t.brand} {t.model ?? ''} {t.size}
              {t.retreadCount ? `, retreaded ${t.retreadCount === 1 ? 'once' : `${t.retreadCount} times`}` : ''}
            </p>
            <p className="text-[15px]">
              {t.status === 'FITTED'
                ? `On ${t.registrationNo}, ${t.positionLabel?.toLowerCase()}, since ${formatDate(t.fittedOn)}.`
                : t.status === 'IN_STOCK'
                  ? 'In stock.'
                  : t.status === 'AT_RETREAD'
                    ? 'Away for retreading.'
                    : `Scrapped on ${formatDate(t.scrappedOn)}: ${t.scrapReason}.`}
            </p>
            {t.status !== 'SCRAPPED' ? (
              <div className="pt-1">
                <Status value={WEAR_LABEL[t.wear]} tone={WEAR_TONE[t.wear]} />
              </div>
            ) : null}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-y border-rule py-4 text-[14px]">
            {[
              [t.retreadCount ? 'Run since the last retread' : 'Run', `${formatNumber(t.lifeKm)} km of ${formatNumber(t.expectedLifeKm)} km`],
              ['Run since new', `${formatNumber(t.totalKm)} km`],
              ['Spent so far', formatRupees(t.totalCost)],
              ['Cost for each km', perKm(t.costPerKm)],
              ['Tread', t.treadMm != null ? `${t.treadMm} mm on ${formatDate(t.treadCheckedOn)}` : 'Not checked yet'],
              ['Bought', `${formatDate(t.purchasedOn)}${t.supplier ? ` from ${t.supplier}` : ''}`],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-[13px] text-muted">{k}</dt>
                <dd className="tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          {editable && actions.length && !action ? (
            <div className="flex flex-wrap gap-2">
              {actions.map(([a, label], i) => (
                <Button key={a} variant={i === 0 ? 'primary' : a === 'scrap' ? 'ghost' : 'secondary'} onClick={() => setAction(a)}>
                  {label}
                </Button>
              ))}
            </div>
          ) : null}
          {action ? <ActionForm tyre={t} action={action} onDone={() => setAction(null)} /> : null}
          <section className="flex flex-col gap-2">
            <h3 className="text-[15px] font-semibold">History</h3>
            <ol className="flex flex-col divide-y divide-rule border-y border-rule">
              {t.events.map((e) => (
                <li key={e.id} className="flex flex-col py-2 text-[14px]">
                  <span>
                    <span className="font-medium">{EVENT_LABEL[e.kind]}</span> <span className="text-muted">{formatDate(e.on)}</span>
                  </span>
                  <span className="text-muted">{eventDetail(e)}</span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}
    </Sheet>
  );
}

function eventDetail(e: TyreEvent): string {
  const parts: string[] = [];
  if (e.registrationNo) parts.push(`${e.registrationNo}${e.positionLabel ? `, ${e.positionLabel.toLowerCase()}` : ''}`);
  if (e.odometerKm != null && e.kind !== 'INSPECTED') parts.push(`odometer ${formatNumber(e.odometerKm)} km`);
  if (e.kmRun != null) parts.push(`ran ${formatNumber(e.kmRun)} km`);
  if (e.treadMm != null) parts.push(`tread ${e.treadMm} mm`);
  if (e.pressurePsi != null) parts.push(`${e.pressurePsi} psi`);
  if (e.cost != null) parts.push(formatRupees(e.cost));
  if (e.reason) parts.push(e.reason in REASON_LABEL ? REASON_LABEL[e.reason as TyreRemovalReason].toLowerCase() : e.reason);
  if (e.note) parts.push(e.note);
  return parts.join('; ');
}

const ACTION_COPY: Record<Action, { path: string; save: string; dateLabel: string }> = {
  fit: { path: 'fit', save: 'Fit tyre', dateLabel: 'Fitted on' },
  remove: { path: 'remove', save: 'Take off', dateLabel: 'Taken off on' },
  inspect: { path: 'inspect', save: 'Save tread check', dateLabel: 'Checked on' },
  send: { path: 'send-for-retread', save: 'Send for retreading', dateLabel: 'Sent on' },
  retread: { path: 'retread-done', save: 'Put back in stock', dateLabel: 'Came back on' },
  scrap: { path: 'scrap', save: 'Scrap this tyre', dateLabel: 'Scrapped on' },
};

function ActionForm({ tyre, action, vehicleId, onDone }: { tyre: Tyre; action: Action; vehicleId?: string; onDone: () => void }) {
  const copy = ACTION_COPY[action];
  const f = useFormState({
    on: today(),
    vehicleId: vehicleId ?? '',
    position: '',
    odometerKm: '',
    reason: 'ROTATION',
    to: 'STOCK',
    treadMm: '',
    pressurePsi: '',
    retreader: '',
    cost: '',
    expectedLifeKm: String(tyre.expectedLifeKm),
    scrapReason: '',
    note: '',
  });
  const vehicles = useQuery({ queryKey: ['vehicles'], queryFn: () => api<{ items: VehicleOption[] }>('/v1/vehicles'), enabled: action === 'fit' && !vehicleId });
  const onTruck = useQuery({
    queryKey: ['tyres', 'on', f.values.vehicleId],
    queryFn: () => api<TyreList>(`/v1/tyres?vehicleId=${f.values.vehicleId}`),
    enabled: action === 'fit' && !!f.values.vehicleId,
  });
  const save = useSave<object>('POST', `/v1/tyres/${tyre.id}/${copy.path}`, refresh(tyre, f.values.vehicleId || undefined), onDone);
  const taken = new Set((onTruck.data?.items ?? []).map((t) => t.position));
  const num = (s: string) => (s === '' ? undefined : Number(s));
  const v = f.values;
  const submit = () => {
    const body: Record<string, unknown> =
      action === 'fit'
        ? { on: v.on, vehicleId: v.vehicleId, position: v.position, odometerKm: num(v.odometerKm) }
        : action === 'remove'
          ? { on: v.on, odometerKm: num(v.odometerKm), reason: v.reason, to: v.to, note: v.note }
          : action === 'inspect'
            ? { on: v.on, treadMm: num(v.treadMm), pressurePsi: num(v.pressurePsi), note: v.note }
            : action === 'send'
              ? { on: v.on, retreader: v.retreader, note: v.note }
              : action === 'retread'
                ? { on: v.on, cost: num(v.cost) ?? 0, expectedLifeKm: num(v.expectedLifeKm), note: v.note }
                : { on: v.on, reason: v.scrapReason };
    save.mutate(clean(body));
  };
  const picked = vehicles.data?.items.find((x) => x.id === v.vehicleId);
  return (
    <form className="flex flex-col gap-4 border border-rule p-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {action === 'fit' ? (
        <>
          {!vehicleId ? (
            <Field label="Truck" error={save.errors['vehicleId']}>
              {(id) => (
                <Select id={id} {...f.bind('vehicleId')} required>
                  <option value="">Choose a truck</option>
                  {(vehicles.data?.items ?? []).filter((x) => x.status !== 'INACTIVE').map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.registrationNo}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : null}
          <Field label="Wheel" hint="Axle 1 is the front. A truck with single rear tyres uses the outer ones." error={save.errors['position']}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} {...f.bind('position')} required>
                <option value="">Choose a wheel</option>
                {TYRE_POSITIONS.map((p) => (
                  <option key={p} value={p} disabled={taken.has(p)}>
                    {tyrePositionLabel(p)}
                    {taken.has(p) ? ' (has a tyre)' : ''}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <Field label={copy.dateLabel} error={save.errors['on']}>
          {(id) => <Input id={id} type="date" max={today()} {...f.bind('on')} required />}
        </Field>
        {action === 'fit' || action === 'remove' ? (
          <Field
            label="Truck's odometer (km)"
            hint={action === 'remove' && tyre.fittedKm != null ? `Fitted at ${formatNumber(tyre.fittedKm)} km. Leave empty to use the truck's current reading.` : picked ? `Last known ${formatNumber(picked.odometerKm)} km. Leave empty to use it.` : "Leave empty to use the truck's current reading."}
            error={save.errors['odometerKm']}
          >
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} {...f.bind('odometerKm')} />}
          </Field>
        ) : null}
        {action === 'inspect' ? (
          <>
            <Field label="Tread depth (mm)" hint="3 mm or less is flagged as low." error={save.errors['treadMm']}>
              {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} max={30} step="0.1" {...f.bind('treadMm')} required />}
            </Field>
            <Field label="Pressure (psi)" error={save.errors['pressurePsi']}>
              {(id) => <Input id={id} type="number" min={0} max={200} {...f.bind('pressurePsi')} />}
            </Field>
          </>
        ) : null}
        {action === 'retread' ? (
          <>
            <Field label="Retreading cost (₹)" error={save.errors['cost']}>
              {(id) => <Input id={id} type="number" min={0} step="0.01" {...f.bind('cost')} required />}
            </Field>
            <Field label="Expected life now (km)" hint="A retread usually runs less than a new tyre." error={save.errors['expectedLifeKm']}>
              {(id, d) => <Input id={id} aria-describedby={d} type="number" min={5000} step={1000} {...f.bind('expectedLifeKm')} required />}
            </Field>
          </>
        ) : null}
      </div>
      {action === 'remove' ? (
        <>
          <Field label="Why is it coming off?">
            {(id) => (
              <Select id={id} {...f.bind('reason')}>
                {TYRE_REMOVAL_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {REASON_LABEL[r]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Where does it go?">
            {(id) => (
              <Select id={id} {...f.bind('to')}>
                <option value="STOCK">Back into stock</option>
                <option value="RETREAD">To the retreader</option>
                <option value="SCRAP">Scrap (cannot be undone)</option>
              </Select>
            )}
          </Field>
        </>
      ) : null}
      {action === 'send' ? (
        <Field label="Retreader" error={save.errors['retreader']}>
          {(id) => <Input id={id} {...f.bind('retreader')} />}
        </Field>
      ) : null}
      {action === 'scrap' ? (
        <Field label="Why is it being scrapped?" hint="A scrapped tyre is kept with its history but cannot be used or changed again." error={save.errors['reason']}>
          {(id, d) => <Input id={id} aria-describedby={d} {...f.bind('scrapReason')} required />}
        </Field>
      ) : (
        <Field label="Note" error={save.errors['note']}>
          {(id) => <Input id={id} {...f.bind('note')} />}
        </Field>
      )}
      <ErrorNote error={save.error} />
      <div className="flex gap-2">
        <Button busy={save.isPending} type="submit">
          {copy.save}
        </Button>
        <Button variant="secondary" type="button" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ one truck (on the vehicle page)
export function VehicleTyres({ vehicleId, editable }: { vehicleId: string; editable: boolean }) {
  const fitted = useQuery({ queryKey: ['tyres', 'on', vehicleId], queryFn: () => api<TyreList>(`/v1/tyres?vehicleId=${vehicleId}`) });
  const [openId, setOpenId] = useState<string | null>(null);
  const [fitting, setFitting] = useState(false);
  const order = (p: string | null) => TYRE_POSITIONS.indexOf((p ?? 'SPARE') as (typeof TYRE_POSITIONS)[number]);
  const rows = [...(fitted.data?.items ?? [])].sort((a, b) => order(a.position) - order(b.position));
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-[18px] font-semibold">Tyres</h2>
        {editable ? (
          <Button variant="secondary" onClick={() => setFitting(true)}>
            Fit a tyre from stock
          </Button>
        ) : null}
      </div>
      {fitted.isLoading ? (
        <Loading />
      ) : fitted.error ? (
        <ErrorNote error={fitted.error} />
      ) : !rows.length ? (
        <Empty title="No tyres recorded on this truck">
          Fit tyres from stock to count their kilometres and see when they wear out. Add new ones on the <Link className="underline" to="/tyres">Tyres page</Link>.
        </Empty>
      ) : (
        <Table head={['Wheel', 'Serial number', 'Tyre', 'Run', 'Condition', '']}>
          {rows.map((t) => (
            <tr key={t.id}>
              <Td>{t.positionLabel}</Td>
              <Td className="font-medium tabular-nums">{t.serialNo}</Td>
              <Td>
                {t.brand} {t.size}
              </Td>
              <Td className="tabular-nums">
                {formatNumber(t.lifeKm)} km <span className="text-[13px] text-muted">({leftText(t)})</span>
              </Td>
              <Td>
                <Status value={WEAR_LABEL[t.wear]} tone={WEAR_TONE[t.wear]} />
              </Td>
              <Td>
                <Button variant="secondary" onClick={() => setOpenId(t.id)} aria-label={`Open tyre ${t.serialNo}`}>
                  Open
                </Button>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {openId ? <TyreSheet id={openId} editable={editable} onClose={() => setOpenId(null)} /> : null}
      {fitting ? <FitFromStock vehicleId={vehicleId} onClose={() => setFitting(false)} /> : null}
    </section>
  );
}

function FitFromStock({ vehicleId, onClose }: { vehicleId: string; onClose: () => void }) {
  const stock = useQuery({ queryKey: ['tyres', 'stock'], queryFn: () => api<TyreList>('/v1/tyres?status=IN_STOCK') });
  const [tyreId, setTyreId] = useState('');
  const tyre = stock.data?.items.find((t) => t.id === tyreId);
  return (
    <Sheet open title="Fit a tyre from stock" onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      {stock.isLoading ? (
        <Loading />
      ) : stock.error ? (
        <ErrorNote error={stock.error} />
      ) : !stock.data!.items.length ? (
        <Empty title="No tyres in stock">
          Add the tyre first on the <Link className="underline" to="/tyres">Tyres page</Link>, then fit it here.
        </Empty>
      ) : (
        <div className="flex flex-col gap-4">
          <Field label="Tyre">
            {(id) => (
              <Select id={id} value={tyreId} onChange={(e) => setTyreId(e.target.value)}>
                <option value="">Choose a tyre</option>
                {stock.data!.items.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.serialNo}: {t.brand} {t.size}, {formatNumber(t.lifeKm)} km run
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {tyre ? <ActionForm key={tyre.id} tyre={tyre} action="fit" vehicleId={vehicleId} onDone={onClose} /> : null}
        </div>
      )}
    </Sheet>
  );
}
