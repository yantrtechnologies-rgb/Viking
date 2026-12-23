/**
 * The page a customer opens from a tracking link: no account, read-only, one consignment.
 * Loaded on its own (see main.tsx), so it never touches sign-in.
 */
import { useEffect, useRef, useState } from 'react';
import type { PublicStage } from '@viking/domain';
import { getConfig } from '../lib/config';
import { formatDateTime, formatNumber } from '../lib/format';
import { Plate } from '../components/ui';

interface TrackView {
  transporter: string;
  tripNo: string;
  consignor: string | null;
  stage: PublicStage;
  truck: string | null;
  stops: Array<{ kind: 'PICKUP' | 'DELIVERY' | 'WAYPOINT'; name: string; plannedAt: string | null; arrivedAt: string | null; departedAt: string | null; goods: Goods[] }>;
  goods: Goods[];
  deliveredAt: string | null;
  position: { lat: number; lng: number; at: string; speedKmph: number | null } | null;
  expiresAt: string;
}
interface Goods {
  description: string;
  quantity: number;
  uom: string;
}

const STAGES: Array<[PublicStage, string]> = [
  ['TRUCK_ASSIGNED', 'Truck assigned'],
  ['LOADING', 'Loading'],
  ['ON_THE_WAY', 'On the way'],
  ['AT_DELIVERY', 'At the delivery point'],
  ['DELIVERED', 'Delivered'],
];
const HEADLINE: Record<PublicStage, string> = {
  PLANNED: 'Booked; a truck is being arranged',
  TRUCK_ASSIGNED: 'Truck assigned',
  LOADING: 'Being loaded',
  ON_THE_WAY: 'On the way',
  AT_DELIVERY: 'At the delivery point',
  DELIVERED: 'Delivered',
  CANCELLED: 'This consignment was cancelled',
};
const UOM: Record<string, string> = { NOS: 'pieces', TONNE: 'tonnes', KG: 'kg', BAG: 'bags', BOX: 'boxes', LITRE: 'litres' };

function minutesAgo(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (m < 2) return 'just now';
  if (m < 60) return `${m} minutes ago`;
  const h = Math.floor(m / 60);
  return `${h} ${h === 1 ? 'hour' : 'hours'} ago`;
}

