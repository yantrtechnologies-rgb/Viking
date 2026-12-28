import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { CREW_STAGES, TRIP_STATUSES, type TripStatus } from '@viking/domain';
import { api } from '../lib/api';
import { TripCargo } from './Cargo';
import { TripCosts } from './Fuel';
import { TripDetention } from './Detention';
import { TripGpsReview } from './TripGpsReview';
import { ExpectedBy, StageSuggestion } from './TripGpsHelpers';
import { TripTracking } from './TrackingLinks';
import { TripRoute } from './PlannedRoutes';
import { TripJourney } from './TripJourney';
import { TripBoard, TripCalendar } from './TripViews';
import { formatDate, formatDateTime, formatRupees, humanize } from '../lib/format';
import { useSave } from '../lib/form';
import { useSession } from '../lib/session';
import type { AppUser, Customer, Vehicle } from '../lib/types';
import {
  Button,
  Empty,
  ErrorNote,
  Field,
  Input,
  Loading,
  PageHeader,
  Plate,
  Select,
  Sheet,
  Status,
  Table,
  Td,
} from '../components/ui';

interface TripRow {
  id: string;
  tripNo: string;
  status: TripStatus;
  tripType: string;
  customerName: string | null;
  route: string | null;
  registrationNo: string | null;
  plannedStart: string | null;
  freightAmount: number | null;
}

interface TripDetail {
  id: string;
  tripNo: string;
  status: TripStatus;
  tripType: string;
  goodsSummary: string | null;
  freightAmount: number | null;
  freightSource: 'MANUAL' | 'RATE_CARD';
  freightDetail: { cardName: string; lane: string; lines: Array<{ label: string; amount: number }>; amount: number } | null;
  customerId: string | null;
  plannedStart: string | null;
  plannedEnd: string | null;
  actualStart: string | null;
  actualEnd: string | null;
  notes: string | null;
  version: number;
  vehicle: { id: string; registrationNo: string; vehicleType: string } | null;
  customer: { id: string; name: string } | null;
  stops: Array<{ id: string; seq: number; kind: string; name: string; address: string | null; plannedAt?: string | null }>;
  crew: Array<{ userId: string; crewRole: string; fullName: string; phone: string | null }>;
  history: Array<{ id: number; fromStatus: string | null; toStatus: string; note: string | null; createdAt: string }>;
  nextStatuses: TripStatus[];
}

const tripTone = (s: string) =>
  s === 'CANCELLED' ? 'neutral' : s === 'BOOKED' ? 'neutral' : ['POD_VERIFIED', 'INVOICED', 'PAID', 'CLOSED'].includes(s) ? 'done' : 'progress';

