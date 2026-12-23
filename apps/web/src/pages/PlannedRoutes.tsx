import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Map as MlMap } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { getConfig } from '../lib/config';
import { useSave } from '../lib/form';
import { formatNumber } from '../lib/format';
import { ROUTE_COLOURS, drawRoutes } from '../lib/geo';
import { maplibregl } from '../lib/maplibre';
import { useSession } from '../lib/session';
import type { Geofence } from '../lib/types';
import { PlaceSearch, type PickedPlace } from '../components/PlaceSearch';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Status, Table, Td } from '../components/ui';

type LngLat = [number, number];
interface Place {
  name: string;
  position: LngLat;
}
export interface PlannedRoute {
  id: string;
  name: string;
  from: Place;
  to: Place;
  via: Place[];
  distanceKm: number;
  durationMinutes: number;
  roadLabel: string | null;
  corridorMetres: number;
  active: boolean;
  version: number;
  line?: LngLat[];
}
interface RouteOption {
  line: LngLat[];
  distanceKm: number;
  durationMinutes: number;
  roadLabel: string | null;
}

const CORRIDORS = [
  { metres: 500, label: '500 m', hint: 'City roads' },
  { metres: 1000, label: '1 km', hint: 'Most highway routes' },
  { metres: 2000, label: '2 km', hint: 'Allows short detours' },
  { metres: 5000, label: '5 km', hint: 'Only big departures' },
];

export const hoursAndMinutes = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
const corridorText = (m: number) => (m >= 1000 ? `${formatNumber(m / 1000)} km` : `${m} m`);
const shortName = (s: string) => s.split(',')[0]!.trim();

/** A small map showing routes; fits them into view whenever they change. */
function RouteMap({ routes, selected, onSelect, height = 380, label }: { routes: Array<{ line: LngLat[] }>; selected: number | null; onSelect?: (i: number) => void; height?: number; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const lastCount = useRef(-1);
  useEffect(() => {
    if (!el.current || map.current) return;
    const m = new maplibregl.Map({ container: el.current, style: getConfig().mapStyleUrl, center: [85.82, 20.3], zoom: 7, attributionControl: { compact: true } });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const fit = routes.length !== lastCount.current || routes.length === 1;
    lastCount.current = routes.length;
    drawRoutes(
      m,
      routes.map((r, i) => ({ id: String(i), line: r.line, colour: ROUTE_COLOURS[i % ROUTE_COLOURS.length]!, selected: selected === i })),
      fit,
    );
    if (!onSelect) return;
    const click = (e: maplibregl.MapLayerMouseEvent) => {
      const id = e.features?.[0]?.properties?.id;
      if (id != null) onSelect(Number(id));
    };
    const enter = () => (m.getCanvas().style.cursor = 'pointer');
    const leave = () => (m.getCanvas().style.cursor = '');
    m.on('click', 'route-line', click);
    m.on('mouseenter', 'route-line', enter);
    m.on('mouseleave', 'route-line', leave);
    return () => {
      m.off('click', 'route-line', click);
      m.off('mouseenter', 'route-line', enter);
      m.off('mouseleave', 'route-line', leave);
    };
  }, [routes, selected, onSelect]);
  return <div ref={el} style={{ height }} className="w-full border border-rule" role="img" aria-label={label} />;
}

export function PlannedRoutes() {
  const { can } = useSession();
  const editable = can('geofence:write');
  const [archived, setArchived] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['planned-routes', archived], queryFn: () => api<{ items: PlannedRoute[] }>(`/v1/planned-routes${archived ? '?include=archived' : ''}`) });
  const toggle = useSave<{ id: string; active: boolean }>('POST', (b) => `/v1/planned-routes/${b.id}/active`, [['planned-routes']]);
  const showing = list.data?.items.find((r) => r.id === shown);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Routes"
        description="The roads your trucks should take. Pick where a trip starts and ends, choose one of the routes shown on the map, and set it on the trip. You get an alert if the truck goes off it."
        actions={editable && !planning ? <Button onClick={() => setPlanning(true)}>Plan a route</Button> : undefined}
      />
      {planning ? <Planner onClose={() => setPlanning(false)} /> : null}
      <label className="flex items-center gap-2 text-[14px]">
        <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
        Show archived
      </label>
      {list.isLoading ? (
        <Loading />
      ) : list.error ? (
        <ErrorNote error={list.error} />
      ) : !list.data?.items.length ? (
        planning ? null : (
          <Empty title="No routes yet" action={editable ? <Button onClick={() => setPlanning(true)}>Plan the first route</Button> : undefined}>
            Start with the run your trucks make most often, for example from your depot to your biggest customer.
          </Empty>
        )
      ) : (
        <>
          <Table head={['Route', 'From and to', 'Distance', 'Alert when off by', 'Status', '']}>
            {list.data.items.map((r) => (
              <tr key={r.id} className={shown === r.id ? 'bg-route-tint/50' : undefined}>
                <Td className="font-medium">{r.name}</Td>
                <Td>
                  {shortName(r.from.name)} to {shortName(r.to.name)}
                  {r.via.length ? <span className="block text-[13px] text-muted">through {r.via.map((v) => shortName(v.name)).join(', ')}</span> : null}
                </Td>
                <Td className="whitespace-nowrap tabular-nums">
                  {formatNumber(r.distanceKm)} km<span className="block text-[13px] text-muted">about {hoursAndMinutes(r.durationMinutes)}</span>
                </Td>
                <Td className="tabular-nums">{corridorText(r.corridorMetres)}</Td>
                <Td>
                  <Status value={r.active ? 'ACTIVE' : 'ARCHIVED'} tone={r.active ? 'done' : 'neutral'} />
                </Td>
                <Td className="whitespace-nowrap text-right">
                  <Button variant="ghost" onClick={() => setShown(shown === r.id ? null : r.id)}>
                    {shown === r.id ? 'Hide map' : 'Show on map'}
                  </Button>
                  {editable ? (
                    <Button variant="ghost" busy={toggle.isPending && toggle.variables?.id === r.id} onClick={() => toggle.mutate({ id: r.id, active: !r.active })}>
                      {r.active ? 'Archive' : 'Restore'}
                    </Button>
                  ) : null}
                </Td>
              </tr>
            ))}
          </Table>
          {showing?.line ? <RouteMap routes={[{ line: showing.line }]} selected={0} label={`Map of ${showing.name}`} /> : null}
        </>
      )}
      <ErrorNote error={toggle.error} />
    </div>
  );
}