export function TrackPage({ token }: { token: string }) {
  const [view, setView] = useState<TrackView | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    document.title = 'Consignment tracking';
    let stop = false;
    const load = async () => {
      try {
        const res = await fetch(`${getConfig().apiUrl}/public/track/${encodeURIComponent(token)}`, { cache: 'no-store' });
        const body = await res.json().catch(() => ({}));
        if (stop) return;
        if (!res.ok) {
          setGone(body.message ?? 'This tracking link cannot be opened.');
          return;
        }
        setView(body as TrackView);
        setOffline(false);
      } catch {
        if (!stop) setOffline(true);
      }
    };
    void load();
    const timer = setInterval(load, 60_000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [token]);

  if (gone) {
    return (
      <main className="mx-auto flex min-h-screen max-w-[560px] flex-col justify-center gap-3 px-6">
        <h1 className="text-[24px] font-semibold">Tracking link not available</h1>
        <p className="text-[16px] text-ink-soft">{gone}</p>
      </main>
    );
  }
  if (!view) {
    return (
      <main className="mx-auto max-w-[560px] px-6 py-16 text-[16px] text-muted" aria-busy="true">
        {offline ? 'No connection. Trying again in a minute.' : 'Opening consignment'}
      </main>
    );
  }

  const reached = STAGES.findIndex(([s]) => s === view.stage);
  return (
    <main className="mx-auto flex max-w-[640px] flex-col gap-7 px-5 pb-12 pt-8">
      <header className="flex flex-col gap-1">
        <p className="text-[14px] text-muted">{view.transporter}</p>
        <h1 className="text-[28px] font-semibold leading-tight">{HEADLINE[view.stage]}</h1>
        <p className="text-[15px] text-ink-soft">
          Consignment {view.tripNo}
          {view.consignor ? ` for ${view.consignor}` : ''}
          {view.deliveredAt ? `, delivered ${formatDateTime(view.deliveredAt)}` : ''}
        </p>
      </header>

      {view.stage !== 'CANCELLED' && view.stage !== 'PLANNED' ? (
        <ol className="grid grid-cols-5 gap-1" aria-label="Progress">
          {STAGES.map(([s, label], i) => (
            <li key={s} className="flex flex-col gap-1.5" aria-current={i === reached ? 'step' : undefined}>
              <span className={`h-1.5 rounded-full ${i <= reached ? 'bg-route' : 'bg-rule'}`} />
              <span className={`text-[12px] leading-tight ${i === reached ? 'font-semibold text-ink' : 'text-muted'}`}>{label}</span>
            </li>
          ))}
        </ol>
      ) : null}

      {view.truck ? (
        <div className="flex items-center gap-3">
          <Plate reg={view.truck} />
          {view.position ? (
            <span className="text-[14px] text-ink-soft">
              Last seen {minutesAgo(view.position.at)}
              {view.position.speedKmph != null && view.position.speedKmph > 3 ? `, moving at ${Math.round(view.position.speedKmph)} km/h` : ''}
            </span>
          ) : null}
        </div>
      ) : null}

      {view.position ? <TruckMap lat={view.position.lat} lng={view.position.lng} /> : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-[18px] font-semibold">Route</h2>
        <ol className="flex flex-col">
          {view.stops.map((s, i) => {
            // Stop times come from the driver app and geofences; when they are missing, the stage still tells
            // a single-pickup, single-drop trip's story.
            const pickedUp = ['ON_THE_WAY', 'AT_DELIVERY', 'DELIVERED'].includes(view.stage);
            const single = view.stops.filter((x) => x.kind === s.kind).length === 1;
            const done = !!s.departedAt || (s.kind === 'PICKUP' && single && pickedUp) || (s.kind === 'DELIVERY' && single && view.stage === 'DELIVERED');
            return (
              <li key={i} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <span className={`mt-1.5 size-3 rounded-full border-2 ${done ? 'border-route bg-route' : s.arrivedAt ? 'border-route bg-white' : 'border-rule bg-white'}`} />
                  {i < view.stops.length - 1 ? <span className="w-0.5 flex-1 bg-rule" /> : null}
                </div>
                <div className="flex flex-col pb-5">
                  <span className="text-[16px] font-medium">{s.name}</span>
                  <span className="text-[13px] text-muted">
                    {s.kind === 'PICKUP' ? 'Pickup' : s.kind === 'DELIVERY' ? 'Delivery' : 'On the way'}
                    {s.arrivedAt ? `, reached ${formatDateTime(s.arrivedAt)}` : s.plannedAt ? `, expected ${formatDateTime(s.plannedAt)}` : ''}
                    {s.departedAt ? `, left ${formatDateTime(s.departedAt)}` : ''}
                  </span>
                  {s.kind === 'DELIVERY' && s.goods.length && view.stops.filter((x) => x.kind === 'DELIVERY').length > 1 ? (
                    <span className="text-[13px] text-ink-soft">{s.goods.map((g) => `${g.description}, ${formatNumber(g.quantity)} ${UOM[g.uom] ?? g.uom.toLowerCase()}`).join('; ')}</span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {view.goods.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-[18px] font-semibold">Goods</h2>
          <ul className="flex flex-col gap-1 text-[15px]">
            {view.goods.map((g, i) => (
              <li key={i}>
                {g.description}: {formatNumber(g.quantity)} {UOM[g.uom] ?? g.uom.toLowerCase()}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <footer className="border-t border-rule pt-4 text-[13px] text-muted">
        This page updates every minute. The link works until {formatDateTime(view.expiresAt)}. The truck's position is shown only while it carries your goods.
      </footer>
    </main>
  );
}

function TruckMap({ lat, lng }: { lat: number; lng: number }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<{ marker: { setLngLat: (p: [number, number]) => unknown }; map: { easeTo: (o: object) => void; remove: () => void } } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void import('../lib/maplibre').then(({ maplibregl }) => {
      if (cancelled || !box.current) return;
      const m = new maplibregl.Map({ container: box.current, style: getConfig().mapStyleUrl, center: [lng, lat], zoom: 9, attributionControl: { compact: true } });
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
      const marker = new maplibregl.Marker({ color: '#1f6f4a' }).setLngLat([lng, lat]).addTo(m);
      map.current = { marker, map: m };
    });
    return () => {
      cancelled = true;
      map.current?.map.remove();
      map.current = null;
    };
    // The map is created once; later positions move the marker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    map.current?.marker.setLngLat([lng, lat]);
    map.current?.map.easeTo({ center: [lng, lat] });
  }, [lat, lng]);

  return (
    <div className="flex flex-col gap-1">
      <div ref={box} className="h-[280px] w-full border border-rule" role="img" aria-label="Map showing where the truck is" />
      <a className="text-[14px] text-route underline" href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer">
        Open in Google Maps
      </a>
    </div>
  );
}
