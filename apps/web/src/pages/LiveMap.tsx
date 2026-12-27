import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Map as MlMap, Marker } from 'maplibre-gl';
import { drawGeofences } from '../lib/geo';
import { maplibregl } from '../lib/maplibre';
import type { Geofence } from '../lib/types';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { freshness, MOTION_LABEL, MOTION_STATES, motionState, type Freshness, type MotionState } from '@viking/domain';
import { api, currentToken } from '../lib/api';
import { getConfig } from '../lib/config';
import { formatDateTime, formatNumber, humanize } from '../lib/format';
import { ErrorNote, Loading, PageHeader, Plate, cn } from '../components/ui';

interface Position {
  vehicleId: string;
  registrationNo: string;
  vehicleType: string;
  status: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
  deviceTs: string;
  receivedAt: string;
  source: 'DEVICE' | 'PHONE' | 'SIMULATED';
  freshness: Freshness;
  lowAccuracy: boolean;
  /** Null when the source does not report it. */
  ignition?: boolean | null;
  telemetry?: Telemetry;
}

/** The last value known for each; null means this truck's source has never supplied it. */
interface Telemetry {
  odometerKm: number | null;
  fuelLevelPct: number | null;
  fuelLitres: number | null;
  engineRpm: number | null;
  engineTempC: number | null;
  batteryVolts: number | null;
  engineHours: number | null;
  faultCodes: string[] | null;
  at: string | null;
}

interface PositionsResponse {
  items: Position[];
  unlocated: Array<{ id: string; registrationNo: string; status: string }>;
  summary?: { offlineMinutes: number };
}

type Filter = MotionState | 'ALL' | 'NO_POSITION';

/** One colour per state, used for the count tiles, the list and the markers. */
const motionDot: Record<MotionState, string> = { MOVING: 'bg-route', IDLING: 'bg-marigold', PARKED: 'bg-transit', OFFLINE: 'bg-[#8b93a1]' };
const motionEdge: Record<MotionState, string> = { MOVING: 'border-route', IDLING: 'border-marigold', PARKED: 'border-transit', OFFLINE: 'border-[#8b93a1]' };

/** The telemetry rows of the side panel: only values the source really sent. */
function telemetryRows(t: Telemetry | undefined): Array<[string, string]> {
  if (!t) return [];
  const rows: Array<[string, string]> = [];
  if (t.odometerKm != null) rows.push(['Odometer', `${formatNumber(Math.round(t.odometerKm))} km`]);
  if (t.fuelLevelPct != null) rows.push(['Fuel level', `${Math.round(t.fuelLevelPct)}% of the tank`]);
  if (t.fuelLitres != null) rows.push(['Fuel in tank', `${formatNumber(Math.round(t.fuelLitres))} litres`]);
  if (t.engineRpm != null) rows.push(['Engine speed', `${formatNumber(Math.round(t.engineRpm))} rpm`]);
  if (t.engineTempC != null) rows.push(['Engine temperature', `${Math.round(t.engineTempC)} °C`]);
  if (t.batteryVolts != null) rows.push(['Battery', `${t.batteryVolts.toFixed(1)} V`]);
  if (t.engineHours != null) rows.push(['Engine hours', `${formatNumber(Math.round(t.engineHours))} h`]);
  if (t.faultCodes?.length) rows.push(['Fault codes', t.faultCodes.join(', ')]);
  return rows;
}

const freshnessText: Record<Freshness, string> = {
  live: 'Live',
  delayed: 'Delayed',
  stale: 'Last known',
};

const freshnessClass: Record<Freshness, string> = {
  live: 'bg-route text-white',
  delayed: 'bg-marigold text-ink',
  stale: 'bg-[#8b93a1] text-white',
};

function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172_800) return `${Math.round(s / 3600)} h ago`;
  return formatDateTime(iso);
}

