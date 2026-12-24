import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { useSave } from '../lib/form';
import { formatDate, formatMoney } from '../lib/format';
import { useSession } from '../lib/session';
import type { Customer } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Sheet, Status, Table, Td } from '../components/ui';

type StopKind = 'PICKUP' | 'DELIVERY' | 'WAYPOINT';
interface Stop {
  kind: StopKind;
  name: string;
}
interface RegularBooking {
  id: string;
  name: string;
  customerId: string;
  customerName: string;
  goodsSummary: string | null;
  freightAmount: number;
  stops: Stop[];
  weekdays: number[];
  startTime: string;
  startsOn: string;
  endsOn: string | null;
  active: boolean;
  version: number;
  tripsBooked: number;
  nextRun: string | null;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const STOP_LABEL: Record<StopKind, string> = { PICKUP: 'Loading', DELIVERY: 'Unloading', WAYPOINT: 'Stop on the way' };
const describeDays = (days: number[]) => {
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.length === 7) return 'Every day';
  if (sorted.join() === '1,2,3,4,5,6') return 'Monday to Saturday';
  return sorted.map((d) => DAYS[d]).join(', ');
};
const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

export function RegularBookings() {
  const { can } = useSession();
  const canEdit = can('trip:write');
  const [editing, setEditing] = useState<RegularBooking | 'new' | null>(null);
  const [booking, setBooking] = useState<RegularBooking | null>(null);
  const list = useQuery({ queryKey: ['booking-templates'], queryFn: () => api<{ items: RegularBooking[] }>('/v1/booking-templates') });
  const items = list.data?.items ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Regular bookings"
        description="For a job that repeats on the same days every week. Viking books each day's trip that morning, so you only have to give it a truck and a driver."
        actions={canEdit ? <Button onClick={() => setEditing('new')}>Add a regular booking</Button> : undefined}
      />
      {list.isLoading ? (
        <Loading />
      ) : list.error ? (
        <ErrorNote error={list.error} />
      ) : !items.length ? (
        <Empty title="No regular bookings yet" action={canEdit ? <Button onClick={() => setEditing('new')}>Add a regular booking</Button> : undefined}>
          Add one for each job a customer gives you on fixed days, such as coal to the same plant every Monday and Thursday.
        </Empty>
      ) : (
        <Table head={['Booking', 'Customer', 'Days', 'Freight', 'Next trip', 'Booked so far', '']}>
          {items.map((t) => (
            <tr key={t.id}>
              <Td>
                <div className="font-medium">{t.name}</div>
                <div className="text-[13px] text-muted">{t.stops.map((s) => s.name).join(' to ')}</div>
                {!t.active ? <Status value="Switched off" tone="neutral" /> : null}
              </Td>
              <Td>{t.customerName}</Td>
              <Td>
                {describeDays(t.weekdays)}
                <div className="text-[13px] text-muted">Start {t.startTime}</div>
              </Td>
              <Td className="whitespace-nowrap">{formatMoney(t.freightAmount)}</Td>
              <Td className="whitespace-nowrap">{t.nextRun ? formatDate(t.nextRun) : t.active ? 'Finished' : 'None'}</Td>
              <Td>{t.tripsBooked ? <Link className="underline" to="/trips">{t.tripsBooked} {t.tripsBooked === 1 ? 'trip' : 'trips'}</Link> : 'None yet'}</Td>
              <Td className="text-right">
                {canEdit ? (
                  <div className="flex justify-end gap-2">
                    <Button variant="secondary" onClick={() => setBooking(t)}>
                      Book a day
                    </Button>
                    <Button variant="secondary" onClick={() => setEditing(t)}>
                      Change
                    </Button>
                  </div>
                ) : null}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {editing ? <BookingSheet booking={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      {booking ? <BookDaySheet booking={booking} onClose={() => setBooking(null)} /> : null}
    </div>
  );
}

function BookingSheet({ booking, onClose }: { booking: RegularBooking | null; onClose: () => void }) {
  const customers = useQuery({ queryKey: ['customers'], queryFn: () => api<{ items: Customer[] }>('/v1/customers') });
  const [name, setName] = useState(booking?.name ?? '');
  const [customerId, setCustomerId] = useState(booking?.customerId ?? '');
  const [goods, setGoods] = useState(booking?.goodsSummary ?? '');
  const [freight, setFreight] = useState(booking ? String(booking.freightAmount) : '');
  const [stops, setStops] = useState<Stop[]>(booking?.stops ?? [{ kind: 'PICKUP', name: '' }, { kind: 'DELIVERY', name: '' }]);
  const [days, setDays] = useState<Set<number>>(new Set(booking?.weekdays ?? [1, 2, 3, 4, 5, 6]));
  const [startTime, setStartTime] = useState(booking?.startTime ?? '06:00');
  const [startsOn, setStartsOn] = useState(booking?.startsOn ?? todayIst());
  const [endsOn, setEndsOn] = useState(booking?.endsOn ?? '');
  const [active, setActive] = useState(booking?.active ?? true);
  const save = useSave<unknown>(booking ? 'PUT' : 'POST', booking ? `/v1/booking-templates/${booking.id}` : '/v1/booking-templates', [['booking-templates']], onClose);
  const setStop = (i: number, patch: Partial<Stop>) => setStops((list) => list.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  return (
    <Sheet open title={booking ? 'Change the regular booking' : 'Add a regular booking'} onClose={onClose}>
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            name,
            customerId,
            goodsSummary: goods.trim() || undefined,
            freightAmount: Number(freight),
            stops,
            weekdays: [...days],
            startTime,
            startsOn,
            endsOn: endsOn || null,
            active,
            ...(booking ? { version: booking.version } : {}),
          });
        }}
      >
        <Field label="Name" hint="What you call this job, for example: Coal to NALCO." error={save.errors['name']}>
          {(id, d) => <Input id={id} aria-describedby={d} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />}
        </Field>
        <Field label="Customer" error={save.errors['customerId']}>
          {(id) => (
            <Select id={id} value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
              <option value="">Choose a customer</option>
              {(customers.data?.items ?? []).filter((c) => c.status === 'ACTIVE' || c.id === customerId).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Goods" hint="Optional." error={save.errors['goodsSummary']}>
          {(id, d) => <Input id={id} aria-describedby={d} value={goods} onChange={(e) => setGoods(e.target.value)} maxLength={500} />}
        </Field>
        <Field label="Freight for each trip (₹)" error={save.errors['freightAmount']}>
          {(id) => <Input id={id} type="number" min={0} step="0.01" value={freight} onChange={(e) => setFreight(e.target.value)} required />}
        </Field>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[14px] font-medium">Places, in order</legend>
          {stops.map((s, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] gap-2">
              <Select aria-label={`What happens at place ${i + 1}`} value={s.kind} onChange={(e) => setStop(i, { kind: e.target.value as StopKind })}>
                {(Object.keys(STOP_LABEL) as StopKind[]).map((k) => (
                  <option key={k} value={k}>
                    {STOP_LABEL[k]}
                  </option>
                ))}
              </Select>
              <Input aria-label={`Name of place ${i + 1}`} placeholder="Place" value={s.name} onChange={(e) => setStop(i, { name: e.target.value })} required minLength={2} maxLength={160} />
              {stops.length > 2 ? (
                <Button type="button" variant="secondary" onClick={() => setStops((list) => list.filter((_, j) => j !== i))}>
                  Remove
                </Button>
              ) : (
                <span />
              )}
            </div>
          ))}
          {save.errors['stops'] ? <p className="text-[13px] text-signal">{save.errors['stops']}</p> : null}
          {stops.length < 10 ? (
            <div>
              <Button type="button" variant="secondary" onClick={() => setStops((list) => [...list, { kind: 'DELIVERY', name: '' }])}>
                Add a place
              </Button>
            </div>
          ) : null}
        </fieldset>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[14px] font-medium">Days of the week</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {DAYS.map((label, d) => (
              <label key={d} className="flex items-center gap-2 text-[15px]">
                <input
                  type="checkbox"
                  className="accent-[#1e5b3f]"
                  checked={days.has(d)}
                  onChange={(e) =>
                    setDays((s) => {
                      const n = new Set(s);
                      if (e.target.checked) n.add(d);
                      else n.delete(d);
                      return n;
                    })
                  }
                />
                {label}
              </label>
            ))}
          </div>
          {save.errors['weekdays'] ? <p className="text-[13px] text-signal">Choose at least one day.</p> : null}
        </fieldset>

        <Field label="Time the truck should start" error={save.errors['startTime']}>
          {(id) => <Input id={id} type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />}
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="First day" error={save.errors['startsOn']}>
            {(id) => <Input id={id} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} required />}
          </Field>
          <Field label="Last day" hint="Leave empty to keep going." error={save.errors['endsOn']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="date" value={endsOn} min={startsOn} onChange={(e) => setEndsOn(e.target.value)} />}
          </Field>
        </div>
        <label className="flex items-center gap-2 text-[15px]">
          <input type="checkbox" className="accent-[#1e5b3f]" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Keep booking these trips
        </label>

        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" busy={save.isPending}>
            Save regular booking
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

function BookDaySheet({ booking, onClose }: { booking: RegularBooking; onClose: () => void }) {
  const qc = useQueryClient();
  const [date, setDate] = useState(todayIst());
  const [done, setDone] = useState<{ booked: boolean; trip: { id: string; tripNo: string } } | null>(null);
  const book = useMutation({
    mutationFn: () => api<{ booked: boolean; trip: { id: string; tripNo: string } }>(`/v1/booking-templates/${booking.id}/book`, { method: 'POST', body: { date } }),
    onSuccess: async (r) => {
      setDone(r);
      await qc.invalidateQueries({ queryKey: ['booking-templates'] });
      await qc.invalidateQueries({ queryKey: ['trips'] });
    },
  });
  const last = new Date(Date.parse(`${todayIst()}T00:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10);

  return (
    <Sheet open title={`Book a day: ${booking.name}`} onClose={onClose}>
      {done ? (
        <div className="flex flex-col gap-4">
          <p role="status" className="text-[15px]">
            {done.booked ? `Trip ${done.trip.tripNo} is booked for ${formatDate(date)}.` : `That day already has trip ${done.trip.tripNo}.`}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            <Link className="bg-ink px-4 py-2 text-[15px] font-medium text-white" to={`/trips/${done.trip.id}`}>
              Open the trip
            </Link>
          </div>
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            book.mutate();
          }}
        >
          <p className="text-[14px] text-muted">Use this for an extra day, or to book a coming day early so you can plan the truck. Each day is booked once.</p>
          <Field label="Day" hint="From today to 14 days ahead.">
            {(id, d) => <Input id={id} aria-describedby={d} type="date" min={todayIst()} max={last} value={date} onChange={(e) => setDate(e.target.value)} required />}
          </Field>
          <ErrorNote error={book.error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" busy={book.isPending}>
              Book the trip
            </Button>
          </div>
        </form>
      )}
    </Sheet>
  );
}
