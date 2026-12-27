import { useQuery } from '@tanstack/react-query';
import type { Map as MlMap } from 'maplibre-gl';
import { maplibregl } from '../lib/maplibre';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { getConfig } from '../lib/config';
import { useFormState, useSave } from '../lib/form';
import { formatDateTime, humanize } from '../lib/format';
import { drawGeofences } from '../lib/geo';
import { useSession } from '../lib/session';
import { PlaceSearch } from '../components/PlaceSearch';
import type { Customer, Geofence, GeofencePurpose, GeofenceVisit } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Plate, Select, Sheet, Status, Table, Td } from '../components/ui';

const PURPOSES: Array<{ value: GeofencePurpose; label: string; hint: string }> = [
  { value: 'DEPOT', label: 'Depot or yard', hint: 'Where trucks park and start trips.' },
  { value: 'CUSTOMER_SITE', label: 'Customer site', hint: 'Loading or delivery point.' },
  { value: 'FUEL_STATION', label: 'Fuel station', hint: 'Approved pumps.' },
  { value: 'CHECKPOINT', label: 'Checkpoint', hint: 'Toll plaza, border or weighbridge.' },
  { value: 'NO_GO', label: 'No-go area', hint: 'Always alerts when a truck enters.' },
  { value: 'OTHER', label: 'Other', hint: '' },
];
/** Sizes a non-technical person can choose between; "Custom" keeps the exact radius. */
const SIZES: Array<{ metres: number; label: string; hint: string }> = [
  { metres: 200, label: 'Small', hint: 'A yard, fuel pump or toll plaza (200 m)' },
  { metres: 500, label: 'Medium', hint: 'A factory, warehouse or depot (500 m)' },
  { metres: 2000, label: 'Large', hint: 'A port, mine or industrial area (2 km)' },
];
const purposeLabel = (p: GeofencePurpose) => PURPOSES.find((x) => x.value === p)?.label ?? humanize(p);

