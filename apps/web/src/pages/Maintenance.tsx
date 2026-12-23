import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { SERVICE_KINDS, type ServiceDue, type ServiceKind } from '@viking/domain';
import { api } from '../lib/api';
import { clean, useFormState, useSave } from '../lib/form';
import { formatDate, formatNumber, formatRupees, humanize } from '../lib/format';
import { useSession } from '../lib/session';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Plate, Select, Sheet, Status, Table, Td } from '../components/ui';

interface Schedule {
  id: string;
  vehicleId: string;
  kind: ServiceKind;
  everyKm: number | null;
  everyDays: number | null;
  lastDoneOn: string | null;
  lastDoneKm: number | null;
  due: ServiceDue;
}
interface Job {
  id: string;
  vehicleId: string;
  registrationNo?: string;
  kind: ServiceKind;
  description: string;
  workshop: string | null;
  offRoad: boolean;
  openedOn: string;
  odometerKm: number | null;
  status: 'OPEN' | 'CLOSED' | 'CANCELLED';
  closedOn: string | null;
  partsCost: number;
  labourCost: number;
  totalCost: number;
  downtimeDays: number;
  billNo: string | null;
  note: string | null;
  cancelReason: string | null;
}
interface BoardItem {
  id: string;
  registrationNo: string;
  vehicleType: string;
  status: string;
  odometerKm: number;
  services: Schedule[];
  next: Schedule | null;
  openJobs: Job[];
}
interface Board {
  today: string;
  summary: { overdue: number; dueSoon: number; inWorkshop: number; noSchedule: number; spentThisMonth: number };
  items: BoardItem[];
}
interface VehicleMaintenanceData {
  odometerKm: number;
  schedules: Schedule[];
  jobs: Job[];
  lastYear: { cost: number; downtimeDays: number; visits: number };
}

const KIND_LABEL: Record<ServiceKind, string> = {
  GENERAL_SERVICE: 'General service',
  ENGINE_OIL: 'Engine oil and filters',
  BRAKES: 'Brakes',
  TYRES: 'Tyres',
  BATTERY: 'Battery',
  CLUTCH: 'Clutch',
  SUSPENSION: 'Suspension and springs',
  ELECTRICAL: 'Electrical',
  BODY: 'Body and paint',
  BREAKDOWN_REPAIR: 'Breakdown repair',
  OTHER: 'Other',
};

const DUE_TONE = { OVERDUE: 'exception', DUE_SOON: 'attention', OK: 'done', UNKNOWN: 'neutral' } as const;
const DUE_LABEL = { OVERDUE: 'Overdue', DUE_SOON: 'Due soon', OK: 'Not due', UNKNOWN: 'Not recorded' } as const;
const trucks = (n: number) => `${n} ${n === 1 ? 'truck' : 'trucks'}`;

/** "Due in 8 days or 800 km", "Overdue by 4,200 km", whichever applies. */
function dueText(d: ServiceDue): string {
  if (d.state === 'UNKNOWN') return 'Record when it was last done';
  if (d.state === 'OVERDUE') {
    const over: string[] = [];
    if (d.daysLeft != null && d.daysLeft <= 0) over.push(d.daysLeft === 0 ? 'due today' : `${formatNumber(-d.daysLeft)} days late`);
    if (d.kmLeft != null && d.kmLeft <= 0) over.push(`${formatNumber(-d.kmLeft)} km past`);
    return over.join(', ');
  }
  const parts: string[] = [];
  if (d.daysLeft != null) parts.push(`${formatNumber(d.daysLeft)} days`);
  if (d.kmLeft != null) parts.push(`${formatNumber(d.kmLeft)} km`);
  return `Due in ${parts.join(' or ')}`;
}

function interval(s: Pick<Schedule, 'everyKm' | 'everyDays'>): string {
  return [s.everyKm ? `${formatNumber(s.everyKm)} km` : null, s.everyDays ? `${formatNumber(s.everyDays)} days` : null].filter(Boolean).join(' or ');
}

const refresh = (vehicleId?: string) => [['maintenance-board'], ['maintenance-jobs'], ['vehicles'], ...(vehicleId ? [['maintenance', vehicleId], ['vehicle', vehicleId]] : [])];

