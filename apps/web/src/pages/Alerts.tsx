import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { useFormState, useSave } from '../lib/form';
import { formatDateTime } from '../lib/format';
import { useSession } from '../lib/session';
import type { AlertItem, AlertKind, AlertSettings, AlertSeverity } from '../lib/types';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Plate, Select, Sheet, Status, Table, Td } from '../components/ui';

const KIND_LABEL: Record<AlertKind, string> = {
  GEOFENCE_ENTER: 'Arrival',
  GEOFENCE_EXIT: 'Departure',
  OVERSPEED: 'Speeding',
  STOPPAGE: 'Long stop',
  NO_SIGNAL: 'No signal',
  ROUTE_DEVIATION: 'Off route',
  SOS: 'SOS',
  BREAKDOWN: 'Breakdown',
  IDLING: 'Engine idling',
  DELAYED: 'Late delivery',
  UNPLANNED_MOVEMENT: 'No trip',
};
const SEVERITY_LABEL: Record<AlertSeverity, string> = { CRITICAL: 'Act now', WARNING: 'Needs a look', INFO: 'For information' };
const KIND_TONE: Record<AlertKind, 'neutral' | 'attention' | 'exception' | 'progress'> = {
  GEOFENCE_ENTER: 'progress',
  GEOFENCE_EXIT: 'progress',
  OVERSPEED: 'exception',
  STOPPAGE: 'attention',
  NO_SIGNAL: 'attention',
  ROUTE_DEVIATION: 'exception',
  SOS: 'exception',
  BREAKDOWN: 'exception',
  IDLING: 'attention',
  DELAYED: 'exception',
  UNPLANNED_MOVEMENT: 'exception',
};

type View = 'OPEN' | 'ACKNOWLEDGED';

