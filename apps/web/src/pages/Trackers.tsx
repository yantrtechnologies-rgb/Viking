import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { DEVICE_LIFECYCLE, DEVICE_LIFECYCLE_LABEL, type DeviceLifecycle } from '@viking/domain';
import { api } from '../lib/api';
import { formatDate, formatDateTime } from '../lib/format';
import { useFormState, useSave } from '../lib/form';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Plate, Select, Sheet, Status, Table, Td } from '../components/ui';

interface Tracker {
  id: string;
  deviceId: string;
  protocol: string;
  label: string | null;
  status: 'IN_STOCK' | 'ACTIVE' | 'RETIRED';
  manufacturer: string | null;
  model: string | null;
  serialNo: string | null;
  firmware: string | null;
  simProvider: string | null;
  simIccid: string | null;
  installedOn: string | null;
  reportingSeconds: number | null;
  createdAt: string;
  retiredAt: string | null;
  /** Null while the tracker is in stock. */
  vehicleId: string | null;
  registrationNo: string | null;
  lastSeenAt: string | null;
  lifecycle: DeviceLifecycle;
}
interface Inventory {
  items: Tracker[];
  thresholds: { deviceStaleMinutes: number; deviceOfflineMinutes: number };
}

const TONE: Record<DeviceLifecycle, 'neutral' | 'progress' | 'done' | 'attention' | 'exception'> = {
  IN_STOCK: 'neutral',
  PENDING_ACTIVATION: 'progress',
  ACTIVE: 'done',
  STALE: 'attention',
  OFFLINE: 'exception',
  DECOMMISSIONED: 'neutral',
};
const PROTOCOL: Record<string, string> = { OSMAND_HTTP: 'Sends HTTPS (OsmAnd)', TRACCAR_FORWARD: 'Through a Traccar server', VIKING_JSON: 'Viking JSON' };