// ------------------------------------------------------------------ fleet page
type View = 'DUE' | 'WORKSHOP' | 'HISTORY';

export function Maintenance() {
  const { can } = useSession();
  const [view, setView] = useState<View>('DUE');
  const [opening, setOpening] = useState(false);
  const board = useQuery({ queryKey: ['maintenance-board'], queryFn: () => api<Board>('/v1/maintenance/board') });
  const editable = can('maintenance:write');

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Maintenance"
        description="Services due by date or distance, trucks in the workshop, and what each visit cost. A truck in the workshop cannot be given a trip until it is back."
        actions={editable ? <Button onClick={() => setOpening(true)}>Send a truck to the workshop</Button> : undefined}
      />
      {board.data ? (
        <dl className="grid grid-cols-2 gap-y-4 border-y border-rule py-5 sm:grid-cols-4">
          {[
            ['Overdue', trucks(board.data.summary.overdue), board.data.summary.overdue ? 'text-signal' : ''],
            ['Due soon', trucks(board.data.summary.dueSoon), ''],
            ['In the workshop', trucks(board.data.summary.inWorkshop), ''],
            ['Spent this month', formatRupees(board.data.summary.spentThisMonth), ''],
          ].map(([k, v, cls]) => (
            <div key={k} className="pr-4">
              <dt className="text-[13px] text-muted">{k}</dt>
              <dd className={`text-[22px] font-semibold tabular-nums ${cls}`}>{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div role="tablist" aria-label="What to show" className="flex w-fit border border-rule">
        {([
          ['DUE', 'Services due'],
          ['WORKSHOP', 'In the workshop'],
          ['HISTORY', 'Past visits'],
        ] as const).map(([v, label]) => (
          <button
            key={v}
            role="tab"
            aria-selected={view === v}
            className={view === v ? 'bg-ink px-3 py-1.5 text-[14px] font-medium text-white' : 'px-3 py-1.5 text-[14px]'}
            onClick={() => setView(v)}
          >
            {label}
          </button>
        ))}
      </div>
      {board.isLoading ? <Loading /> : board.error ? <ErrorNote error={board.error} /> : view === 'DUE' ? <DueList board={board.data!} /> : <JobList status={view === 'WORKSHOP' ? 'OPEN' : 'HISTORY'} editable={editable} />}
      {opening ? <OpenJob vehicles={board.data?.items ?? []} onClose={() => setOpening(false)} /> : null}
    </div>
  );
}

function DueList({ board }: { board: Board }) {
  const rank = { OVERDUE: 0, DUE_SOON: 1, UNKNOWN: 2, OK: 3 } as const;
  const rows = [...board.items].sort((a, b) => (a.next ? rank[a.next.due.state] : 4) - (b.next ? rank[b.next.due.state] : 4) || a.registrationNo.localeCompare(b.registrationNo));
  if (!rows.length) return <Empty title="No trucks yet">Add trucks under Vehicles, then set their service intervals.</Empty>;
  return (
    <>
      {board.summary.noSchedule ? (
        <p className="text-[14px] text-muted">
          {board.summary.noSchedule} {board.summary.noSchedule === 1 ? 'truck has' : 'trucks have'} no service intervals yet. Open a truck to set them.
        </p>
      ) : null}
      <Table head={['Truck', 'Odometer', 'Most urgent service', 'When', 'Other services', 'Now']}>
        {rows.map((v) => (
          <tr key={v.id}>
            <Td>
              <Link to={`/vehicles/${v.id}`} aria-label={`Truck ${v.registrationNo}`}>
                <Plate reg={v.registrationNo} size="sm" />
              </Link>
            </Td>
            <Td className="tabular-nums">{formatNumber(v.odometerKm)} km</Td>
            <Td>{v.next ? KIND_LABEL[v.next.kind] : <span className="text-muted">No intervals set</span>}</Td>
            <Td>
              {v.next ? (
                <div className="flex flex-col gap-1">
                  <Status value={DUE_LABEL[v.next.due.state]} tone={DUE_TONE[v.next.due.state]} />
                  <span className="text-[13px] text-muted">{dueText(v.next.due)}</span>
                </div>
              ) : null}
            </Td>
            <Td className="text-[14px] text-muted">
              {v.services.length > 1
                ? v.services
                    .slice(1)
                    .filter((s) => s.due.state !== 'OK')
                    .map((s) => `${KIND_LABEL[s.kind]}: ${DUE_LABEL[s.due.state].toLowerCase()}`)
                    .join('; ') || 'Not due'
                : ''}
            </Td>
            <Td>{v.openJobs.length ? <Status value={v.openJobs.some((j) => j.offRoad) ? 'In the workshop' : 'Job open'} tone="attention" /> : <Status value={v.status} />}</Td>
          </tr>
        ))}
      </Table>
    </>
  );
}

function JobList({ status, editable }: { status: 'OPEN' | 'HISTORY'; editable: boolean }) {
  const jobs = useQuery({ queryKey: ['maintenance-jobs'], queryFn: () => api<{ items: Job[] }>('/v1/maintenance/jobs') });
  const [closing, setClosing] = useState<Job | null>(null);
  const [cancelling, setCancelling] = useState<Job | null>(null);
  if (jobs.isLoading) return <Loading />;
  if (jobs.error) return <ErrorNote error={jobs.error} />;
  const items = (jobs.data?.items ?? []).filter((j) => (status === 'OPEN' ? j.status === 'OPEN' : j.status !== 'OPEN'));
  if (!items.length) {
    return status === 'OPEN' ? <Empty title="No truck is in the workshop">Trucks you send for service or repair show here until they are back.</Empty> : <Empty title="No past visits yet">Closed and cancelled workshop visits are kept here with their cost.</Empty>;
  }
  return (
    <>
      <JobsTable jobs={items} showTruck editable={editable} onClose={setClosing} onCancel={setCancelling} />
      {closing ? <CloseJob job={closing} onClose={() => setClosing(null)} /> : null}
      {cancelling ? <CancelJob job={cancelling} onClose={() => setCancelling(null)} /> : null}
    </>
  );
}

function JobsTable({ jobs, showTruck, editable, onClose, onCancel }: { jobs: Job[]; showTruck?: boolean; editable: boolean; onClose: (j: Job) => void; onCancel: (j: Job) => void }) {
  return (
    <Table head={[...(showTruck ? ['Truck'] : []), 'Work', 'Workshop', 'In', 'Back', 'Days off the road', 'Cost', '']}>
      {jobs.map((j) => (
        <tr key={j.id}>
          {showTruck ? (
            <Td>
              <Link to={`/vehicles/${j.vehicleId}`} aria-label={`Truck ${j.registrationNo}`}>
                <Plate reg={j.registrationNo ?? ''} size="sm" />
              </Link>
            </Td>
          ) : null}
          <Td>
            <div className="flex flex-col">
              <span className="font-medium">{KIND_LABEL[j.kind]}</span>
              <span className="text-[14px] text-muted">{j.description}</span>
              {j.cancelReason ? <span className="text-[13px] text-muted">Cancelled: {j.cancelReason}</span> : null}
            </div>
          </Td>
          <Td>{j.workshop ?? <span className="text-muted">Not recorded</span>}</Td>
          <Td className="whitespace-nowrap">{formatDate(j.openedOn)}</Td>
          <Td className="whitespace-nowrap">{j.status === 'OPEN' ? <Status value={j.offRoad ? 'Still in' : 'Running'} tone="attention" /> : j.status === 'CANCELLED' ? <Status value="Cancelled" tone="neutral" /> : formatDate(j.closedOn)}</Td>
          <Td className="tabular-nums">{j.offRoad ? formatNumber(j.downtimeDays) : 'Kept running'}</Td>
          <Td className="tabular-nums">
            {j.status === 'CLOSED' ? (
              <div className="flex flex-col">
                <span>{formatRupees(j.totalCost)}</span>
                {j.billNo ? <span className="text-[13px] text-muted">Bill {j.billNo}</span> : null}
              </div>
            ) : null}
          </Td>
          <Td>
            {editable && j.status === 'OPEN' ? (
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => onClose(j)}>
                  Mark as back
                </Button>
                <Button variant="ghost" onClick={() => onCancel(j)}>
                  Cancel
                </Button>
              </div>
            ) : null}
          </Td>
        </tr>
      ))}
    </Table>
  );
}

// ------------------------------------------------------------------ one truck (on the vehicle page)
export function VehicleMaintenance({ vehicleId, registrationNo, editable }: { vehicleId: string; registrationNo: string; editable: boolean }) {
  const q = useQuery({ queryKey: ['maintenance', vehicleId], queryFn: () => api<VehicleMaintenanceData>(`/v1/maintenance/vehicles/${vehicleId}`) });
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Schedule | 'new' | null>(null);
  const [opening, setOpening] = useState(false);
  const [closing, setClosing] = useState<Job | null>(null);
  const [cancelling, setCancelling] = useState<Job | null>(null);
  const [removeError, setRemoveError] = useState<unknown>(null);

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const m = q.data;
  const remove = async (s: Schedule) => {
    if (!window.confirm(`Stop tracking ${KIND_LABEL[s.kind].toLowerCase()} for ${registrationNo}?`)) return;
    try {
      setRemoveError(null);
      await api(`/v1/maintenance/schedules/${s.id}`, { method: 'DELETE' });
      await Promise.all(refresh(vehicleId).map((k) => qc.invalidateQueries({ queryKey: k })));
    } catch (e) {
      setRemoveError(e);
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-semibold">Maintenance</h2>
          <p className="text-[14px] text-muted">
            Last 12 months: {m.lastYear.visits} workshop {m.lastYear.visits === 1 ? 'visit' : 'visits'}, {formatRupees(m.lastYear.cost)} spent, {m.lastYear.downtimeDays} {m.lastYear.downtimeDays === 1 ? 'day' : 'days'} off the road.
          </p>
        </div>
        {editable ? (
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setEditing('new')}>
              Set a service interval
            </Button>
            <Button variant="secondary" onClick={() => setOpening(true)}>
              Send to the workshop
            </Button>
          </div>
        ) : null}
      </div>
      <ErrorNote error={removeError} />
      {!m.schedules.length ? (
        <Empty title="No service intervals set">Set how often each service is done, by distance, days or both, and Viking shows when it falls due.</Empty>
      ) : (
        <Table head={['Service', 'Every', 'Last done', 'Next', '']}>
          {m.schedules.map((s) => (
            <tr key={s.id}>
              <Td className="font-medium">{KIND_LABEL[s.kind]}</Td>
              <Td>{interval(s)}</Td>
              <Td>{[s.lastDoneOn ? formatDate(s.lastDoneOn) : null, s.lastDoneKm != null ? `${formatNumber(s.lastDoneKm)} km` : null].filter(Boolean).join(', ') || <span className="text-muted">Not recorded</span>}</Td>
              <Td>
                <div className="flex flex-col gap-1">
                  <Status value={DUE_LABEL[s.due.state]} tone={DUE_TONE[s.due.state]} />
                  <span className="text-[13px] text-muted">{dueText(s.due)}</span>
                </div>
              </Td>
              <Td>
                {editable ? (
                  <div className="flex gap-2">
                    <Button variant="ghost" onClick={() => setEditing(s)}>
                      Change
                    </Button>
                    <Button variant="ghost" onClick={() => remove(s)}>
                      Remove
                    </Button>
                  </div>
                ) : null}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {m.jobs.length ? <JobsTable jobs={m.jobs} editable={editable} onClose={setClosing} onCancel={setCancelling} /> : null}
      {editing ? <ScheduleSheet vehicleId={vehicleId} odometerKm={m.odometerKm} schedule={editing === 'new' ? null : editing} taken={m.schedules.map((s) => s.kind)} onClose={() => setEditing(null)} /> : null}
      {opening ? <OpenJob vehicles={[{ id: vehicleId, registrationNo, odometerKm: m.odometerKm }]} onClose={() => setOpening(false)} /> : null}
      {closing ? <CloseJob job={closing} onClose={() => setClosing(null)} /> : null}
      {cancelling ? <CancelJob job={cancelling} onClose={() => setCancelling(null)} /> : null}
    </section>
  );
}

// ------------------------------------------------------------------ sheets
function ScheduleSheet({ vehicleId, odometerKm, schedule, taken, onClose }: { vehicleId: string; odometerKm: number; schedule: Schedule | null; taken: ServiceKind[]; onClose: () => void }) {
  const free = SERVICE_KINDS.filter((k) => k !== 'BREAKDOWN_REPAIR' && (k === schedule?.kind || !taken.includes(k)));
  const f = useFormState({
    kind: schedule?.kind ?? free[0] ?? 'OTHER',
    everyKm: schedule?.everyKm?.toString() ?? '',
    everyDays: schedule?.everyDays?.toString() ?? '',
    lastDoneOn: schedule?.lastDoneOn ?? '',
    lastDoneKm: schedule?.lastDoneKm?.toString() ?? '',
  });
  const save = useSave<object>('PUT', `/v1/maintenance/vehicles/${vehicleId}/schedules`, refresh(vehicleId), onClose);
  const num = (s: string) => (s === '' ? null : Number(s));
  const submit = () => save.mutate({ kind: f.values.kind, everyKm: num(f.values.everyKm), everyDays: num(f.values.everyDays), lastDoneOn: f.values.lastDoneOn || null, lastDoneKm: num(f.values.lastDoneKm) });
  return (
    <Sheet
      open
      title={schedule ? `Change ${KIND_LABEL[schedule.kind].toLowerCase()}` : 'Set a service interval'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit}>
            Save interval
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Service">
          {(id) => (
            <Select id={id} {...f.bind('kind')} disabled={!!schedule}>
              {free.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <p className="text-[14px] text-muted">Fill in a distance, a number of days, or both. It falls due at whichever comes first.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Every (km)" error={save.errors['everyKm']}>
            {(id) => <Input id={id} type="number" min={500} step={500} {...f.bind('everyKm')} />}
          </Field>
          <Field label="Every (days)" error={save.errors['everyDays']}>
            {(id) => <Input id={id} type="number" min={7} {...f.bind('everyDays')} />}
          </Field>
          <Field label="Last done on" error={save.errors['lastDoneOn']}>
            {(id) => <Input id={id} type="date" {...f.bind('lastDoneOn')} />}
          </Field>
          <Field label="Odometer then (km)" hint={`Now ${formatNumber(odometerKm)} km`} error={save.errors['lastDoneKm']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} {...f.bind('lastDoneKm')} />}
          </Field>
        </div>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

function OpenJob({ vehicles, onClose }: { vehicles: Array<{ id: string; registrationNo: string; odometerKm: number; status?: string }>; onClose: () => void }) {
  const f = useFormState({ vehicleId: vehicles.length === 1 ? vehicles[0]!.id : '', kind: 'GENERAL_SERVICE', description: '', workshop: '', openedOn: today(), odometerKm: '', offRoad: 'yes' });
  const save = useSave<object>('POST', '/v1/maintenance/jobs', refresh(f.values.vehicleId), onClose);
  const picked = vehicles.find((v) => v.id === f.values.vehicleId);
  const submit = () => {
    const { offRoad, odometerKm, ...rest } = f.values;
    save.mutate({ ...clean(rest), offRoad: offRoad === 'yes', ...(odometerKm ? { odometerKm: Number(odometerKm) } : {}) });
  };
  return (
    <Sheet
      open
      title={vehicles.length === 1 ? `Send ${vehicles[0]!.registrationNo} to the workshop` : 'Send a truck to the workshop'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit}>
            Record workshop visit
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {vehicles.length > 1 ? (
          <Field label="Truck" error={save.errors['vehicleId']}>
            {(id) => (
              <Select id={id} {...f.bind('vehicleId')} required>
                <option value="">Choose a truck</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registrationNo}
                    {v.status && v.status !== 'AVAILABLE' ? ` (${humanize(v.status).toLowerCase()})` : ''}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <Field label="Work">
          {(id) => (
            <Select id={id} {...f.bind('kind')}>
              {SERVICE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="What is being done" error={save.errors['description']}>
          {(id) => <Input id={id} placeholder="For example: 60,000 km service, front brake shoes" {...f.bind('description')} required />}
        </Field>
        <Field label="Workshop" error={save.errors['workshop']}>
          {(id) => <Input id={id} {...f.bind('workshop')} />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Went in on" error={save.errors['openedOn']}>
            {(id) => <Input id={id} type="date" {...f.bind('openedOn')} required />}
          </Field>
          <Field label="Odometer (km)" hint={picked ? `Last known ${formatNumber(picked.odometerKm)} km` : undefined} error={save.errors['odometerKm']}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} {...f.bind('odometerKm')} />}
          </Field>
        </div>
        <Field label="Can the truck keep running?">
          {(id) => (
            <Select id={id} {...f.bind('offRoad')}>
              <option value="yes">No, it stays in the workshop (kept off trips until back)</option>
              <option value="no">Yes, small job done on the way</option>
            </Select>
          )}
        </Field>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

function CloseJob({ job, onClose }: { job: Job; onClose: () => void }) {
  const f = useFormState({ closedOn: today(), partsCost: '', labourCost: '', billNo: '', odometerKm: job.odometerKm?.toString() ?? '', note: '' });
  const save = useSave<object>('POST', `/v1/maintenance/jobs/${job.id}/close`, refresh(job.vehicleId), onClose);
  const n = (s: string) => (s === '' ? 0 : Number(s));
  const total = n(f.values.partsCost) + n(f.values.labourCost);
  const submit = () => {
    const { partsCost, labourCost, odometerKm, ...rest } = f.values;
    save.mutate({ ...clean(rest), partsCost: n(partsCost), labourCost: n(labourCost), ...(odometerKm ? { odometerKm: Number(odometerKm) } : {}) });
  };
  return (
    <Sheet
      open
      title={job.offRoad ? 'Truck back from the workshop' : 'Job done'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={submit}>
            Save and close the visit
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="text-[15px]">
          {KIND_LABEL[job.kind]}: {job.description}. In since {formatDate(job.openedOn)}.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Back on" error={save.errors['closedOn']}>
            {(id) => <Input id={id} type="date" min={job.openedOn} {...f.bind('closedOn')} required />}
          </Field>
          <Field label="Odometer (km)" error={save.errors['odometerKm']}>
            {(id) => <Input id={id} type="number" min={job.odometerKm ?? 0} {...f.bind('odometerKm')} />}
          </Field>
          <Field label="Parts (₹)" error={save.errors['partsCost']}>
            {(id) => <Input id={id} type="number" min={0} step="0.01" {...f.bind('partsCost')} />}
          </Field>
          <Field label="Labour (₹)" error={save.errors['labourCost']}>
            {(id) => <Input id={id} type="number" min={0} step="0.01" {...f.bind('labourCost')} />}
          </Field>
        </div>
        <p className="text-[15px] font-medium tabular-nums">Total {formatRupees(total)}</p>
        <Field label="Workshop bill number" error={save.errors['billNo']}>
          {(id) => <Input id={id} {...f.bind('billNo')} />}
        </Field>
        <Field label="Note" error={save.errors['note']}>
          {(id) => <Input id={id} {...f.bind('note')} />}
        </Field>
        <p className="text-[13px] text-muted">Once closed, the visit and its cost cannot be changed. If this work has a service interval, its next due date and distance start from here.</p>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

function CancelJob({ job, onClose }: { job: Job; onClose: () => void }) {
  const f = useFormState({ reason: '' });
  const save = useSave<object>('POST', `/v1/maintenance/jobs/${job.id}/cancel`, refresh(job.vehicleId), onClose);
  return (
    <Sheet
      open
      title="Cancel workshop visit"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep it
          </Button>
          <Button variant="danger" busy={save.isPending} onClick={() => save.mutate(f.values)}>
            Cancel the visit
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(f.values); }}>
        <p className="text-[15px]">
          {KIND_LABEL[job.kind]}: {job.description}. The visit stays on record as cancelled{job.offRoad ? ', and the truck can be given trips again' : ''}.
        </p>
        <Field label="Why" error={save.errors['reason']}>
          {(id) => <Input id={id} {...f.bind('reason')} required />}
        </Field>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}