export function Alerts() {
  const { can } = useSession();
  const [view, setView] = useState<View>('OPEN');
  const [kind, setKind] = useState<AlertKind | ''>('');
  const [severity, setSeverity] = useState<AlertSeverity | ''>('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [acking, setAcking] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const alerts = useQuery({
    queryKey: ['alerts', view, kind, severity],
    queryFn: () => api<{ open: number; items: AlertItem[] }>(`/v1/alerts?status=${view}${kind ? `&kind=${kind}` : ''}${severity ? `&severity=${severity}` : ''}`),
    refetchInterval: 60_000,
  });
  const items = alerts.data?.items ?? [];
  const canAck = can('alert:write') && view === 'OPEN';
  const allPicked = items.length > 0 && items.every((a) => picked.has(a.id));
  const flip = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Alerts"
        description="Raised from GPS every minute: arrivals and departures at geofences, speeding, long stops away from known places, and trucks on a trip that stop reporting."
        actions={can('alert:write') ? <Button variant="secondary" onClick={() => setSettingsOpen(true)}>Alert settings</Button> : undefined}
      />
      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Alerts to show" className="flex border border-rule">
          {(['OPEN', 'ACKNOWLEDGED'] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              className={view === v ? 'bg-ink px-3 py-1.5 text-[14px] font-medium text-white' : 'px-3 py-1.5 text-[14px]'}
              onClick={() => {
                setView(v);
                setPicked(new Set());
              }}
            >
              {v === 'OPEN' ? `Open${alerts.data ? ` (${alerts.data.open})` : ''}` : 'Acknowledged'}
            </button>
          ))}
        </div>
        <Select aria-label="Kind of alert" className="w-auto" value={kind} onChange={(e) => setKind(e.target.value as AlertKind | '')}>
          <option value="">All kinds</option>
          {(Object.keys(KIND_LABEL) as AlertKind[]).map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </Select>
        <Select aria-label="How urgent" className="w-auto" value={severity} onChange={(e) => setSeverity(e.target.value as AlertSeverity | '')}>
          <option value="">Any urgency</option>
          {(Object.keys(SEVERITY_LABEL) as AlertSeverity[]).map((s) => (
            <option key={s} value={s}>
              {SEVERITY_LABEL[s]}
            </option>
          ))}
        </Select>
        {canAck && picked.size ? <Button onClick={() => setAcking(true)}>Acknowledge {picked.size}</Button> : null}
      </div>
      {alerts.isLoading ? (
        <Loading />
      ) : alerts.error ? (
        <ErrorNote error={alerts.error} />
      ) : !items.length ? (
        <Empty title={view === 'OPEN' ? 'Nothing needs attention' : 'No acknowledged alerts yet'}>
          {view === 'OPEN' ? 'New alerts appear here within a minute of the GPS point that raised them.' : 'Alerts you acknowledge move here, with your note.'}
        </Empty>
      ) : (
        <Table
          head={[
            canAck ? <input key="all" type="checkbox" aria-label="Select all" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(items.map((a) => a.id)))} /> : '',
            'When',
            'Truck',
            'What happened',
            'Trip',
            view === 'OPEN' ? 'Where' : 'Note',
          ]}
        >
          {items.map((a) => (
            <tr key={a.id}>
              <Td>{canAck ? <input type="checkbox" aria-label={`Select alert for ${a.registrationNo}`} checked={picked.has(a.id)} onChange={() => flip(a.id)} /> : null}</Td>
              <Td className="whitespace-nowrap tabular-nums">{formatDateTime(a.occurredAt)}</Td>
              <Td>
                <Link to={`/vehicles/${a.vehicleId}`} aria-label={`Truck ${a.registrationNo}`}>
                  <Plate reg={a.registrationNo} size="sm" />
                </Link>
              </Td>
              <Td>
                <div className="flex flex-col gap-1">
                  <span className="flex flex-wrap gap-1">
                    <Status value={KIND_LABEL[a.kind]} tone={KIND_TONE[a.kind]} />
                    {a.severity === 'CRITICAL' ? <Status value={SEVERITY_LABEL.CRITICAL} tone="exception" /> : null}
                  </span>
                  <span>{a.title}</span>
                </div>
              </Td>
              <Td>{a.tripId && a.tripNo ? <Link className="text-route underline" to={`/trips/${a.tripId}`}>{a.tripNo}</Link> : <span className="text-muted">None</span>}</Td>
              <Td>
                {view === 'OPEN' ? (
                  a.lat !== null && a.lng !== null ? (
                    <a className="text-route underline" href={`https://www.google.com/maps?q=${a.lat},${a.lng}`} target="_blank" rel="noreferrer">
                      Open in maps
                    </a>
                  ) : (
                    <span className="text-muted">Last known position on the live map</span>
                  )
                ) : (
                  <span>{a.note ?? <span className="text-muted">No note</span>}</span>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {acking ? (
        <Acknowledge
          ids={[...picked]}
          onClose={(done) => {
            setAcking(false);
            if (done) setPicked(new Set());
          }}
        />
      ) : null}
      {settingsOpen ? <SettingsSheet onClose={() => setSettingsOpen(false)} /> : null}
    </div>
  );
}

function Acknowledge({ ids, onClose }: { ids: string[]; onClose: (done: boolean) => void }) {
  const [note, setNote] = useState('');
  const ack = useSave<object>('POST', '/v1/alerts/acknowledge', [['alerts']], () => onClose(true));
  return (
    <Sheet
      open
      title={`Acknowledge ${ids.length} alert${ids.length === 1 ? '' : 's'}`}
      onClose={() => onClose(false)}
      footer={
        <>
          <Button variant="secondary" onClick={() => onClose(false)}>
            Cancel
          </Button>
          <Button busy={ack.isPending} onClick={() => ack.mutate({ ids, note: note.trim() || undefined })}>
            Acknowledge
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[14px]">Acknowledged alerts are kept with your name and note, and cannot be reopened.</p>
        <Field label="What was done" hint="Optional, for example: called the driver, traffic jam.">
          {(id, d) => <Input id={id} aria-describedby={d} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        <ErrorNote error={ack.error} />
      </div>
    </Sheet>
  );
}

function SettingsSheet({ onClose }: { onClose: () => void }) {
  const settings = useQuery({ queryKey: ['alert-settings'], queryFn: () => api<AlertSettings>('/v1/alert-settings') });
  return (
    <Sheet open title="Alert settings" onClose={onClose}>
      {settings.isLoading ? <Loading /> : settings.error ? <ErrorNote error={settings.error} /> : settings.data ? <SettingsForm initial={settings.data} onClose={onClose} /> : null}
    </Sheet>
  );
}

function SettingsForm({ initial, onClose }: { initial: AlertSettings; onClose: () => void }) {
  const str = (n: number | null) => (n === null ? '' : String(n));
  const f = useFormState({ overspeedKmph: str(initial.overspeedKmph), stoppageMinutes: str(initial.stoppageMinutes), noSignalMinutes: str(initial.noSignalMinutes), idlingMinutes: str(initial.idlingMinutes ?? null), delayMinutes: str(initial.delayMinutes ?? null) });
  const [unplanned, setUnplanned] = useState(Boolean(initial.unplannedMovement));
  const save = useSave<AlertSettings>('PUT', '/v1/alert-settings', [['alert-settings']], onClose);
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ overspeedKmph: num(f.values.overspeedKmph), stoppageMinutes: num(f.values.stoppageMinutes), noSignalMinutes: num(f.values.noSignalMinutes), idlingMinutes: num(f.values.idlingMinutes), delayMinutes: num(f.values.delayMinutes), unplannedMovement: unplanned });
      }}
    >
      <p className="text-[14px] text-muted">Leave a box empty to switch that alert off.</p>
      <Field label="Speeding above (km/h)" hint="Between 20 and 150." error={save.errors['overspeedKmph']}>
        {(id, d) => <Input id={id} aria-describedby={d} type="number" min={20} max={150} {...f.bind('overspeedKmph')} />}
      </Field>
      <Field label="Long stop after (minutes)" hint="Stops inside geofences are never flagged." error={save.errors['stoppageMinutes']}>
        {(id, d) => <Input id={id} aria-describedby={d} type="number" min={5} max={1440} {...f.bind('stoppageMinutes')} />}
      </Field>
      <Field label="No signal after (minutes)" hint="Only for trucks loaded or on the road." error={save.errors['noSignalMinutes']}>
        {(id, d) => <Input id={id} aria-describedby={d} type="number" min={10} max={1440} {...f.bind('noSignalMinutes')} />}
      </Field>
      <Field label="Engine running while standing for (minutes)" hint="Only for trucks whose GPS source reports ignition. Between 5 and 720." error={save.errors['idlingMinutes']}>
        {(id, d) => <Input id={id} aria-describedby={d} type="number" min={5} max={720} {...f.bind('idlingMinutes')} />}
      </Field>
      <Field label="Late for delivery by (minutes)" hint="Counted from the expected time set on a trip\u2019s delivery stop. Between 15 and 1440." error={save.errors['delayMinutes']}>
        {(id, d) => <Input id={id} aria-describedby={d} type="number" min={15} max={1440} {...f.bind('delayMinutes')} />}
      </Field>
      <label className="flex items-start gap-2 text-[15px]">
        <input type="checkbox" className="mt-1" checked={unplanned} onChange={(e) => setUnplanned(e.target.checked)} />
        <span>
          Alert when a truck is driven without a trip
          <span className="block text-[13px] text-muted">Raised after 5 minutes of steady driving by a truck that is not assigned to any trip.</span>
        </span>
      </label>
      <ErrorNote error={save.error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" busy={save.isPending}>
          Save settings
        </Button>
      </div>
    </form>
  );
}

/** Shown on every office page while a driver's SOS is waiting to be acknowledged. */
export function SosBanner() {
  const q = useQuery({
    queryKey: ['alerts', 'sos'],
    queryFn: () => api<{ items: AlertItem[] }>('/v1/alerts?status=OPEN&kind=SOS&limit=5'),
    refetchInterval: 30_000,
  });
  const open = q.data?.items ?? [];
  if (!open.length) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 bg-signal px-5 py-3 text-[15px] font-medium text-white md:px-10 print:hidden">
      <span>
        {open[0]!.title}, truck {open[0]!.registrationNo}
        {open[0]!.tripNo ? `, trip ${open[0]!.tripNo}` : ''}
        {open.length > 1 ? ` (and ${open.length - 1} more)` : ''}
      </span>
      <Link to="/alerts" className="underline">
        Open alerts
      </Link>
    </div>
  );
}