export function Trips() {
  const { can, has, me } = useSession();
  const [status, setStatus] = useState('');
  const [view, setView] = useState<'list' | 'board' | 'calendar'>('list');
  const [booking, setBooking] = useState(false);
  // The board and the calendar show every stage; only the list is filtered.
  const filter = view === 'list' ? status : '';
  const trips = useQuery({
    queryKey: ['trips', filter],
    queryFn: () => api<{ items: TripRow[] }>(`/v1/trips${filter ? `?status=${filter}` : ''}`),
  });
  const office = can('trip:read') && !me.fleetOwnerId;
  const canBook = can('trip:write') && !me.fleetOwnerId;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Trips"
        description={
          me.fleetOwnerId
            ? 'Trips run on your trucks.'
            : can('trip:read')
              ? 'Every booking from pickup to proof of delivery.'
              : 'Trips you are assigned to.'
        }
        actions={canBook ? <Button onClick={() => setBooking(true)}>Book a trip</Button> : undefined}
      />
      <div className="flex flex-wrap items-center gap-3">
        {office ? (
          <div role="tablist" aria-label="How to show trips" className="flex border border-rule">
            {(
              [
                ['list', 'List'],
                ['board', 'Board'],
                ['calendar', 'Calendar'],
              ] as const
            ).map(([key, label]) => (
              <button key={key} role="tab" aria-selected={view === key} className={view === key ? 'bg-ink px-3 py-1.5 text-[14px] font-medium text-white' : 'px-3 py-1.5 text-[14px]'} onClick={() => setView(key)}>
                {label}
              </button>
            ))}
          </div>
        ) : null}
        {view === 'list' ? (
          <>
            <label htmlFor="trip-status" className="text-[14px] text-muted">
              Show
            </label>
            <Select id="trip-status" className="w-56" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All stages</option>
              {TRIP_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {humanize(s)}
                </option>
              ))}
            </Select>
          </>
        ) : null}
      </div>
      {trips.isLoading ? (
        <Loading />
      ) : trips.error ? (
        <ErrorNote error={trips.error} />
      ) : !trips.data?.items.length ? (
        <Empty title={status ? `No trips at ${humanize(status).toLowerCase()}` : 'No trips yet'} action={canBook && !status ? <Button onClick={() => setBooking(true)}>Book the first trip</Button> : undefined}>
          {canBook ? 'Book a trip with its pickup and delivery points, then assign a truck and driver.' : undefined}
        </Empty>
      ) : view === 'board' ? (
        <TripBoard trips={trips.data.items} />
      ) : view === 'calendar' ? (
        <TripCalendar trips={trips.data.items} />
      ) : (
        <Table head={['Trip', me.fleetOwnerId ? 'Route' : 'Customer', 'Truck', 'Planned start', 'Freight', 'Stage']}>
          {trips.data.items.map((t) => (
            <tr key={t.id} className="hover:bg-paper/70">
              <Td>
                <Link to={`/trips/${t.id}`} className="font-medium tabular-nums text-route hover:underline">
                  {t.tripNo}
                </Link>
              </Td>
              <Td>{me.fleetOwnerId ? (t.route ?? <span className="text-muted">{humanize(t.tripType)}</span>) : (t.customerName ?? <span className="text-muted">{humanize(t.tripType)}</span>)}</Td>
              <Td>{t.registrationNo ? <Plate reg={t.registrationNo} size="sm" /> : <span className="text-muted">Not assigned</span>}</Td>
              <Td>{formatDate(t.plannedStart)}</Td>
              <Td className="tabular-nums">{formatRupees(t.freightAmount)}</Td>
              <Td>
                <Status value={t.status} tone={tripTone(t.status)} />
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {booking ? <BookTrip onClose={() => setBooking(false)} /> : null}
    </div>
  );
}

type StopDraft = { kind: 'PICKUP' | 'DELIVERY' | 'WAYPOINT'; name: string; address: string; expectedBy?: string };

function BookTrip({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const customers = useQuery({ queryKey: ['customers', ''], queryFn: () => api<{ items: Customer[] }>('/v1/customers') });
  const [tripType, setTripType] = useState('DELIVERY');
  const [customerId, setCustomerId] = useState('');
  const [goodsSummary, setGoods] = useState('');
  const [freight, setFreight] = useState('');
  const [plannedStart, setPlannedStart] = useState('');
  const [stops, setStops] = useState<StopDraft[]>([
    { kind: 'PICKUP', name: '', address: '' },
    { kind: 'DELIVERY', name: '', address: '' },
  ]);
  const save = useSave<object, { id: string }>('POST', '/v1/trips', [['trips']], (t) => {
    onClose();
    navigate(`/trips/${t.id}`);
  });
  const setStop = (i: number, patch: Partial<StopDraft>) => setStops((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const pickup = stops.find((s) => s.kind === 'PICKUP')?.name.trim() ?? '';
  const drops = stops.filter((s) => s.kind === 'DELIVERY');
  const drop = drops.at(-1)?.name.trim() ?? '';
  const quote = useQuery({
    queryKey: ['quote', customerId, pickup, drop, drops.length],
    queryFn: () =>
      api<{ found: boolean; reason?: string; missing?: string; quote?: { amount: number }; lane?: { cardName: string } }>('/v1/rates/quote', {
        method: 'POST',
        body: { customerId, origin: pickup, destination: drop, deliveries: drops.length },
      }),
    enabled: tripType === 'DELIVERY' && Boolean(customerId) && pickup.length > 1 && drop.length > 1 && !freight,
    staleTime: 30_000,
  });
  const submit = () =>
    save.mutate({
      tripType,
      ...(customerId ? { customerId } : {}),
      ...(goodsSummary ? { goodsSummary } : {}),
      ...(freight ? { freightAmount: Number(freight) } : {}),
      ...(plannedStart ? { plannedStart: new Date(plannedStart).toISOString() } : {}),
      stops: stops.map((s) => ({ kind: s.kind, name: s.name, ...(s.address ? { address: s.address } : {}), ...(s.kind === 'DELIVERY' && s.expectedBy ? { plannedAt: new Date(s.expectedBy).toISOString() } : {}) })),
    });

  return (
    <Sheet
      open
      title="Book a trip"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit}>
            Book trip
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Trip type">
          {(id) => (
            <Select id={id} value={tripType} onChange={(e) => setTripType(e.target.value)}>
              <option value="DELIVERY">Delivery for a customer</option>
              <option value="RETURN">Return load</option>
              <option value="EMPTY_MOVEMENT">Empty movement</option>
            </Select>
          )}
        </Field>
        {tripType !== 'EMPTY_MOVEMENT' ? (
          <Field label="Customer" error={save.errors['customerId']}>
            {(id) => (
              <Select id={id} value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
                <option value="">Choose a customer</option>
                {customers.data?.items.filter((c) => c.status === 'ACTIVE').map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <Field label="Goods" hint="For example: iron ore, 18 tonnes." error={save.errors['goodsSummary']}>
          {(id, d) => <Input id={id} aria-describedby={d} value={goodsSummary} onChange={(e) => setGoods(e.target.value)} />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Freight (₹)"
            hint={
              freight || !quote.data?.found
                ? undefined
                : quote.data.quote
                  ? `Leave empty to use ₹${quote.data.quote.amount.toLocaleString('en-IN')} from ${quote.data.lane!.cardName}.`
                  : `${quote.data.lane!.cardName} charges by weight; price the trip once the goods are recorded.`
            }
            error={save.errors['freightAmount']}
          >
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} value={freight} onChange={(e) => setFreight(e.target.value)} />}
          </Field>
          <Field label="Planned start" error={save.errors['plannedStart']}>
            {(id) => <Input id={id} type="datetime-local" value={plannedStart} onChange={(e) => setPlannedStart(e.target.value)} />}
          </Field>
        </div>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-[16px] font-semibold">Route</legend>
          {save.errors['stops'] ? <p className="text-[13px] text-signal">{save.errors['stops']}</p> : null}
          {stops.map((s, i) => (
            <div key={i} className="grid grid-cols-[110px_1fr_auto] items-start gap-2 border-l-[3px] border-rule pl-3">
              <Select aria-label={`Stop ${i + 1} type`} value={s.kind} onChange={(e) => setStop(i, { kind: e.target.value as StopDraft['kind'] })}>
                <option value="PICKUP">Pickup</option>
                <option value="DELIVERY">Delivery</option>
                <option value="WAYPOINT">Via</option>
              </Select>
              <div className="flex flex-col gap-2">
                <Input aria-label={`Stop ${i + 1} place`} placeholder="Place, for example Paradip Port" value={s.name} onChange={(e) => setStop(i, { name: e.target.value })} required />
                <Input aria-label={`Stop ${i + 1} address`} placeholder="Address (optional)" value={s.address} onChange={(e) => setStop(i, { address: e.target.value })} />
                {s.kind === 'DELIVERY' ? (
                  <label className="flex flex-col gap-1 text-[13px] text-muted">
                    Expected by (optional)
                    <Input aria-label={`Stop ${i + 1} expected by`} type="datetime-local" value={s.expectedBy ?? ''} onChange={(e) => setStop(i, { expectedBy: e.target.value })} />
                  </label>
                ) : null}
              </div>
              <button
                type="button"
                className="mt-1.5 rounded p-1 text-muted hover:bg-rule-soft disabled:opacity-30"
                disabled={stops.length <= 2}
                onClick={() => setStops((x) => x.filter((_, j) => j !== i))}
                aria-label={`Remove stop ${i + 1}`}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
          <Button type="button" variant="ghost" className="self-start" onClick={() => setStops((x) => [...x, { kind: 'DELIVERY', name: '', address: '' }])}>
            <Plus size={16} aria-hidden /> Add stop
          </Button>
        </fieldset>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

const PRICEABLE: TripStatus[] = ['BOOKED', 'ASSIGNED', 'TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING', 'UNLOADED', 'POD_VERIFIED'];

export function TripDetailPage() {
  const { id = '' } = useParams();
  const { can, has, me } = useSession();
  const trip = useQuery({ queryKey: ['trip', id], queryFn: () => api<TripDetail>(`/v1/trips/${id}`) });
  const [assigning, setAssigning] = useState(false);
  const move = useSave<{ status: TripStatus; version: number }>('POST', `/v1/trips/${id}/status`, [['trip', id], ['trips'], ['vehicles']]);
  const price = useSave<{ version: number }>('POST', `/v1/trips/${id}/price`, [['trip', id], ['trips']]);

  if (trip.isLoading) return <Loading />;
  if (trip.error || !trip.data) return <ErrorNote error={trip.error ?? new Error('Trip not found')} />;
  const t = trip.data;
  const operator = can('trip:write') && !me.fleetOwnerId;
  const onCrew = t.crew.some((c) => c.userId === me.userId);
  const allowed = t.nextStatuses.filter((s) => operator || (onCrew && can('trip:progress') && CREW_STAGES.includes(s)));

  return (
    <div className="flex flex-col gap-8">
      <Link to="/trips" className="text-[14px] text-route hover:underline">
        Back to trips
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-6 border-b border-rule pb-6">
        <div>
          <h1 className="text-[28px] font-semibold tabular-nums">{t.tripNo}</h1>
          <div className="mt-2 flex items-center gap-3">
            <Status value={t.status} tone={tripTone(t.status)} />
            <span className="text-[15px] text-muted">{t.customer?.name ?? humanize(t.tripType)}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {operator && (t.status === 'BOOKED' || t.status === 'ASSIGNED') ? (
            <Button variant="secondary" onClick={() => setAssigning(true)}>
              {t.vehicle ? 'Change truck or crew' : 'Assign truck and driver'}
            </Button>
          ) : null}
          {allowed.map((s) => (
            <Button
              key={s}
              variant={s === 'CANCELLED' ? 'danger' : 'primary'}
              busy={move.isPending && move.variables?.status === s}
              onClick={() => {
                if (s === 'CANCELLED' && !confirm(`Cancel trip ${t.tripNo}? The truck will be released.`)) return;
                move.mutate({ status: s, version: t.version });
              }}
            >
              {s === 'CANCELLED' ? 'Cancel trip' : `Mark ${humanize(s).toLowerCase()}`}
            </Button>
          ))}
        </div>
      </div>
      {operator && can('tracking:history') && has('LOCATION_HISTORY') && ['ASSIGNED', 'LOADED', 'IN_TRANSIT'].includes(t.status) ? <StageSuggestion tripId={t.id} status={t.status} /> : null}
      <ErrorNote error={move.error ?? price.error} />

      <div className="grid gap-10 lg:grid-cols-[1fr_340px]">
        <div className="flex flex-col gap-8">
          <section className="flex flex-col gap-3">
            <h2 className="text-[20px] font-semibold">Route</h2>
            <ol className="flex flex-col">
              {t.stops.map((s, i) => (
                <li key={s.id} className="relative flex gap-4 pb-5 last:pb-0">
                  <span className="relative flex w-5 justify-center" aria-hidden>
                    <span className={`z-10 mt-1 size-3 rounded-full border-2 ${s.kind === 'PICKUP' ? 'border-route bg-route' : s.kind === 'DELIVERY' ? 'border-ink bg-surface' : 'border-muted bg-surface'}`} />
                    {i < t.stops.length - 1 ? <span className="absolute top-4 h-full w-[2px] bg-rule" /> : null}
                  </span>
                  <div>
                    <p className="text-[13px] text-muted">{humanize(s.kind)}</p>
                    <p className="text-[16px] font-medium">{s.name}</p>
                    {s.address ? <p className="text-[14px] text-muted">{s.address}</p> : null}
                    {s.kind === 'DELIVERY' ? (
                      <ExpectedBy tripId={t.id} stopId={s.id} stopName={s.name} plannedAt={s.plannedAt ?? null} editable={operator && !['UNLOADED', 'POD_VERIFIED', 'INVOICED', 'PAID', 'CLOSED', 'CANCELLED'].includes(t.status)} />
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          </section>
          <TripCargo tripId={t.id} status={t.status} stops={t.stops} />
          <TripCosts tripId={t.id} vehicleId={t.vehicle?.id ?? null} status={t.status} />
          {has('DETENTION') ? <TripDetention tripId={t.id} status={t.status} /> : null}
          {can('tracking:history') && can('invoice:read') && !me?.fleetOwnerId && has('BILLING_CHECK') ? <TripGpsReview tripId={t.id} /> : null}
          {has('ROUTE_PLANNING') ? <TripRoute tripId={t.id} stops={t.stops} /> : null}
          {can('tracking:history') && can('trip:read') && has('LOCATION_HISTORY') ? <TripJourney tripId={t.id} /> : null}
          <TripTracking tripId={t.id} status={t.status} />
          <section className="flex flex-col gap-3">
            <h2 className="text-[20px] font-semibold">History</h2>
            <ol className="flex flex-col divide-y divide-rule-soft border-y border-rule">
              {t.history.map((h) => (
                <li key={h.id} className="flex items-baseline justify-between gap-4 py-2.5">
                  <span className="text-[15px]">
                    {humanize(h.toStatus)}
                    {h.note ? <span className="text-muted">, {h.note}</span> : null}
                  </span>
                  <span className="whitespace-nowrap text-[14px] tabular-nums text-muted">{formatDateTime(h.createdAt)}</span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <aside className="flex flex-col gap-6">
          <div>
            <p className="text-[13px] text-muted">Truck</p>
            {t.vehicle ? (
              <Link to={`/vehicles/${t.vehicle.id}`} className="mt-1 inline-block">
                <Plate reg={t.vehicle.registrationNo} />
              </Link>
            ) : (
              <p className="text-[16px]">Not assigned</p>
            )}
          </div>
          <div>
            <p className="text-[13px] text-muted">Crew</p>
            {t.crew.length ? (
              t.crew.map((c) => (
                <p key={c.userId} className="text-[16px]">
                  {c.fullName} <span className="text-muted">{humanize(c.crewRole).toLowerCase()}</span>
                  {c.phone ? (
                    <a className="ml-2 text-[14px] text-route hover:underline" href={`tel:${c.phone}`}>
                      {c.phone}
                    </a>
                  ) : null}
                </p>
              ))
            ) : (
              <p className="text-[16px]">Not assigned</p>
            )}
          </div>
          <dl className="grid grid-cols-2 gap-4">
            {[
              ['Goods', t.goodsSummary ?? 'Not recorded'],
              ['Freight', formatRupees(t.freightAmount) || 'Not recorded'],
              ['Planned start', formatDate(t.plannedStart) || 'Not set'],
              ['Departed', t.actualStart ? formatDateTime(t.actualStart) : 'Not yet'],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-[13px] text-muted">{k}</dt>
                <dd className="text-[15px]">{v}</dd>
              </div>
            ))}
          </dl>
          {t.freightDetail ? (
            <div className="flex flex-col gap-1 text-[14px]">
              <p className="text-muted">Freight from {t.freightDetail.cardName}, {t.freightDetail.lane}</p>
              {t.freightDetail.lines.map((l) => (
                <p key={l.label} className="flex justify-between gap-3"><span>{l.label}</span><span className="tabular-nums">{formatRupees(l.amount)}</span></p>
              ))}
            </div>
          ) : null}
          {operator && t.customer && can('rate:read') && PRICEABLE.includes(t.status) ? (
            <Button variant="secondary" className="self-start" busy={price.isPending} onClick={() => price.mutate({ version: t.version })}>
              {t.freightSource === 'RATE_CARD' ? 'Price again from rate card' : 'Price from rate card'}
            </Button>
          ) : null}
        </aside>
      </div>
      {assigning ? <AssignTrip trip={t} onClose={() => setAssigning(false)} /> : null}
    </div>
  );
}

function AssignTrip({ trip, onClose }: { trip: TripDetail; onClose: () => void }) {
  const vehicles = useQuery({ queryKey: ['vehicles'], queryFn: () => api<{ items: Vehicle[] }>('/v1/vehicles') });
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<{ items: AppUser[] }>('/v1/users') });
  const [vehicleId, setVehicleId] = useState(trip.vehicle?.id ?? '');
  const [driverUserId, setDriver] = useState(trip.crew.find((c) => c.crewRole === 'DRIVER')?.userId ?? '');
  const [helperUserId, setHelper] = useState(trip.crew.find((c) => c.crewRole === 'HELPER')?.userId ?? '');
  const save = useSave<object>('POST', `/v1/trips/${trip.id}/assign`, [['trip', trip.id], ['trips'], ['vehicles']], onClose);
  const pickable = (vehicles.data?.items ?? []).filter((v) => v.status === 'AVAILABLE' || v.id === trip.vehicle?.id);
  const staff = (role: string) => (users.data?.items ?? []).filter((u) => u.status !== 'DISABLED' && u.roles.includes(role));

  return (
    <Sheet
      open
      title={`Assign ${trip.tripNo}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            busy={save.isPending}
            disabled={!vehicleId || !driverUserId}
            onClick={() => save.mutate({ vehicleId, driverUserId, ...(helperUserId ? { helperUserId } : {}), version: trip.version })}
          >
            Assign
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[15px] text-muted">Only available trucks are listed. A truck with expired insurance, fitness, PUC or permit cannot be dispatched.</p>
        <Field label="Truck">
          {(id) => (
            <Select id={id} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
              <option value="">Choose a truck</option>
              {pickable.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.registrationNo}, {v.vehicleType}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Driver" hint={staff('DRIVER').length ? undefined : 'Invite people with the Driver role under People first.'}>
          {(id, d) => (
            <Select id={id} aria-describedby={d} value={driverUserId} onChange={(e) => setDriver(e.target.value)}>
              <option value="">Choose a driver</option>
              {staff('DRIVER').map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Helper">
          {(id) => (
            <Select id={id} value={helperUserId} onChange={(e) => setHelper(e.target.value)}>
              <option value="">No helper</option>
              {staff('HELPER').map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <ErrorNote error={save.error} />
      </div>
    </Sheet>
  );
}
