import { useQuery } from '@tanstack/react-query';
import type { Map as MlMap, Marker } from 'maplibre-gl';
import { Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { getConfig } from '../lib/config';
import { drawRoutes } from '../lib/geo';
import { maplibregl } from '../lib/maplibre';
import { formatDateTime, formatNumber } from '../lib/format';
import { Button, ErrorNote, Loading } from '../components/ui';

export interface TrackPoint {
  ts: string;
  lat: number;
  lng: number;
  speed: number | null;
}
interface Journey {
  started: boolean;
  ongoing: boolean;
  reason?: string;
  vehicle: { id: string; registrationNo: string } | null;
  window?: { from: string; to: string; clipped: boolean };
  summary?: {
    from: string | null;
    to: string | null;
    distanceKm: number;
    drivingMinutes: number;
    stoppedMinutes: number;
    idleMinutes: number | null;
    silentMinutes: number;
    maxSpeedKmph: number | null;
    averageMovingKmph: number | null;
    stops: Array<{ from: string; to: string; minutes: number; lat: number; lng: number }>;
    pointsUsed: number;
    pointsDropped: number;
  };
  fuel?: { unit: 'LITRES' | 'PERCENT'; usedLitres: number | null; kmPerLitre: number | null; fills: number; filledLitres: number | null; drops: number } | null;
  track?: TrackPoint[];
  planned: { name: string; distanceKm: number; durationMinutes: number; line: Array<[number, number]> } | null;
  differenceKm?: number | null;
  eta?: { remainingKm: number; minutes: number; at: string } | null;
}

const ACTUAL = '#1e5b3f';
const PLANNED = '#2c5e9e';

const duration = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`);

/**
 * On a trip's page: what the truck did, from GPS. Figures for review, a map of the road taken
 * beside the planned one, and playback. Nothing here changes the trip or what is charged.
 */
export function TripJourney({ tripId }: { tripId: string }) {
  const journey = useQuery({ queryKey: ['trip-journey', tripId], queryFn: () => api<Journey>(`/v1/trips/${tripId}/journey`), refetchInterval: (q) => (q.state.data?.ongoing ? 120_000 : false) });
  const j = journey.data;
  const track = j?.track ?? [];
  const s = j?.summary;

  return (
    <section className="flex flex-col gap-4" aria-labelledby={`journey-${tripId}`}>
      <h2 id={`journey-${tripId}`} className="text-[20px] font-semibold">
        Journey from GPS
      </h2>
      {journey.isLoading ? (
        <Loading />
      ) : journey.error ? (
        <ErrorNote error={journey.error} />
      ) : !j?.started ? (
        <p className="text-[15px] text-muted">{j?.reason ?? 'Nothing to show yet'}. The journey is worked out from the truck&apos;s positions once it reaches the pickup point.</p>
      ) : !s || s.pointsUsed < 2 ? (
        <p className="text-[15px] text-muted">
          No GPS positions were received from {j.vehicle?.registrationNo} during this trip, so there is no distance or route to show.
        </p>
      ) : (
        <>
          <p className="max-w-[68ch] text-[15px] text-ink-soft">
            {j.ongoing ? 'So far, from' : 'From'} {formatDateTime(s.from!)} to {formatDateTime(s.to!)}, worked out from {formatNumber(s.pointsUsed)} positions. These figures are for checking; they do not change the trip or what is charged.
          </p>
          <dl className="grid grid-cols-2 gap-x-10 gap-y-4 sm:grid-cols-4">
            {(
              [
                ['Distance travelled', `${formatNumber(s.distanceKm)} km`],
                ['Driving', duration(s.drivingMinutes)],
                ['Standing', duration(s.stoppedMinutes)],
                ['Standing with engine on', s.idleMinutes === null ? 'Not reported by this source' : duration(s.idleMinutes)],
                ['Average speed while moving', s.averageMovingKmph === null ? 'Not known' : `${s.averageMovingKmph} km/h`],
                ['Highest speed', s.maxSpeedKmph === null ? 'Not reported' : `${s.maxSpeedKmph} km/h`],
                ...(j.fuel && j.fuel.usedLitres !== null
                  ? ([
                      ['Fuel used (tank sensor)', `${formatNumber(j.fuel.usedLitres)} L${j.fuel.fills ? `, ${formatNumber(j.fuel.filledLitres ?? 0)} L filled` : ''}`],
                      ['Mileage', j.fuel.kmPerLitre === null ? 'Too little driving to say' : `${j.fuel.kmPerLitre} km per litre`],
                    ] as Array<[string, string]>)
                  : []),
                ['Planned route', j.planned ? `${formatNumber(j.planned.distanceKm)} km` : 'No route set'],
                [
                  j.ongoing ? 'Still to go' : 'Against the plan',
                  j.ongoing
                    ? j.eta
                      ? `${formatNumber(j.eta.remainingKm)} km`
                      : 'Not known'
                    : j.differenceKm == null
                      ? 'No route to compare'
                      : j.differenceKm === 0
                        ? 'Same as planned'
                        : `${formatNumber(Math.abs(j.differenceKm))} km ${j.differenceKm > 0 ? 'more' : 'less'}`,
                ],
              ] as Array<[string, string]>
            ).map(([k, v]) => (
              <div key={k}>
                <dt className="text-[13px] text-muted">{k}</dt>
                <dd className="text-[17px] font-medium tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          {j.eta ? (
            <p className="border-l-[3px] border-transit pl-3 text-[15px]">
              Rough arrival: about {formatDateTime(j.eta.at)}, in {duration(j.eta.minutes)}. This assumes the truck keeps to the planned route at the speed it has been making, with no long stops.
            </p>
          ) : null}
          {s.silentMinutes > 0 ? (
            <p className="border-l-[3px] border-marigold pl-3 text-[15px]">
              GPS was silent for {duration(s.silentMinutes)} of this trip. Across those gaps only the straight line between positions is counted, so the real distance is at least what is shown.
            </p>
          ) : null}
          {j.window?.clipped ? <p className="text-[14px] text-muted">Only the last 10 days of this trip are read.</p> : null}

          <JourneyMap track={track} planned={j.planned} stops={s.stops} />

          {s.stops.length ? (
            <div>
              <h3 className="mb-1 text-[16px] font-semibold">Stops of 5 minutes or more</h3>
              <ol className="divide-y divide-rule-soft border-y border-rule text-[15px]">
                {s.stops.map((stop, i) => (
                  <li key={stop.from} className="flex items-baseline justify-between gap-4 py-2">
                    <span>
                      <span className="mr-2 inline-flex size-5 items-center justify-center rounded-full bg-ink text-[12px] font-semibold text-white">{i + 1}</span>
                      {formatDateTime(stop.from)}
                    </span>
                    <span className="tabular-nums text-muted">{duration(stop.minutes)}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
          {s.pointsDropped ? <p className="text-[13px] text-muted">{formatNumber(s.pointsDropped)} rough or impossible positions were left out.</p> : null}
        </>
      )}
    </section>
  );
}

export function JourneyMap({ track, planned, stops }: { track: TrackPoint[]; planned: Journey['planned']; stops: NonNullable<Journey['summary']>['stops'] }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const truck = useRef<Marker | null>(null);
  const [at, setAt] = useState(track.length - 1);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!el.current || map.current) return;
    const created = new maplibregl.Map({ container: el.current, style: getConfig().mapStyleUrl, center: [track[0]!.lng, track[0]!.lat], zoom: 8, attributionControl: { compact: true } });
    created.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.current = created;
    const pin = (label: string, lat: number, lng: number, className: string) => {
      const dot = document.createElement('span');
      dot.className = className;
      dot.textContent = label;
      new maplibregl.Marker({ element: dot }).setLngLat([lng, lat]).addTo(created);
    };
    stops.forEach((st, i) => pin(String(i + 1), st.lat, st.lng, 'flex size-5 items-center justify-center rounded-full bg-ink text-[11px] font-bold text-white shadow'));
    const dot = document.createElement('span');
    dot.className = 'block size-4 rounded-full border-[3px] border-white bg-marigold shadow';
    dot.setAttribute('aria-hidden', 'true');
    truck.current = new maplibregl.Marker({ element: dot }).setLngLat([track.at(-1)!.lng, track.at(-1)!.lat]).addTo(created);
    return () => {
      created.remove();
      map.current = null;
    };
    // The map is built once for a track; a refreshed track redraws its lines below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!map.current) return;
    drawRoutes(
      map.current,
      [
        ...(planned ? [{ id: 'planned', line: planned.line, colour: PLANNED }] : []),
        { id: 'actual', line: track.map((p) => [p.lng, p.lat] as [number, number]), colour: ACTUAL, selected: true },
      ],
      true,
    );
  }, [track, planned]);

  // A longer track that arrives while watching keeps the slider at the truck's latest point.
  useEffect(() => {
    if (!playing) setAt((i) => Math.min(Math.max(i, 0), track.length - 1));
  }, [track.length, playing]);

  useEffect(() => {
    const p = track[Math.min(at, track.length - 1)];
    if (p) truck.current?.setLngLat([p.lng, p.lat]);
  }, [at, track]);

  useEffect(() => {
    if (!playing) return;
    // The whole journey plays in about 30 seconds, whatever its length.
    const step = Math.max(1, Math.round(track.length / 300));
    const timer = setInterval(() => {
      setAt((i) => {
        if (i + step >= track.length - 1) {
          setPlaying(false);
          return track.length - 1;
        }
        return i + step;
      });
    }, 100);
    return () => clearInterval(timer);
  }, [playing, track.length]);

  const here = track[Math.min(at, track.length - 1)]!;
  const play = () => {
    if (at >= track.length - 1) setAt(0);
    setPlaying(true);
  };

  return (
    <div className="flex flex-col gap-2">
      <div ref={el} className="h-[380px] border border-rule" role="region" aria-label="Map of the road the truck took" />
      <p className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-[3px] w-5 rounded" style={{ background: ACTUAL }} aria-hidden /> Road taken
        </span>
        {planned ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-[3px] w-5 rounded" style={{ background: PLANNED }} aria-hidden /> Planned route ({planned.name})
          </span>
        ) : null}
        {stops.length ? <span>Numbered dots are stops</span> : null}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={() => (playing ? setPlaying(false) : play())} aria-label={playing ? 'Pause playback' : 'Play the journey'}>
          {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
          {playing ? 'Pause' : 'Play'}
        </Button>
        <label className="flex min-w-[220px] flex-1 items-center gap-3">
          <span className="sr-only">Point in the journey</span>
          <input
            type="range"
            min={0}
            max={track.length - 1}
            value={Math.min(at, track.length - 1)}
            onChange={(e) => {
              setPlaying(false);
              setAt(Number(e.target.value));
            }}
            className="w-full accent-[#1e5b3f]"
          />
        </label>
        <span className="text-[14px] tabular-nums" aria-live="off">
          {formatDateTime(here.ts)}
          <span className="text-muted">{here.speed != null ? `, ${Math.round(here.speed)} km/h` : ''}</span>
        </span>
      </div>
    </div>
  );
}