export function Trackers() {
  const list = useQuery({ queryKey: ['trackers'], queryFn: () => api<Inventory>('/v1/devices'), refetchInterval: 60_000 });
  const [show, setShow] = useState<DeviceLifecycle | 'ALL'>('ALL');
  const [editing, setEditing] = useState<Tracker | null>(null);
  const [limits, setLimits] = useState(false);
  const [adding, setAdding] = useState(false);
  const [fitting, setFitting] = useState<Tracker | null>(null);
  const retire = useSave<{ id: string }>('POST', (v) => `/v1/devices/${v.id}/retire`, [['trackers']]);

  const items = list.data?.items ?? [];
  const count = (l: DeviceLifecycle) => items.filter((i) => i.lifecycle === l).length;
  const shown = show === 'ALL' ? items : items.filter((i) => i.lifecycle === show);
  const t = list.data?.thresholds;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Trackers"
        description="Every GPS tracker, on a truck or in stock, and whether it is reporting. A tracker can be registered straight on a truck's own page, or added to stock here and fitted later."
        actions={
          <>
            <Button variant="secondary" onClick={() => setLimits(true)}>
              Quiet and offline times
            </Button>
            <Button onClick={() => setAdding(true)}>Add to stock</Button>
          </>
        }
      />
      {list.isLoading ? (
        <Loading />
      ) : list.error ? (
        <ErrorNote error={list.error} />
      ) : !items.length ? (
        <Empty title="No trackers registered yet">
          Open a truck from <Link to="/vehicles" className="text-route underline">Vehicles</Link> and use Register tracker in its GPS tracker section. Trucks fed by a GPS provider connection or the driver&apos;s phone do not appear here.
        </Empty>
      ) : (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
            {(['ALL', ...DEVICE_LIFECYCLE] as const).map((l) => {
              const n = l === 'ALL' ? items.length : count(l);
              if (l !== 'ALL' && n === 0) return null;
              return (
                <button
                  key={l}
                  type="button"
                  aria-pressed={show === l}
                  onClick={() => setShow(l)}
                  className={`rounded-md border px-3 py-1.5 text-[14px] ${show === l ? 'border-ink bg-ink text-white' : 'border-rule bg-surface text-ink hover:bg-paper'}`}
                >
                  {l === 'ALL' ? 'All' : DEVICE_LIFECYCLE_LABEL[l]} <span className="tabular-nums opacity-70">{n}</span>
                </button>
              );
            })}
          </div>
          {t ? (
            <p className="-mt-2 text-[14px] text-muted">
              A tracker is shown as quiet after {t.deviceStaleMinutes} minutes without a position and offline after {t.deviceOfflineMinutes} minutes.
            </p>
          ) : null}
          <Table head={['Tracker', 'Truck', 'Status', 'Last heard', 'SIM', 'Fitted', '']}>
            {shown.map((d) => (
              <tr key={d.id}>
                <Td>
                  <span className="font-plate font-medium tabular-nums">{d.deviceId}</span>
                  <span className="block text-[13px] text-muted">
                    {[[d.manufacturer, d.model].filter(Boolean).join(' '), d.label, PROTOCOL[d.protocol] ?? d.protocol].filter(Boolean).join(', ')}
                  </span>
                  {d.firmware ? <span className="block text-[13px] text-muted">Firmware {d.firmware}</span> : null}
                </Td>
                <Td>
                  {d.vehicleId && d.registrationNo ? (
                    <Link to={`/vehicles/${d.vehicleId}`} aria-label={`Open ${d.registrationNo}`}>
                      <Plate reg={d.registrationNo} size="sm" />
                    </Link>
                  ) : (
                    <span className="text-muted">Not fitted</span>
                  )}
                </Td>
                <Td>
                  <Status value={DEVICE_LIFECYCLE_LABEL[d.lifecycle]} tone={TONE[d.lifecycle]} />
                </Td>
                <Td className="text-[14px]">
                  {d.lifecycle === 'IN_STOCK' ? (
                    <span className="text-muted">Cannot report until fitted</span>
                  ) : d.lifecycle === 'DECOMMISSIONED' ? (
                    <span className="text-muted">Retired {formatDate(d.retiredAt)}</span>
                  ) : d.lastSeenAt ? (
                    formatDateTime(d.lastSeenAt)
                  ) : (
                    <span className="text-muted">Nothing from this tracker yet</span>
                  )}
                </Td>
                <Td className="text-[14px]">
                  {d.simProvider ?? <span className="text-muted">Not recorded</span>}
                  {d.simIccid ? <span className="block text-[13px] tabular-nums text-muted">{d.simIccid}</span> : null}
                </Td>
                <Td className="text-[14px]">{d.installedOn ? formatDate(d.installedOn) : <span className="text-muted">Not recorded</span>}</Td>
                <Td className="whitespace-nowrap text-right">
                  {d.status === 'IN_STOCK' ? (
                    <>
                      <Button variant="ghost" onClick={() => setFitting(d)}>
                        Fit to a truck
                      </Button>
                      <Button
                        variant="ghost"
                        busy={retire.isPending && retire.variables?.id === d.id}
                        onClick={() => {
                          if (confirm(`Remove ${d.deviceId} from stock? It will be listed as retired.`)) retire.mutate({ id: d.id });
                        }}
                      >
                        Remove
                      </Button>
                    </>
                  ) : null}
                  <Button variant="ghost" onClick={() => setEditing(d)}>
                    Edit details
                  </Button>
                </Td>
              </tr>
            ))}
          </Table>
          <p className="max-w-[68ch] text-[14px] text-muted">
            &quot;Last heard&quot; is filled in when the truck&apos;s latest position came from this tracker. If the driver&apos;s phone or a provider reported more recently, the tracker shows as waiting until it reports again.
          </p>
        </>
      )}
      {editing ? <EditTracker tracker={editing} onClose={() => setEditing(null)} /> : null}
      {adding ? <AddToStock onClose={() => setAdding(false)} /> : null}
      {fitting ? <FitTracker tracker={fitting} onClose={() => setFitting(null)} /> : null}
      <ErrorNote error={retire.error} />
      {limits && t ? <Thresholds current={t} onClose={() => setLimits(false)} /> : null}
    </div>
  );
}

