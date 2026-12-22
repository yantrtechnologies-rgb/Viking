import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { formatDateTime, formatRupees } from '../lib/format';
import { useSave } from '../lib/form';
import { useSession } from '../lib/session';
import { Button, ErrorNote, Field, Input, Loading, Sheet } from '../components/ui';

interface Place {
  place: 'LOADING' | 'UNLOADING';
  waitedHours: number | null;
  chargeableDays: number;
  amount: number;
}
interface Detention {
  terms: { freeHours: number; perDay: number; cardName: string } | null;
  places: Place[];
  amount: number;
  billable: number;
  waived: { at: string; reason: string } | null;
}

const LOCKED = ['INVOICED', 'PAID', 'CLOSED', 'CANCELLED'];

/** How long the truck waited at loading and unloading, and the detention it comes to. */
export function TripDetention({ tripId, status }: { tripId: string; status: string }) {
  const { can, me } = useSession();
  if (me.fleetOwnerId || !can('invoice:read')) return null;
  return <Inner tripId={tripId} status={status} canWaive={can('invoice:write') && !LOCKED.includes(status)} />;
}

function Inner({ tripId, status, canWaive }: { tripId: string; status: string; canWaive: boolean }) {
  const [waiving, setWaiving] = useState(false);
  const q = useQuery({ queryKey: ['trip-detention', tripId, status], queryFn: () => api<Detention>(`/v1/trips/${tripId}/detention`) });
  const restore = useSave<object>('POST', `/v1/trips/${tripId}/detention/restore`, [['trip-detention', tripId]]);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorNote error={q.error} />;
  const d = q.data!;
  const waited = d.places.some((p) => p.waitedHours !== null);
  if (!d.terms && !waited) return null;
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[20px] font-semibold">Detention</h2>
        {canWaive && d.amount > 0 ? (
          d.waived ? (
            <Button variant="secondary" busy={restore.isPending} onClick={() => restore.mutate({})}>Charge detention again</Button>
          ) : (
            <Button variant="secondary" onClick={() => setWaiving(true)}>Waive detention</Button>
          )
        ) : null}
      </div>
      <p className="text-[14px] text-muted">
        {d.terms ? (
          <>
            {d.terms.freeHours} free hours at loading and at unloading, then {formatRupees(d.terms.perDay)} a day or part of a day, from the rate card “{d.terms.cardName}”.
          </>
        ) : (
          <>
            No rate card for this customer sets detention, so waiting is shown but not charged. <Link to="/rates" className="text-route hover:underline">Set it on a rate card</Link>.
          </>
        )}
      </p>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-[15px] sm:grid-cols-[auto_auto_auto] sm:justify-start">
        {d.places.map((p) => (
          <div key={p.place} className="contents">
            <dt className="text-muted">{p.place === 'LOADING' ? 'Waited at loading' : 'Waited at unloading'}</dt>
            <dd className="tabular-nums">{p.waitedHours === null ? 'Not finished yet' : `${p.waitedHours} h`}</dd>
            <dd className="col-span-2 tabular-nums sm:col-span-1">{p.amount ? `${p.chargeableDays} day${p.chargeableDays === 1 ? '' : 's'}, ${formatRupees(p.amount)}` : d.terms && p.waitedHours !== null ? 'Within free time' : ''}</dd>
          </div>
        ))}
        {d.amount > 0 ? (
          <>
            <dt className="border-t border-rule pt-1 font-medium">To invoice</dt>
            <dd className="border-t border-rule pt-1 font-semibold tabular-nums">{formatRupees(d.billable)}</dd>
          </>
        ) : null}
      </dl>
      {d.waived ? (
        <p className="text-[14px] text-muted">
          Waived on {formatDateTime(d.waived.at)}: {d.waived.reason}
        </p>
      ) : null}
      {restore.error ? <ErrorNote error={restore.error} /> : null}
      {waiving ? <WaiveSheet tripId={tripId} amount={d.amount} onClose={() => setWaiving(false)} /> : null}
    </section>
  );
}

function WaiveSheet({ tripId, amount, onClose }: { tripId: string; amount: number; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const waive = useSave<object>('POST', `/v1/trips/${tripId}/detention/waive`, [['trip-detention', tripId]], onClose);
  return (
    <Sheet
      open
      title="Waive detention"
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={waive.isPending} onClick={() => waive.mutate({ reason })}>Waive {formatRupees(amount)}</Button></>}
    >
      <div className="flex flex-col gap-4">
        <p className="text-[15px]">The detention of {formatRupees(amount)} will not go on this trip’s invoice. You can charge it again until the trip is invoiced.</p>
        <Field label="Reason" hint="Kept in the trip’s record." error={waive.errors.reason}>{(id, h) => <Input id={id} aria-describedby={h} value={reason} placeholder="For example: delay was our own" onChange={(x) => setReason(x.target.value)} />}</Field>
        {waive.error && !Object.keys(waive.errors).length ? <ErrorNote error={waive.error} /> : null}
      </div>
    </Sheet>
  );
}