export function Geofences() {
  const { can, has } = useSession();
  const [archived, setArchived] = useState(false);
  const fences = useQuery({
    queryKey: ['geofences', archived],
    queryFn: () => api<{ items: Geofence[] }>(`/v1/geofences${archived ? '?include=archived' : ''}`),
  });
  const [editing, setEditing] = useState<Geofence | 'new' | null>(null);
  const [visitsOf, setVisitsOf] = useState<Geofence | null>(null);
  const toggle = useSave<{ id: string; active: boolean }>('POST', (b) => `/v1/geofences/${b.id}/active`, [['geofences']]);
  const editable = can('geofence:write');

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Geofences"
        description="Places that matter to your trucks: depots, customer sites, fuel stations and areas they must not enter. Arrivals and departures can raise alerts, and stops inside these places are not flagged."
        actions={editable ? <Button onClick={() => setEditing('new')}>Add geofence</Button> : undefined}
      />
      <label className="flex items-center gap-2 text-[14px]">
        <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
        Show archived
      </label>
      {fences.isLoading ? (
        <Loading />
      ) : fences.error ? (
        <ErrorNote error={fences.error} />
      ) : !fences.data?.items.length ? (
        <Empty title="No geofences yet" action={editable ? <Button onClick={() => setEditing('new')}>Add the first geofence</Button> : undefined}>
          Start with your depot and your busiest customer sites.
        </Empty>
      ) : (
        <Table head={['Name', 'Kind', 'Size', 'Alerts', 'Status', '']}>
          {fences.data.items.map((g) => (
            <tr key={g.id}>
              <Td className="font-medium">{g.name}</Td>
              <Td>{purposeLabel(g.purpose)}</Td>
              <Td className="tabular-nums">{g.shape?.length ? `Drawn boundary, ${g.shape.length} corners` : g.radiusMetres >= 1000 ? `${(g.radiusMetres / 1000).toFixed(1)} km radius` : `${g.radiusMetres} m radius`}</Td>
              <Td>
                {[g.alertOnEnter || g.purpose === 'NO_GO' ? 'arrival' : null, g.alertOnExit ? 'departure' : null].filter(Boolean).join(' and ') || 'None'}
              </Td>
              <Td>
                <Status value={g.active ? 'ACTIVE' : 'ARCHIVED'} tone={g.active ? 'done' : 'neutral'} />
              </Td>
              <Td className="whitespace-nowrap text-right">
                {can('tracking:history') && has('LOCATION_HISTORY') ? (
                  <Button variant="ghost" onClick={() => setVisitsOf(g)}>
                    Visits
                  </Button>
                ) : null}
                {editable ? (
                  <>
                    {g.active ? (
                      <Button variant="ghost" onClick={() => setEditing(g)}>
                        Edit
                      </Button>
                    ) : null}
                    <Button variant="ghost" busy={toggle.isPending && toggle.variables?.id === g.id} onClick={() => toggle.mutate({ id: g.id, active: !g.active })}>
                      {g.active ? 'Archive' : 'Restore'}
                    </Button>
                  </>
                ) : null}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      <ErrorNote error={toggle.error} />
      {visitsOf ? <VisitsSheet fence={visitsOf} onClose={() => setVisitsOf(null)} /> : null}
      {editing ? <GeofenceForm fence={editing === 'new' ? null : editing} others={(fences.data?.items ?? []).filter((g) => g.active && g.id !== (editing === 'new' ? '' : editing.id))} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function GeofenceForm({ fence, others, onClose }: { fence: Geofence | null; others: Geofence[]; onClose: () => void }) {
  const customers = useQuery({ queryKey: ['customers', ''], queryFn: () => api<{ items: Customer[] }>('/v1/customers') });
  const f = useFormState({
    name: fence?.name ?? '',
    purpose: (fence?.purpose ?? 'DEPOT') as string,
    customerId: fence?.customerId ?? '',
    lat: fence ? String(fence.lat) : '',
    lng: fence ? String(fence.lng) : '',
    radiusMetres: String(fence?.radiusMetres ?? 500),
    alertOnEnter: fence ? String(fence.alertOnEnter) : 'true',
    alertOnExit: fence ? String(fence.alertOnExit) : 'true',
  });
  const save = useSave<object>(fence ? 'PUT' : 'POST', fence ? `/v1/geofences/${fence.id}` : '/v1/geofences', [['geofences']], onClose);
  const lat = Number(f.values.lat);
  const lng = Number(f.values.lng);
  const radius = Number(f.values.radiusMetres);
  const [placeName, setPlaceName] = useState('');
  // A place is a circle round a spot, or a boundary drawn corner by corner.
  const [drawn, setDrawn] = useState(Boolean(fence?.shape?.length));
  const [corners, setCorners] = useState<Array<[number, number]>>(fence?.shape ?? []);
  const drawnRef = useRef(drawn);
  drawnRef.current = drawn;
  const centred = f.values.lat !== '' && f.values.lng !== '' && Number.isFinite(lat) && Number.isFinite(lng);
  const placed = drawn ? corners.length >= 3 : centred;

  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  useEffect(() => {
    if (!mapEl.current || map.current) return;
    const m = new maplibregl.Map({
      container: mapEl.current,
      style: getConfig().mapStyleUrl,
      center: fence ? [fence.lng, fence.lat] : others[0] ? [others[0].lng, others[0].lat] : [85.82, 20.3],
      zoom: fence || others[0] ? 13 : 6,
      attributionControl: { compact: true },
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    m.on('click', (e) => {
      if (drawnRef.current) {
        setCorners((c) => (c.length >= 50 ? c : [...c, [Number(e.lngLat.lng.toFixed(6)), Number(e.lngLat.lat.toFixed(6))]]));
        return;
      }
      f.setValues((v) => ({ ...v, lat: e.lngLat.lat.toFixed(6) }));
      f.setValues((v) => ({ ...v, lng: e.lngLat.lng.toFixed(6) }));
    });
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const shapes = others.map((o) => ({ ...o }));
    const purpose = f.values.purpose as GeofencePurpose;
    if (drawn) {
      // Each corner shows as a dot; from three corners on, the boundary is filled in.
      corners.forEach((c, i) => shapes.push({ id: `corner-${i}`, name: '', purpose, lat: c[1], lng: c[0], radiusMetres: 12 } as Geofence));
      if (corners.length >= 3) shapes.push({ id: 'editing', name: f.values.name || 'New geofence', purpose, lat: corners[0]![1], lng: corners[0]![0], radiusMetres: 50, shape: corners } as Geofence);
    } else {
      if (centred && !m.getBounds().contains([lng, lat])) m.flyTo({ center: [lng, lat], zoom: Math.max(m.getZoom(), 14) });
      if (centred && radius >= 50) shapes.push({ id: 'editing', name: f.values.name || 'New geofence', purpose, lat, lng, radiusMetres: radius } as Geofence);
    }
    drawGeofences(m, shapes);
  }, [drawn, corners, centred, lat, lng, radius, f.values.name, f.values.purpose, others]);

  const submit = () =>
    save.mutate({
      name: f.values.name,
      purpose: f.values.purpose,
      customerId: f.values.purpose === 'CUSTOMER_SITE' && f.values.customerId ? f.values.customerId : null,
      // For a drawn boundary the server works out the centre and reach from the corners.
      lat: drawn ? corners.reduce((a, c) => a + c[1], 0) / corners.length : lat,
      lng: drawn ? corners.reduce((a, c) => a + c[0], 0) / corners.length : lng,
      radiusMetres: drawn ? 50 : Math.round(radius),
      shape: drawn ? corners : null,
      alertOnEnter: f.values.alertOnEnter === 'true',
      alertOnExit: f.values.alertOnExit === 'true',
      ...(fence ? { version: fence.version } : {}),
    });
  const purposeHint = PURPOSES.find((p) => p.value === f.values.purpose)?.hint;

  return (
    <Sheet
      open
      title={fence ? `Edit ${fence.name}` : 'Add geofence'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} disabled={!placed} onClick={submit}>
            {fence ? 'Save changes' : 'Add geofence'}
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Name" error={save.errors['name']}>
          {(id) => <Input id={id} {...f.bind('name')} required placeholder="Cuttack depot" />}
        </Field>
        <Field label="Kind" hint={purposeHint} error={save.errors['purpose']}>
          {(id, d) => (
            <Select id={id} aria-describedby={d} {...f.bind('purpose')}>
              {PURPOSES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {f.values.purpose === 'CUSTOMER_SITE' ? (
          <Field label="Customer" hint="Optional." error={save.errors['customerId']}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} {...f.bind('customerId')}>
                <option value="">Not linked</option>
                {(customers.data?.items ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <Field label="Where is it?" hint="Search by name, then drag the map or click it to fine-tune the spot.">
          {(id, d) => (
            <PlaceSearch
              id={id}
              describedBy={d}
              value={centred ? { name: placeName || (fence ? fence.name : 'Chosen spot'), address: null, position: [lng, lat] } : null}
              onPick={(pl) => {
                if (!pl) return;
                setPlaceName(pl.name);
                f.setValues((v) => ({ ...v, lat: pl.position[1].toFixed(6), lng: pl.position[0].toFixed(6), name: v.name || pl.name.split(',')[0]! }));
                map.current?.flyTo({ center: pl.position, zoom: 15 });
              }}
            />
          )}
        </Field>
        <fieldset className="flex flex-col gap-2 text-[14px]">
          <legend className="mb-1 font-medium">Shape</legend>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                [false, 'A circle', 'Pick the middle and a size. Quick, and right for most places.'],
                [true, 'Draw the boundary', 'Click each corner on the map. For yards and plants that are not round.'],
              ] as Array<[boolean, string, string]>
            ).map(([value, label, hint]) => (
              <label key={label} className={`flex cursor-pointer flex-col border px-3 py-2 ${drawn === value ? 'border-route bg-route-tint' : 'border-rule'}`}>
                <input type="radio" name="shape" className="sr-only" checked={drawn === value} onChange={() => setDrawn(value)} />
                <span className="font-medium">{label}</span>
                <span className="text-[12px] leading-snug text-muted">{hint}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div ref={mapEl} className="h-[260px] w-full border border-rule" role="application" aria-label={drawn ? 'Map: click to add a corner of the boundary' : 'Map: click to move the geofence centre'} />
        {drawn ? (
          <div className="flex flex-wrap items-center gap-3 text-[14px]">
            <span role="status">
              {corners.length === 0 ? 'Click the map at each corner of the place, going round its edge.' : corners.length < 3 ? `${corners.length} of at least 3 corners placed.` : `${corners.length} corners placed.`}
            </span>
            <Button type="button" variant="ghost" disabled={!corners.length} onClick={() => setCorners((c) => c.slice(0, -1))}>
              Undo last corner
            </Button>
            <Button type="button" variant="ghost" disabled={!corners.length} onClick={() => setCorners([])}>
              Start again
            </Button>
            {save.errors['shape'] ? <p className="w-full text-[13px] text-signal">{save.errors['shape']}</p> : null}
          </div>
        ) : null}
        <fieldset hidden={drawn}>
          <legend className="mb-1.5 text-[14px] font-medium">How big is the place?</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {SIZES.map((s) => (
              <label key={s.metres} className={`flex cursor-pointer flex-col border px-3 py-2 text-[14px] ${radius === s.metres ? 'border-route bg-route-tint' : 'border-rule'}`}>
                <input type="radio" name="size" className="sr-only" checked={radius === s.metres} onChange={() => f.setValues((v) => ({ ...v, radiusMetres: String(s.metres) }))} />
                <span className="font-medium">{s.label}</span>
                <span className="text-[12px] leading-snug text-muted">{s.hint}</span>
              </label>
            ))}
            <label className={`flex cursor-pointer flex-col border px-3 py-2 text-[14px] ${SIZES.some((s) => s.metres === radius) ? 'border-rule' : 'border-route bg-route-tint'}`}>
              <input type="radio" name="size" className="sr-only" checked={!SIZES.some((s) => s.metres === radius)} onChange={() => f.setValues((v) => ({ ...v, radiusMetres: '1000' }))} />
              <span className="font-medium">Custom</span>
              {SIZES.some((s) => s.metres === radius) ? (
                <span className="text-[12px] leading-snug text-muted">Choose an exact size</span>
              ) : (
                <span className="mt-1 flex items-center gap-1 text-[12px]">
                  <Input aria-label="Radius in metres" type="number" min={50} max={50000} step={50} className="h-8 w-20 px-2 text-[13px]" {...f.bind('radiusMetres')} />
                  metres
                </span>
              )}
            </label>
          </div>
          {save.errors['radiusMetres'] ? <p className="mt-1 text-[13px] text-signal">{save.errors['radiusMetres']}</p> : null}
        </fieldset>
        <details className="text-[14px]" hidden={drawn} open={Boolean(save.errors['lat'] || save.errors['lng'])}>
          <summary className="cursor-pointer text-route">Enter coordinates instead</summary>
          <div className="mt-2 grid grid-cols-2 gap-3">
            <Field label="Latitude" error={save.errors['lat']}>
              {(id) => <Input id={id} inputMode="decimal" placeholder="20.462500" {...f.bind('lat')} />}
            </Field>
            <Field label="Longitude" error={save.errors['lng']}>
              {(id) => <Input id={id} inputMode="decimal" placeholder="85.883000" {...f.bind('lng')} />}
            </Field>
          </div>
        </details>
        <fieldset className="flex flex-col gap-2 text-[14px]">
          <legend className="mb-1 font-medium">Alerts</legend>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={f.values.alertOnEnter === 'true' || f.values.purpose === 'NO_GO'} disabled={f.values.purpose === 'NO_GO'} onChange={(e) => f.setValues((v) => ({ ...v, alertOnEnter: String(e.target.checked) }))} />
            When a truck arrives
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={f.values.alertOnExit === 'true'} onChange={(e) => f.setValues((v) => ({ ...v, alertOnExit: String(e.target.checked) }))} />
            When a truck leaves
          </label>
        </fieldset>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

const stay = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`);

/** Every visit to one place: when each truck arrived, when it left and how long it stayed. */
function VisitsSheet({ fence, onClose }: { fence: Geofence; onClose: () => void }) {
  const visits = useQuery({
    queryKey: ['geofence-visits', fence.id],
    queryFn: () => api<{ items: GeofenceVisit[] }>(`/v1/geofence-visits?geofenceId=${fence.id}`),
  });
  const items = visits.data?.items ?? [];
  return (
    <Sheet open title={`Visits to ${fence.name}`} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-[14px] text-muted">
          Worked out from GPS, starting from when visits began to be recorded. A visit shows the truck was at this place; it does not show that goods were loaded or delivered.
        </p>
        {visits.isLoading ? (
          <Loading />
        ) : visits.error ? (
          <ErrorNote error={visits.error} />
        ) : items.length === 0 ? (
          <Empty title="No visits recorded yet">A visit appears here once a truck with GPS arrives at this place.</Empty>
        ) : (
          <ul className="flex flex-col divide-y divide-rule-soft border-y border-rule-soft">
            {items.map((v) => (
              <li key={v.id} className="flex items-start justify-between gap-4 py-3">
                <div className="flex flex-col gap-1">
                  <Plate reg={v.registrationNo} size="sm" />
                  {v.tripNo ? <span className="text-[13px] text-muted">On trip {v.tripNo}</span> : null}
                </div>
                <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-1 text-[14px] tabular-nums">
                  <dt className="text-muted">Arrived</dt>
                  <dd className="text-right">{formatDateTime(v.enteredAt)}</dd>
                  <dt className="text-muted">Left</dt>
                  <dd className="text-right">{v.leftAt ? formatDateTime(v.leftAt) : 'Still here'}</dd>
                  {v.minutes !== null ? (
                    <>
                      <dt className="text-muted">Stayed</dt>
                      <dd className="text-right font-medium">{stay(v.minutes)}</dd>
                    </>
                  ) : null}
                </dl>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  );
}