function Planner({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const fences = useQuery({ queryKey: ['geofences', false], queryFn: () => api<{ items: Geofence[] }>('/v1/geofences') });
  const saved: PickedPlace[] = (fences.data?.items ?? []).map((g) => ({ name: g.name, address: null, position: [g.lng, g.lat] }));
  const [from, setFrom] = useState<PickedPlace | null>(null);
  const [to, setTo] = useState<PickedPlace | null>(null);
  const [via, setVia] = useState<Array<PickedPlace | null>>([]);
  const [options, setOptions] = useState<RouteOption[] | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [corridor, setCorridor] = useState(1000);
  const [finding, setFinding] = useState(false);
  const [findError, setFindError] = useState<unknown>(null);
  const save = useSave<object, PlannedRoute>('POST', '/v1/planned-routes', [['planned-routes']], () => {
    void qc.invalidateQueries({ queryKey: ['planned-routes'] });
    onClose();
  });

  const stops = via.filter((v): v is PickedPlace => !!v);
  const nameFor = (o: RouteOption | undefined) => (from && to ? `${shortName(from.name)} to ${shortName(to.name)}${o?.roadLabel ? ` via ${o.roadLabel}` : ''}` : '');

  const find = async () => {
    if (!from || !to) return;
    setFinding(true);
    setFindError(null);
    setOptions(null);
    setChosen(null);
    try {
      const res = await api<{ items: RouteOption[] }>('/v1/geo/routes', { method: 'POST', body: { from: from.position, to: to.position, via: stops.map((s) => s.position) } });
      setOptions(res.items);
      if (res.items.length === 1) {
        setChosen(0);
        setName(nameFor(res.items[0]));
      }
    } catch (e) {
      setFindError(e);
    } finally {
      setFinding(false);
    }
  };
  const choose = (i: number) => {
    setChosen(i);
    setName((n) => (!n || options?.some((o) => n === nameFor(o)) ? nameFor(options?.[i]) : n));
  };
  const submit = () => {
    const o = chosen != null ? options?.[chosen] : undefined;
    if (!o || !from || !to) return;
    save.mutate({
      name,
      from: { name: from.name, position: from.position },
      to: { name: to.name, position: to.position },
      via: stops.map((s) => ({ name: s.name, position: s.position })),
      line: o.line,
      distanceKm: o.distanceKm,
      durationMinutes: o.durationMinutes,
      roadLabel: o.roadLabel,
      corridorMetres: corridor,
    });
  };

  return (
    <section aria-labelledby="planner-title" className="border border-rule bg-surface">
      <header className="flex items-center justify-between border-b border-rule px-5 py-3">
        <h2 id="planner-title" className="text-[17px] font-semibold">
          Plan a route
        </h2>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </header>
      <div className="grid gap-6 p-5 lg:grid-cols-[minmax(0,380px)_1fr]">
        <div className="flex flex-col gap-4">
          <Field label="From" hint="Where the truck starts: a depot, a factory or a town.">
            {(id, d) => <PlaceSearch id={id} describedBy={d} value={from} onPick={(p) => { setFrom(p); setOptions(null); }} saved={saved} placeholder="For example, Cuttack" />}
          </Field>
          {via.map((v, i) => (
            <div key={i} className="flex items-end gap-2">
              <div className="flex-1">
                <Field label={`Going through (${i + 1})`}>
                  {(id) => <PlaceSearch id={id} value={v} onPick={(p) => { setVia((xs) => xs.map((x, k) => (k === i ? p : x))); setOptions(null); }} saved={saved} placeholder="A town on the way" />}
                </Field>
              </div>
              <Button variant="ghost" onClick={() => { setVia((xs) => xs.filter((_, k) => k !== i)); setOptions(null); }}>
                Remove
              </Button>
            </div>
          ))}
          <Field label="To" hint="Where the goods are delivered.">
            {(id, d) => <PlaceSearch id={id} describedBy={d} value={to} onPick={(p) => { setTo(p); setOptions(null); }} saved={saved} placeholder="For example, Bhubaneswar" />}
          </Field>
          <div className="flex flex-wrap gap-2">
            {via.length < 3 ? (
              <Button variant="secondary" onClick={() => setVia((xs) => [...xs, null])}>
                Add a town on the way
              </Button>
            ) : null}
            <Button busy={finding} disabled={!from || !to || via.some((v) => !v)} onClick={() => void find()}>
              Show routes
            </Button>
          </div>
          <ErrorNote error={findError} />

          {options && !options.length ? <p className="text-[14px] text-muted">No road route was found between these places. Try a nearby town instead.</p> : null}
          {options?.length ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-[14px] font-medium">Choose the route the driver should follow</legend>
              {options.map((o, i) => (
                <label key={i} className={`flex cursor-pointer items-start gap-3 border px-3 py-2.5 ${chosen === i ? 'border-route bg-route-tint' : 'border-rule hover:bg-paper'}`}>
                  <input type="radio" name="route-option" className="mt-1.5" checked={chosen === i} onChange={() => choose(i)} />
                  <span className="mt-1.5 h-1.5 w-6 shrink-0 rounded-full" style={{ background: ROUTE_COLOURS[i % ROUTE_COLOURS.length] }} aria-hidden />
                  <span className="flex-1">
                    <span className="block text-[15px] font-medium">
                      {o.roadLabel ? `Via ${o.roadLabel}` : `Route ${i + 1}`}
                      {i === 0 && options.length > 1 ? <span className="ml-2 text-[13px] font-normal text-route">Fastest</span> : null}
                    </span>
                    <span className="block text-[14px] tabular-nums text-muted">
                      {formatNumber(o.distanceKm)} km, about {hoursAndMinutes(o.durationMinutes)}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}

          {chosen != null ? (
            <>
              <Field label="Name for this route" error={save.errors['name']}>
                {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}
              </Field>
              <Field label="Alert me when a truck goes off this route by more than">
                {(id) => (
                  <Select id={id} value={String(corridor)} onChange={(e) => setCorridor(Number(e.target.value))}>
                    {CORRIDORS.map((c) => (
                      <option key={c.metres} value={c.metres}>
                        {c.label}: {c.hint.toLowerCase()}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <ErrorNote error={save.error} />
              <div>
                <Button busy={save.isPending} disabled={name.trim().length < 2} onClick={submit}>
                  Save route
                </Button>
              </div>
            </>
          ) : null}
        </div>
        <div className="flex flex-col gap-2">
          <RouteMap routes={options ?? []} selected={chosen} onSelect={options ? choose : undefined} height={460} label="Map of the routes found" />
          <p className="text-[13px] text-muted">{options?.length ? 'Click a line on the map or a route on the left to choose it.' : 'Routes appear here once you choose where the trip starts and ends.'}</p>
        </div>
      </div>
    </section>
  );
}

/** "Route to follow" on a trip: pick one of the saved routes, see it on a map. */
export function TripRoute({ tripId, stops }: { tripId: string; stops: Array<{ kind: string; name: string }> }) {
  const { can } = useSession();
  const current = useQuery({ queryKey: ['trip-route', tripId], queryFn: () => api<{ plannedRouteId: string | null; locked: boolean; route: PlannedRoute | null }>(`/v1/trips/${tripId}/route`) });
  const routes = useQuery({ queryKey: ['planned-routes', false, 'names'], queryFn: () => api<{ items: PlannedRoute[] }>('/v1/planned-routes?line=none'), enabled: can('trip:write') });
  const [pick, setPick] = useState<string | null>(null);
  const set = useSave<{ plannedRouteId: string | null }>('POST', `/v1/trips/${tripId}/route`, [['trip-route', tripId]], () => setPick(null));
  if (current.isLoading) return null;
  if (current.error) return <ErrorNote error={current.error} />;
  const data = current.data!;
  const editable = can('trip:write') && !data.locked;
  // Saved routes whose ends match this trip's first pickup and last delivery come first.
  const first = stops.find((s) => s.kind === 'PICKUP')?.name.toLowerCase() ?? '';
  const last = [...stops].reverse().find((s) => s.kind === 'DELIVERY')?.name.toLowerCase() ?? '';
  const matches = (r: PlannedRoute) => Number(!!first && (first.includes(shortName(r.from.name).toLowerCase()) || shortName(r.from.name).toLowerCase().includes(first))) + Number(!!last && (last.includes(shortName(r.to.name).toLowerCase()) || shortName(r.to.name).toLowerCase().includes(last)));
  const options = [...(routes.data?.items ?? [])].sort((a, b) => matches(b) - matches(a) || a.name.localeCompare(b.name));
  const value = pick ?? data.plannedRouteId ?? '';

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`route-${tripId}`}>
      <h2 id={`route-${tripId}`} className="text-[20px] font-semibold">
        Route to follow
      </h2>
      {data.route ? (
        <p className="text-[15px]">
          <span className="font-medium">{data.route.name}</span>, {formatNumber(data.route.distanceKm)} km, about {hoursAndMinutes(data.route.durationMinutes)}.{' '}
          <span className="text-muted">You get an alert if the truck goes more than {corridorText(data.route.corridorMetres)} off it.</span>
        </p>
      ) : (
        <p className="text-[15px] text-muted">No route set. The truck is tracked, but nobody is told if it takes a different road.</p>
      )}
      {editable ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[260px] flex-1">
            <Field label={data.route ? 'Change the route' : 'Choose a route'} error={set.errors['plannedRouteId']}>
              {(id) => (
                <Select id={id} value={value} onChange={(e) => setPick(e.target.value)}>
                  <option value="">No route</option>
                  {options.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({formatNumber(r.distanceKm)} km){matches(r) === 2 ? ', matches this trip' : ''}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <Button busy={set.isPending} disabled={value === (data.plannedRouteId ?? '')} onClick={() => set.mutate({ plannedRouteId: value || null })}>
            Save route
          </Button>
          <Link to="/routes" className="pb-2 text-[14px] text-route hover:underline">
            Plan a new route
          </Link>
        </div>
      ) : null}
      <ErrorNote error={set.error} />
      {data.route?.line ? <RouteMap routes={[{ line: data.route.line }]} selected={0} height={260} label={`Map of ${data.route.name}`} /> : null}
    </section>
  );
}
