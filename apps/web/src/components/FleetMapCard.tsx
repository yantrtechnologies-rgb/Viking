import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight } from 'lucide-react';
import { MOTION_LABEL, MOTION_STATES, motionState, type MotionState } from '@viking/domain';
import { api } from '../lib/api';
import { getConfig } from '../lib/config';
import { maplibregl } from '../lib/maplibre';

interface Position {
  vehicleId: string;
  registrationNo: string;
  lat: number;
  lng: number;
  speed: number | null;
  ignition?: boolean | null;
  deviceTs: string;
}
interface PositionsResponse {
  items: Position[];
  unlocated: Array<{ id: string }>;
  summary?: { offlineMinutes: number };
}

/** The same colour for each state as on the Live fleet page. */
const DOT: Record<MotionState, string> = { MOVING: '#1e5b3f', IDLING: '#e3a21a', PARKED: '#2c5e9e', OFFLINE: '#8b93a1' };
const DOT_CLASS: Record<MotionState, string> = { MOVING: 'bg-route', IDLING: 'bg-marigold', PARKED: 'bg-transit', OFFLINE: 'bg-[#8b93a1]' };

/**
 * Every truck on a small live map, on the overview. It refreshes on its own; a truck's dot
 * names it when pressed. The full map, with trails and filters, is one press away.
 */
export function FleetMapCard() {
  const positions = useQuery({ queryKey: ['positions'], queryFn: () => api<PositionsResponse>('/v1/tracking/positions'), refetchInterval: 30_000 });
  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef(new Map<string, { marker: maplibregl.Marker; el: HTMLButtonElement }>());
  const fitted = useRef(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const offline = positions.data?.summary?.offlineMinutes;
  const trucks = useMemo(() => (positions.data?.items ?? []).map((p) => ({ ...p, motion: motionState(p, offline, now) })), [positions.data, offline, now]);
  const count = (m: MotionState) => trucks.filter((t) => t.motion === m).length;
  const unlocated = positions.data?.unlocated.length ?? 0;

  useEffect(() => {
    if (!mapEl.current || map.current) return;
    const created = new maplibregl.Map({
      container: mapEl.current,
      style: getConfig().mapStyleUrl,
      center: [85.82, 20.3],
      zoom: 5.5,
      attributionControl: { compact: true },
      // The page scrolls past this map: zooming needs Ctrl or two fingers, so it never traps a scroll.
      cooperativeGestures: true,
    });
    created.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.current = created;
    // The card takes its width from the page grid after the map is made: redraw to fit it.
    const watch = new ResizeObserver(() => created.resize());
    watch.observe(mapEl.current);
    const held = markers.current;
    return () => {
      watch.disconnect();
      held.clear();
      created.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const seen = new Set<string>();
    for (const t of trucks) {
      seen.add(t.vehicleId);
      let held = markers.current.get(t.vehicleId);
      if (!held) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'fleet-dot';
        const popup = new maplibregl.Popup({ offset: 14, closeButton: false });
        const marker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([t.lng, t.lat]).setPopup(popup).addTo(m);
        held = { marker, el };
        markers.current.set(t.vehicleId, held);
      }
      held.marker.setLngLat([t.lng, t.lat]);
      held.el.style.setProperty('--dot', DOT[t.motion]);
      held.el.dataset.moving = String(t.motion === 'MOVING');
      const speed = t.motion === 'MOVING' && t.speed ? `, ${Math.round(t.speed)} km/h` : '';
      held.el.setAttribute('aria-label', `${t.registrationNo}, ${MOTION_LABEL[t.motion]}${speed}`);
      const body = document.createElement('div');
      body.className = 'text-[14px] leading-snug';
      const reg = document.createElement('strong');
      reg.textContent = t.registrationNo;
      const state = document.createElement('div');
      state.textContent = `${MOTION_LABEL[t.motion]}${speed}`;
      body.append(reg, state);
      held.marker.getPopup()?.setDOMContent(body);
    }
    for (const [id, held] of markers.current) {
      if (seen.has(id)) continue;
      held.marker.remove();
      markers.current.delete(id);
    }
    // Frame the trucks when they first arrive, and again only if their number changes.
    if (trucks.length && fitted.current !== trucks.length) {
      fitted.current = trucks.length;
      const b = new maplibregl.LngLatBounds();
      for (const t of trucks) b.extend([t.lng, t.lat]);
      m.fitBounds(b, { padding: 48, maxZoom: 11, duration: 0 });
    }
  }, [trucks]);

  return (
    <section aria-labelledby="fleet-map-heading" className="flex flex-col overflow-hidden rounded-[10px] border border-rule bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-4">
        <div>
          <h2 id="fleet-map-heading" className="text-[18px] font-semibold">
            Live fleet
          </h2>
          <p className="mt-0.5 flex items-center gap-2 text-[14px] text-muted">
            <span className="fleet-live" aria-hidden />
            {positions.error ? 'Positions could not be loaded. Trying again.' : 'Refreshes every 30 seconds'}
          </p>
        </div>
        <Link to="/map" className="inline-flex items-center gap-1 text-[15px] font-medium text-route hover:underline">
          Open the full map
          <ArrowUpRight aria-hidden size={18} />
        </Link>
      </div>
      <div ref={mapEl} className="h-[300px] w-full border-y border-rule sm:h-[380px]" />
      <ul className="flex flex-wrap gap-x-6 gap-y-2 px-5 py-3.5 text-[14px]">
        {MOTION_STATES.map((s) => (
          <li key={s} className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${DOT_CLASS[s]}`} aria-hidden />
            <span className="font-semibold tabular-nums">{count(s)}</span>
            <span className="text-muted">{MOTION_LABEL[s]}</span>
          </li>
        ))}
        {unlocated ? (
          <li className="text-muted">
            <span className="font-semibold tabular-nums text-ink">{unlocated}</span> with no position yet
          </li>
        ) : null}
      </ul>
    </section>
  );
}
