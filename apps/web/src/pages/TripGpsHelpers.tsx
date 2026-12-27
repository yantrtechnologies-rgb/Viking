import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { useSave } from '../lib/form';
import { formatDateTime, humanize } from '../lib/format';
import { Button, ErrorNote, Input } from '../components/ui';

interface Suggestion {
  status: 'TRUCK_ARRIVED' | 'IN_TRANSIT' | 'ARRIVED';
  at: string;
  place: string;
  what: 'ARRIVED_AT' | 'LEFT';
  version: number;
}

/**
 * Offers the trip's next stage with the time GPS saw the truck arrive at, or leave, a marked
 * place. A person confirms it: the place may not be this trip's pickup or delivery point.
 */
export function StageSuggestion({ tripId, status }: { tripId: string; status: string }) {
  const q = useQuery({
    queryKey: ['trip-stage-suggestion', tripId, status],
    queryFn: () => api<{ suggestion: Suggestion | null }>(`/v1/trips/${tripId}/stage-suggestion`),
    refetchInterval: 120_000,
  });
  const [dismissed, setDismissed] = useState<string | null>(null);
  const move = useSave<object>('POST', `/v1/trips/${tripId}/status`, [['trip', tripId], ['trips'], ['vehicles'], ['trip-stage-suggestion', tripId]]);
  const s = q.data?.suggestion;
  if (!s || dismissed === s.at) return null;
  const stage = humanize(s.status).toLowerCase();
  return (
    <section className="flex flex-col gap-3 border-l-[3px] border-transit bg-transit-tint px-4 py-3" aria-label="Suggestion from GPS">
      <p className="text-[15px]">
        GPS shows the truck {s.what === 'LEFT' ? 'left' : 'arrived at'} <span className="font-medium">{s.place}</span> at {formatDateTime(s.at)}.{' '}
        {s.what === 'LEFT' ? 'If it has set off with the goods' : `If that is where this trip ${s.status === 'ARRIVED' ? 'delivers' : 'loads'}`}, you can mark the trip as {stage} at that time.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button busy={move.isPending} onClick={() => move.mutate({ status: s.status, version: s.version, happenedAt: s.at, note: `Time taken from GPS at ${s.place}` })}>
          Mark {stage} at {formatDateTime(s.at)}
        </Button>
        <Button variant="secondary" onClick={() => setDismissed(s.at)}>
          Not this trip&apos;s place
        </Button>
      </div>
      <ErrorNote error={move.error} />
    </section>
  );
}

/** datetime-local wants local time without a zone. */
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

/** Under a delivery stop: when the goods are expected, with a way to set or change it. */
export function ExpectedBy({ tripId, stopId, stopName, plannedAt, editable }: { tripId: string; stopId: string; stopName: string; plannedAt: string | null; editable: boolean }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(plannedAt ? toLocalInput(plannedAt) : '');
  const save = useSave<object>('PUT', `/v1/trips/${tripId}/stops/${stopId}/expected`, [['trip', tripId]], () => setEditing(false));
  if (!editing) {
    return (
      <p className="flex flex-wrap items-center gap-2 text-[14px] text-muted">
        {plannedAt ? `Expected by ${formatDateTime(plannedAt)}` : editable ? 'No expected time set' : null}
        {editable ? (
          <button type="button" className="text-route underline" onClick={() => setEditing(true)}>
            {plannedAt ? 'Change' : 'Set expected time'}
          </button>
        ) : null}
      </p>
    );
  }
  return (
    <form
      className="mt-1 flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ plannedAt: value ? new Date(value).toISOString() : null });
      }}
    >
      <Input aria-label={`Expected by, for ${stopName}`} type="datetime-local" className="w-auto" value={value} onChange={(e) => setValue(e.target.value)} />
      <Button type="submit" busy={save.isPending}>
        Save
      </Button>
      {plannedAt ? (
        <Button type="button" variant="ghost" onClick={() => save.mutate({ plannedAt: null })}>
          Clear
        </Button>
      ) : null}
      <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
        Cancel
      </Button>
      <ErrorNote error={save.error} />
    </form>
  );
}
