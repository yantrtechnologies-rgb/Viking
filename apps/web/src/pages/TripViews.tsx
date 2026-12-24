import { useState } from 'react';
import { Link } from 'react-router';
import type { TripStatus } from '@viking/domain';
import { formatRupees } from '../lib/format';
import { Button, Plate } from '../components/ui';

export interface TripCard {
  id: string;
  tripNo: string;
  status: TripStatus;
  customerName: string | null;
  route: string | null;
  registrationNo: string | null;
  plannedStart: string | null;
  freightAmount: number | null;
}

/** The stages grouped the way the office thinks about a day's work. */
const COLUMNS: Array<{ title: string; hint: string; statuses: TripStatus[] }> = [
  { title: 'Needs a truck', hint: 'Booked, nothing assigned', statuses: ['BOOKED'] },
  { title: 'Truck assigned', hint: 'On its way to load', statuses: ['ASSIGNED', 'TRUCK_ARRIVED'] },
  { title: 'Loading', hint: 'At the pickup point', statuses: ['LOADING', 'LOADED'] },
  { title: 'On the road', hint: 'Goods on the truck', statuses: ['IN_TRANSIT'] },
  { title: 'Unloading', hint: 'At the delivery point', statuses: ['ARRIVED', 'UNLOADING', 'UNLOADED'] },
  { title: 'To invoice', hint: 'Delivery proof checked', statuses: ['POD_VERIFIED'] },
];

function Card({ t, showDay }: { t: TripCard; showDay?: boolean }) {
  return (
    <Link to={`/trips/${t.id}`} className="flex flex-col gap-1 border border-rule bg-surface p-3 text-[14px] hover:border-ink focus-visible:outline-2 focus-visible:outline-route">
      <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="whitespace-nowrap font-medium tabular-nums text-route">{t.tripNo}</span>
        {t.registrationNo ? <Plate reg={t.registrationNo} size="sm" /> : null}
      </span>
      <span>{t.customerName ?? 'No customer'}</span>
      {t.route ? <span className="text-[13px] text-muted">{t.route}</span> : null}
      <span className="flex justify-between gap-2 text-[13px] text-muted">
        <span>{t.plannedStart ? (showDay === false ? timeOf(t.plannedStart) : `${dayLabel(istDay(t.plannedStart))}, ${timeOf(t.plannedStart)}`) : 'No start time'}</span>
        <span className="tabular-nums">{formatRupees(t.freightAmount)}</span>
      </span>
    </Link>
  );
}

export function TripBoard({ trips }: { trips: TripCard[] }) {
  return (
    <div className="overflow-x-auto pb-2">
      <div className="grid min-w-[72rem] grid-cols-6 gap-3">
        {COLUMNS.map((col) => {
          const mine = trips.filter((t) => col.statuses.includes(t.status)).sort((a, b) => (a.plannedStart ?? '9').localeCompare(b.plannedStart ?? '9'));
          return (
            <section key={col.title} aria-label={col.title} className="flex flex-col gap-2 bg-rule-soft p-2">
              <header className="px-1">
                <h2 className="text-[15px] font-semibold">
                  {col.title} <span className="font-normal text-muted">({mine.length})</span>
                </h2>
                <p className="text-[13px] text-muted">{col.hint}</p>
              </header>
              {mine.length ? mine.map((t) => <Card key={t.id} t={t} />) : <p className="px-1 py-3 text-[13px] text-muted">None</p>}
            </section>
          );
        })}
      </div>
    </div>
  );
}

// All dates on the calendar are India dates.
const IST = 330 * 60_000;
const istDay = (iso: string) => new Date(Date.parse(iso) + IST).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const today = () => new Date(Date.now() + IST).toISOString().slice(0, 10);
/** The Monday of the week a day falls in. */
const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
const dayFmt = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayLabel = (day: string) => dayFmt.format(new Date(`${day}T00:00:00Z`));
const timeFmt = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const timeOf = (iso: string) => timeFmt.format(new Date(iso));

export function TripCalendar({ trips }: { trips: TripCard[] }) {
  const [start, setStart] = useState(() => mondayOf(today()));
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const live = trips.filter((t) => t.status !== 'CANCELLED');
  const unplanned = live.filter((t) => !t.plannedStart && t.status === 'BOOKED');
  const now = today();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => setStart(addDays(start, -7))}>
          Earlier week
        </Button>
        <Button variant="secondary" onClick={() => setStart(mondayOf(today()))}>
          This week
        </Button>
        <Button variant="secondary" onClick={() => setStart(addDays(start, 7))}>
          Later week
        </Button>
        <span className="text-[14px] text-muted">
          {dayLabel(days[0]!)} to {dayLabel(days[6]!)}, by planned start
        </span>
      </div>
      <div className="overflow-x-auto pb-2">
        <div className="grid min-w-[77rem] grid-cols-7 gap-2">
          {days.map((d) => {
            const mine = live.filter((t) => t.plannedStart && istDay(t.plannedStart) === d).sort((a, b) => a.plannedStart!.localeCompare(b.plannedStart!));
            return (
              <section key={d} aria-label={dayLabel(d)} className={`flex min-h-40 flex-col gap-2 p-2 ${d === now ? 'bg-route-tint' : 'bg-rule-soft'}`}>
                <h2 className="px-1 text-[14px] font-semibold">
                  {dayLabel(d)}
                  {d === now ? ' (today)' : ''} <span className="font-normal text-muted">({mine.length})</span>
                </h2>
                {mine.map((t) => (
                  <Card key={t.id} t={t} showDay={false} />
                ))}
              </section>
            );
          })}
        </div>
      </div>
      {unplanned.length ? (
        <p className="text-[14px] text-muted">
          {unplanned.length} booked {unplanned.length === 1 ? 'trip has' : 'trips have'} no planned start, so {unplanned.length === 1 ? 'it is' : 'they are'} not on the calendar:{' '}
          {unplanned.slice(0, 8).map((t, i) => (
            <span key={t.id}>
              {i ? ', ' : ''}
              <Link className="underline" to={`/trips/${t.id}`}>
                {t.tripNo}
              </Link>
            </span>
          ))}
          {unplanned.length > 8 ? ' and more' : ''}.
        </p>
      ) : null}
    </div>
  );
}
