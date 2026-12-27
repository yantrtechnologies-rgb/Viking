import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { formatDateTime, formatNumber } from '../lib/format';
import { ErrorNote, Loading } from '../components/ui';

interface Waiting {
  place: 'LOADING' | 'UNLOADING';
  from: string;
  to: string;
  stageHours: number;
  gpsHours: number | null;
  places: string[];
  differenceHours: number | null;
  verdict: 'AGREES' | 'GPS_SHORTER' | 'GPS_LONGER' | 'NO_GPS';
}
interface Review {
  waiting: Waiting[];
  visits: Array<{ geofenceName: string; enteredAt: string; leftAt: string | null }>;
  distance: {
    billedKm: number | null;
    plannedKm: number | null;
    gpsKm: number | null;
    against: 'BILLED' | 'PLANNED' | null;
    differenceKm: number | null;
    verdict: 'AGREES' | 'GPS_SHORTER' | 'GPS_LONGER' | 'NOTHING_TO_COMPARE';
  };
}

const hours = (h: number) => `${formatNumber(h)} h`;

/** On a trip's page, for the office: GPS beside the waiting time and distance the trip is billed on. */
export function TripGpsReview({ tripId }: { tripId: string }) {
  const review = useQuery({ queryKey: ['trip-gps-review', tripId], queryFn: () => api<Review>(`/v1/trips/${tripId}/gps-review`) });
  const r = review.data;
  const d = r?.distance;
  const nothing = r && !r.waiting.length && d?.gpsKm == null;

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`gps-review-${tripId}`}>
      <h2 id={`gps-review-${tripId}`} className="text-[20px] font-semibold">
        GPS check before billing
      </h2>
      {review.isLoading ? (
        <Loading />
      ) : review.error ? (
        <ErrorNote error={review.error} />
      ) : !r || nothing ? (
        <p className="text-[15px] text-muted">Nothing to check yet. This fills in once the truck has waited at loading or unloading, or has GPS positions for the trip.</p>
      ) : (
        <>
          <p className="max-w-[68ch] text-[15px] text-ink-soft">
            Detention and freight are charged on the stage times and distances recorded on the trip. This sets the GPS record beside them so you can check before invoicing. It does not change any charge.
          </p>
          {r.waiting.length ? (
            <ul className="flex flex-col divide-y divide-rule-soft border-y border-rule-soft">
              {r.waiting.map((w) => (
                <li key={w.place} className="flex flex-col gap-1 py-3 text-[15px]">
                  <span className="font-medium">
                    {w.place === 'LOADING' ? 'Waiting at loading' : 'Waiting at unloading'}: {hours(w.stageHours)} by the stage times
                  </span>
                  <span className="text-[13px] text-muted">
                    {formatDateTime(w.from)} to {formatDateTime(w.to)}
                  </span>
                  {w.verdict === 'NO_GPS' ? (
                    <span className="text-muted">GPS cannot confirm this: the truck was not in any marked place during that time. Mark the site under Geofences to get this check on future trips.</span>
                  ) : w.verdict === 'AGREES' ? (
                    <span>
                      GPS agrees: the truck was at {w.places.join(' and ')} for {hours(w.gpsHours!)} of it.
                    </span>
                  ) : w.verdict === 'GPS_SHORTER' ? (
                    <span className="border-l-[3px] border-signal pl-3">
                      GPS shows less: the truck was at {w.places.join(' and ')} for only {hours(w.gpsHours!)}, {hours(Math.abs(w.differenceHours!))} short of the stage times. Check the stage times before charging detention.
                    </span>
                  ) : (
                    <span className="border-l-[3px] border-marigold pl-3">
                      GPS shows more: the truck was at {w.places.join(' and ')} for {hours(w.gpsHours!)}, {hours(w.differenceHours!)} longer than the stage times say.
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          {d && d.gpsKm != null ? (
            <dl className="grid grid-cols-2 gap-x-10 gap-y-3 sm:grid-cols-4">
              {(
                [
                  ['Distance by GPS', `${formatNumber(d.gpsKm)} km`],
                  ['Distance the freight is priced on', d.billedKm == null ? 'Not priced by the kilometre' : `${formatNumber(d.billedKm)} km`],
                  ['Planned route', d.plannedKm == null ? 'No route set' : `${formatNumber(d.plannedKm)} km`],
                  [
                    'Result',
                    d.verdict === 'NOTHING_TO_COMPARE'
                      ? d.against
                        ? 'Compared once the trip has unloaded'
                        : 'Nothing to compare with'
                      : d.verdict === 'AGREES'
                        ? `GPS agrees with the ${d.against === 'BILLED' ? 'priced' : 'planned'} distance`
                        : `GPS is ${formatNumber(Math.abs(d.differenceKm!))} km ${d.verdict === 'GPS_LONGER' ? 'more' : 'less'} than ${d.against === 'BILLED' ? 'priced' : 'planned'}`,
                  ],
                ] as Array<[string, string]>
              ).map(([k, v]) => (
                <div key={k}>
                  <dt className="text-[13px] text-muted">{k}</dt>
                  <dd className="text-[16px] font-medium tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </>
      )}
    </section>
  );
}