/** Keeps a WebSocket open to receive position changes; reconnects with backoff. */
function useLivePositions(onPositions: (items: Array<Omit<Position, 'registrationNo' | 'vehicleType' | 'status' | 'freshness' | 'lowAccuracy'>>) => void) {
  const [connected, setConnected] = useState(false);
  const handler = useRef(onPositions);
  handler.current = onPositions;
  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const open = async () => {
      const token = await currentToken();
      if (!token || closed || !getConfig().wsUrl) return;
      ws = new WebSocket(`${getConfig().wsUrl}?token=${encodeURIComponent(token)}`);
      ws.onopen = () => {
        attempt = 0;
        setConnected(true);
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data as string);
          if (msg.type === 'positions') handler.current(msg.items);
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (closed) return;
        attempt++;
        timer = setTimeout(open, Math.min(30_000, 1000 * 2 ** attempt));
      };
    };
    void open();
    return () => {
      closed = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, []);
  return connected;
}

export function LiveMap() {
  const qc = useQueryClient();
  const positions = useQuery({
    queryKey: ['positions'],
    queryFn: () => api<PositionsResponse>('/v1/tracking/positions'),
    refetchInterval: getConfig().wsUrl ? 120_000 : 20_000, // safety net if the live connection drops
  });
  // Vendor logins cannot read geofences; the map simply shows none for them.
  const geofences = useQuery({ queryKey: ['geofences', false], queryFn: () => api<{ items: Geofence[] }>('/v1/geofences'), retry: false });
  const [now, setNow] = useState(Date.now());
  const [selected, setSelected] = useState<string | null>(null);
  const [show, setShow] = useState<Filter>('ALL');
  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const markers = useRef(new Map<string, Marker>());
  const fitted = useRef(false);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const connected = useLivePositions((updates) => {
    qc.setQueryData<PositionsResponse>(['positions'], (old) => {
      if (!old) return old;
      const items = old.items.map((p) => {
        const u = updates.find((x) => x.vehicleId === p.vehicleId);
        return u && u.deviceTs > p.deviceTs ? { ...p, ...u, freshness: freshness(u.deviceTs), lowAccuracy: (u.accuracy ?? 0) > 200 } : p;
      });
      const known = new Set(items.map((p) => p.vehicleId));
      // A vehicle reporting for the first time: refresh to get its details.
      if (updates.some((u) => !known.has(u.vehicleId))) void qc.invalidateQueries({ queryKey: ['positions'] });
      return { ...old, items };
    });
  });

  const offlineMinutes = positions.data?.summary?.offlineMinutes;
  const all = useMemo(
    () => (positions.data?.items ?? []).map((p) => ({ ...p, freshness: freshness(p.deviceTs, now), motion: motionState(p, offlineMinutes, now) })),
    [positions.data, now, offlineMinutes],
  );
  // Retired trucks keep their last position on the map but are left out of the counts.
  const counted = all.filter((p) => p.status !== 'INACTIVE');
  const unlocated = positions.data?.unlocated ?? [];
  const count = (f: Filter) => (f === 'ALL' ? counted.length + unlocated.length : f === 'NO_POSITION' ? unlocated.length : counted.filter((p) => p.motion === f).length);
  const items = useMemo(() => (show === 'ALL' ? all : show === 'NO_POSITION' ? [] : all.filter((p) => p.motion === show)), [all, show]);

  // Create the map once.
  useEffect(() => {
    if (!mapEl.current || map.current) return;
    const created = new maplibregl.Map({
      container: mapEl.current,
      style: getConfig().mapStyleUrl,
      center: [85.82, 20.3], // Odisha until vehicles report
      zoom: 6,
      attributionControl: { compact: true },
    });
    created.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.current = created;
    return () => {
      map.current?.remove();
      map.current = null;
      markers.current.clear();
    };
  }, []);

  useEffect(() => {
    if (map.current && geofences.data) drawGeofences(map.current, geofences.data.items);
  }, [geofences.data]);

  // Move markers in place as positions change; never reload the map.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const seen = new Set<string>();
    for (const p of items) {
      seen.add(p.vehicleId);
      let marker: Marker | undefined = markers.current.get(p.vehicleId);
      if (!marker) {
        const button = document.createElement('button');
        button.type = 'button';
        button.addEventListener('click', () => setSelected(p.vehicleId));
        const created: Marker = new maplibregl.Marker({ element: button, anchor: 'bottom' }).setLngLat([p.lng, p.lat]).addTo(m);
        markers.current.set(p.vehicleId, created);
        marker = created;
      }
      const el = marker.getElement();
      // The thick lower edge says what the truck is doing; the fill still says how old the position is.
      el.className = cn(
        'viking-marker flex items-center gap-1 rounded-[3px] border-[1.5px] border-b-[4px] px-1.5 py-0.5 font-plate text-[12px] font-bold leading-none shadow',
        motionEdge[p.motion],
        p.freshness === 'live' ? 'bg-white text-ink' : p.freshness === 'delayed' ? 'bg-marigold-tint text-ink' : 'bg-[#e4e7ec] text-[#5d6573]',
        selected === p.vehicleId && 'ring-2 ring-marigold',
      );
      el.replaceChildren();
      if (p.motion === 'MOVING' && p.heading != null) {
        // An arrow pointing the way the truck is heading (0 = north).
        const arrow = document.createElement('span');
        arrow.textContent = '\u25B2';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.style.display = 'inline-block';
        arrow.style.fontSize = '9px';
        arrow.style.transform = `rotate(${Math.round(p.heading)}deg)`;
        el.append(arrow);
      }
      el.append(p.registrationNo);
      el.setAttribute('aria-label', `${p.registrationNo}, ${MOTION_LABEL[p.motion]}, ${freshnessText[p.freshness]}`);
      marker.setLngLat([p.lng, p.lat]);
    }
    for (const [id, marker] of markers.current) {
      if (!seen.has(id)) {
        marker.remove();
        markers.current.delete(id);
      }
    }
    if (!fitted.current && items.length) {
      fitted.current = true;
      const b = new maplibregl.LngLatBounds();
      items.forEach((p) => b.extend([p.lng, p.lat]));
      m.fitBounds(b, { padding: 80, maxZoom: 12, duration: 0 });
    }
  }, [items, selected]);

  const focus = (p: Position) => {
    setSelected(p.vehicleId);
    map.current?.flyTo({ center: [p.lng, p.lat], zoom: Math.max(map.current.getZoom(), 11) });
  };

  const sel = items.find((p) => p.vehicleId === selected);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Live fleet"
        description="Where every truck is and what it is doing. Positions older than 2 minutes are marked as delayed or last known, never shown as live."
        actions={
          <span className={cn('inline-flex items-center gap-2 text-[14px]', connected ? 'text-route' : 'text-muted')} role="status">
            <span className={cn('size-2 rounded-full', connected ? 'bg-route' : 'bg-[#8b93a1]')} aria-hidden />
            {connected ? 'Receiving updates' : getConfig().wsUrl ? 'Reconnecting' : 'Updating every 20 seconds'}
          </span>
        }
      />
      {positions.error ? <ErrorNote error={positions.error} /> : null}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Show trucks that are">
        {(['ALL', ...MOTION_STATES, 'NO_POSITION'] as const).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={show === f}
            onClick={() => setShow(f)}
            className={cn(
              'flex min-w-[112px] flex-col rounded-md border px-3 py-2 text-left',
              show === f ? 'border-ink bg-ink text-white' : 'border-rule bg-surface text-ink hover:bg-paper',
            )}
          >
            <span className="font-plate text-[22px] font-bold leading-none tabular-nums">{count(f)}</span>
            <span className="mt-1 flex items-center gap-1.5 text-[13px]">
              {f !== 'ALL' && f !== 'NO_POSITION' ? <span className={cn('size-2 rounded-full', motionDot[f])} aria-hidden /> : null}
              {f === 'ALL' ? 'All trucks' : f === 'NO_POSITION' ? 'No position yet' : MOTION_LABEL[f]}
            </span>
          </button>
        ))}
      </div>
      {offlineMinutes ? (
        <p className="-mt-2 text-[13px] text-muted">
          A truck counts as offline after {offlineMinutes} minutes without a position. Idling needs a source that reports ignition; without it a standing truck is shown as parked.
        </p>
      ) : null}
      <div className="grid min-h-[560px] gap-0 border border-rule bg-surface lg:grid-cols-[1fr_320px]">
        <div ref={mapEl} className="h-[560px] lg:h-[calc(100dvh-230px)]" role="region" aria-label="Map of vehicles" />
        <aside className="flex max-h-[calc(100dvh-230px)] flex-col overflow-y-auto border-t border-rule lg:border-l lg:border-t-0">
          {positions.isLoading ? (
            <div className="px-4">
              <Loading />
            </div>
          ) : null}
          {sel ? (
            <div className="border-b border-rule bg-paper/60 px-4 py-4">
              <Plate reg={sel.registrationNo} />
              <p className="mt-2 text-[15px]">
                <span className={cn('mr-2 rounded px-1.5 py-0.5 text-[12px] font-medium', freshnessClass[sel.freshness])}>{freshnessText[sel.freshness]}</span>
                {ago(sel.deviceTs, now)}
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-y-2 text-[14px]">
                <dt className="text-muted">Doing</dt>
                <dd className="flex items-center gap-1.5">
                  <span className={cn('size-2 rounded-full', motionDot[sel.motion])} aria-hidden />
                  {MOTION_LABEL[sel.motion]}
                </dd>
                <dt className="text-muted">Ignition</dt>
                <dd>{sel.ignition == null ? 'Not reported' : sel.ignition ? 'On' : 'Off'}</dd>
                <dt className="text-muted">Speed</dt>
                <dd>{sel.speed != null ? `${formatNumber(Math.round(sel.speed))} km/h` : 'Not reported'}</dd>
                <dt className="text-muted">Accuracy</dt>
                <dd>{sel.accuracy != null ? `${Math.round(sel.accuracy)} m${sel.lowAccuracy ? ', rough fix' : ''}` : 'Not reported'}</dd>
                <dt className="text-muted">Status</dt>
                <dd>{humanize(sel.status)}</dd>
                <dt className="text-muted">Source</dt>
                <dd>{sel.source === 'DEVICE' ? 'GPS tracker' : sel.source === 'SIMULATED' ? <span className="rounded bg-marigold-tint px-1.5 py-0.5 font-medium text-[#8a5a00]">Simulated, not a real position</span> : 'Driver phone'}</dd>
              </dl>
              {telemetryRows(sel.telemetry).length ? (
                <dl className="mt-3 grid grid-cols-2 gap-y-2 border-t border-rule-soft pt-3 text-[14px]">
                  {telemetryRows(sel.telemetry).map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-muted">{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                  {sel.telemetry?.at ? <p className="col-span-2 text-[13px] text-muted">Vehicle data as of {ago(sel.telemetry.at, now)}</p> : null}
                </dl>
              ) : (
                <p className="mt-3 border-t border-rule-soft pt-3 text-[13px] text-muted">
                  Odometer, fuel and engine data are not supplied by this truck&apos;s source.
                </p>
              )}
              <Link to={`/vehicles/${sel.vehicleId}`} className="mt-3 inline-block text-[14px] text-route hover:underline">
                Open vehicle
              </Link>
            </div>
          ) : null}
          <ul className="divide-y divide-rule-soft">
            {items
              .slice()
              .sort((a, b) => a.registrationNo.localeCompare(b.registrationNo))
              .map((p) => (
                <li key={p.vehicleId}>
                  <button
                    type="button"
                    onClick={() => focus(p)}
                    className={cn('flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-paper', selected === p.vehicleId && 'bg-paper')}
                  >
                    <span className="flex items-center gap-2">
                      <span className={cn('size-2.5 shrink-0 rounded-full', motionDot[p.motion])} title={MOTION_LABEL[p.motion]} aria-hidden />
                      <Plate reg={p.registrationNo} size="sm" />
                    </span>
                    <span className="text-right text-[13px]">
                      <span className={cn('rounded px-1.5 py-0.5 font-medium', freshnessClass[p.freshness])}>{freshnessText[p.freshness]}</span>
                      <span className="mt-0.5 block text-muted">
                        {MOTION_LABEL[p.motion]}, {ago(p.deviceTs, now)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
          </ul>
          {(show === 'ALL' || show === 'NO_POSITION') && positions.data?.unlocated.length ? (
            <div className="border-t border-rule px-4 py-3">
              <p className="text-[14px] font-medium">No position yet</p>
              <p className="mb-2 text-[13px] text-muted">Register a GPS tracker on the vehicle&apos;s page, or add a GPS connection.</p>
              <ul className="flex flex-wrap gap-1.5">
                {positions.data.unlocated.map((v) => (
                  <li key={v.id}>
                    <Link to={`/vehicles/${v.id}`}>
                      <Plate reg={v.registrationNo} size="sm" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