function EditTracker({ tracker, onClose }: { tracker: Tracker; onClose: () => void }) {
  const f = useFormState({
    label: tracker.label ?? '',
    manufacturer: tracker.manufacturer ?? '',
    model: tracker.model ?? '',
    serialNo: tracker.serialNo ?? '',
    firmware: tracker.firmware ?? '',
    simProvider: tracker.simProvider ?? '',
    simIccid: tracker.simIccid ?? '',
    installedOn: tracker.installedOn ?? '',
    reportingSeconds: tracker.reportingSeconds ? String(tracker.reportingSeconds) : '',
  });
  const save = useSave<object>('PATCH', `/v1/devices/${tracker.id}`, [['trackers']], onClose);
  // An emptied box clears what was recorded.
  const orNull = (s: string) => (s.trim() === '' ? null : s.trim());
  const submit = () =>
    save.mutate({
      label: orNull(f.values.label),
      manufacturer: orNull(f.values.manufacturer),
      model: orNull(f.values.model),
      serialNo: orNull(f.values.serialNo),
      firmware: orNull(f.values.firmware),
      simProvider: orNull(f.values.simProvider),
      simIccid: orNull(f.values.simIccid),
      installedOn: orNull(f.values.installedOn),
      reportingSeconds: f.values.reportingSeconds === '' ? null : Number(f.values.reportingSeconds),
    });
  return (
    <Sheet
      open
      title={`Tracker ${tracker.deviceId}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit}>
            Save details
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="text-[14px] text-muted">
          These details are for your own records. They do not change how the tracker reports. Its ID and truck are fixed: to change those, retire it on the truck&apos;s page and register it again.
        </p>
        <Field label="Label" error={save.errors['label']}>
          {(id) => <Input id={id} {...f.bind('label')} placeholder="for example dashboard unit" />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Maker" error={save.errors['manufacturer']}>{(id) => <Input id={id} {...f.bind('manufacturer')} />}</Field>
          <Field label="Model" error={save.errors['model']}>{(id) => <Input id={id} {...f.bind('model')} />}</Field>
          <Field label="Serial number" error={save.errors['serialNo']}>{(id) => <Input id={id} {...f.bind('serialNo')} />}</Field>
          <Field label="Firmware version" error={save.errors['firmware']}>{(id) => <Input id={id} {...f.bind('firmware')} />}</Field>
          <Field label="SIM provider" error={save.errors['simProvider']}>{(id) => <Input id={id} {...f.bind('simProvider')} />}</Field>
          <Field label="SIM number (ICCID)" hint="18 to 22 digits, printed on the SIM." error={save.errors['simIccid']}>
            {(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" {...f.bind('simIccid')} />}
          </Field>
          <Field label="Fitted on" error={save.errors['installedOn']}>{(id) => <Input id={id} type="date" {...f.bind('installedOn')} />}</Field>
          <Field label="Reports every (seconds)" hint="As set on the tracker, 5 to 3600." error={save.errors['reportingSeconds']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={5} max={3600} {...f.bind('reportingSeconds')} />}
          </Field>
        </div>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

function Thresholds({ current, onClose }: { current: Inventory['thresholds']; onClose: () => void }) {
  const f = useFormState({ stale: String(current.deviceStaleMinutes), offline: String(current.deviceOfflineMinutes) });
  const save = useSave<object>('PUT', '/v1/tracking/device-thresholds', [['trackers']], onClose);
  const submit = () => save.mutate({ deviceStaleMinutes: Number(f.values.stale), deviceOfflineMinutes: Number(f.values.offline) });
  return (
    <Sheet
      open
      title="Quiet and offline times"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit}>
            Save
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="text-[14px] text-muted">
          Set these to suit how often your trackers report. A tracker that reports every 10 minutes should not be called quiet after 5.
        </p>
        <Field label="Quiet after (minutes without a position)" hint="1 to 1,440. Starts at 15." error={save.errors['deviceStaleMinutes']}>
          {(id, d) => <Input id={id} aria-describedby={d} type="number" min={1} max={1440} {...f.bind('stale')} required />}
        </Field>
        <Field label="Offline after (minutes without a position)" hint="Must be more than the quiet time. Starts at 60." error={save.errors['deviceOfflineMinutes']}>
          {(id, d) => <Input id={id} aria-describedby={d} type="number" min={2} max={10080} {...f.bind('offline')} required />}
        </Field>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

const PROTOCOLS: Array<[string, string]> = [
  ['OSMAND_HTTP', 'Sends HTTPS itself (OsmAnd)'],
  ['TRACCAR_FORWARD', 'Through a Traccar server'],
  ['VIKING_JSON', 'Viking JSON'],
];

/** Records a tracker that is not on a truck yet. */
function AddToStock({ onClose }: { onClose: () => void }) {
  const f = useFormState({ deviceId: '', protocol: 'OSMAND_HTTP', manufacturer: '', model: '', serialNo: '', simProvider: '', simIccid: '' });
  const save = useSave<object>('POST', '/v1/devices', [['trackers']], onClose);
  const text = (v: string) => (v.trim() ? v.trim() : undefined);
  return (
    <Sheet open title="Add a tracker to stock" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ deviceId: f.values.deviceId.trim(), protocol: f.values.protocol, manufacturer: text(f.values.manufacturer), model: text(f.values.model), serialNo: text(f.values.serialNo), simProvider: text(f.values.simProvider), simIccid: text(f.values.simIccid) });
        }}
      >
        <p className="text-[14px] text-muted">A tracker in stock cannot report yet. It gets its address and secret token when you fit it to a truck.</p>
        <Field label="Tracker ID" hint="Usually the IMEI printed on the tracker." error={save.errors['deviceId']}>
          {(id, d) => <Input id={id} aria-describedby={d} {...f.bind('deviceId')} required />}
        </Field>
        <Field label="How it sends positions" error={save.errors['protocol']}>
          {(id) => (
            <Select id={id} {...f.bind('protocol')}>
              {PROTOCOLS.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Maker" error={save.errors['manufacturer']}>
            {(id) => <Input id={id} {...f.bind('manufacturer')} />}
          </Field>
          <Field label="Model" error={save.errors['model']}>
            {(id) => <Input id={id} {...f.bind('model')} />}
          </Field>
          <Field label="Serial number" error={save.errors['serialNo']}>
            {(id) => <Input id={id} {...f.bind('serialNo')} />}
          </Field>
          <Field label="SIM provider" error={save.errors['simProvider']}>
            {(id) => <Input id={id} {...f.bind('simProvider')} />}
          </Field>
        </div>
        <Field label="SIM number (ICCID)" error={save.errors['simIccid']}>
          {(id) => <Input id={id} {...f.bind('simIccid')} />}
        </Field>
        <ErrorNote error={save.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" busy={save.isPending}>
            Add to stock
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

/** Fits a tracker from stock to a truck, and shows its secret token once. */
function FitTracker({ tracker, onClose }: { tracker: Tracker; onClose: () => void }) {
  const trucks = useQuery({ queryKey: ['vehicles'], queryFn: () => api<{ items: Array<{ id: string; registrationNo: string; status: string }> }>('/v1/vehicles') });
  const [vehicleId, setVehicleId] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const fit = useSave<{ vehicleId: string }, { token: string }>('POST', `/v1/devices/${tracker.id}/fit`, [['trackers'], ['vehicles']], (r) => setToken(r.token));
  if (token) {
    return (
      <Sheet open title="Tracker fitted" onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
        <div className="flex flex-col gap-3">
          <p className="border-l-[3px] border-marigold bg-marigold-tint px-3 py-2 text-[14px]">Copy this token now and enter it in the tracker. It is shown only once.</p>
          <div className="flex items-start gap-2">
            <code className="block flex-1 break-all rounded border border-rule bg-paper px-2 py-1.5 text-[13px]">{token}</code>
            <Button variant="ghost" className="h-8 px-2 text-[13px]" onClick={() => navigator.clipboard?.writeText(token)}>
              Copy
            </Button>
          </div>
          <p className="text-[14px] text-muted">The address to enter with it is on the truck&apos;s page, under GPS trackers.</p>
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet open title={`Fit ${tracker.deviceId} to a truck`} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          fit.mutate({ vehicleId });
        }}
      >
        <Field label="Truck" hint="A truck can have one working tracker at a time.">
          {(id, d) => (
            <Select id={id} aria-describedby={d} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} required>
              <option value="">Choose a truck</option>
              {(trucks.data?.items ?? [])
                .filter((v) => v.status !== 'INACTIVE')
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registrationNo}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        <ErrorNote error={fit.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" busy={fit.isPending} disabled={!vehicleId}>
            Fit tracker
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
