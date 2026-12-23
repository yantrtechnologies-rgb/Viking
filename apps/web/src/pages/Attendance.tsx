import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { LEAVE_KINDS, MARKABLE_STATUSES, leaveDayList, type AttendanceStatus, type LeaveBalance, type LeaveKind, type LeaveStatus } from '@viking/domain';
import { api } from '../lib/api';
import { clean, useFormState, useSave } from '../lib/form';
import { formatDate, formatNumber } from '../lib/format';
import { useSession } from '../lib/session';
import { Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Select, Sheet, Status, Table, Td } from '../components/ui';

interface Day {
  day: string;
  status: AttendanceStatus;
  source: 'SELF' | 'OFFICE' | 'LEAVE';
  checkInAt: string | null;
  checkOutAt: string | null;
  note: string | null;
}
interface Leave {
  id: string;
  userId: string;
  kind: LeaveKind;
  fromDay: string;
  toDay: string;
  days: number;
  reason: string;
  status: LeaveStatus;
  decisionNote: string | null;
  fullName?: string;
  mine?: boolean;
}
interface Mine {
  today: string;
  month: string;
  todayRow: Day | null;
  days: Day[];
  balanceYear: string;
  balances: LeaveBalance[];
  leave: Leave[];
}
interface TeamDay {
  day: string;
  today: string;
  editableFrom: string;
  summary: { people: number; present: number; onLeave: number; absent: number; notMarked: number };
  items: Array<{ userId: string; fullName: string; employeeCode: string | null; status: AttendanceStatus | null; source: string | null; checkInAt: string | null; checkOutAt: string | null; note: string | null }>;
}
interface TeamMonth {
  month: string;
  items: Array<{ userId: string; fullName: string; employeeCode: string | null; present: number; halfDays: number; absent: number; onLeave: number; off: number; worked: number }>;
}

const STATUS_LABEL: Record<AttendanceStatus, string> = { PRESENT: 'Present', HALF_DAY: 'Half day', ABSENT: 'Absent', ON_LEAVE: 'On leave', WEEKLY_OFF: 'Weekly off', HOLIDAY: 'Holiday' };
const STATUS_TONE = { PRESENT: 'done', HALF_DAY: 'attention', ABSENT: 'exception', ON_LEAVE: 'neutral', WEEKLY_OFF: 'neutral', HOLIDAY: 'neutral' } as const;
const KIND_LABEL: Record<LeaveKind, string> = { CASUAL: 'Casual leave', SICK: 'Sick leave', EARNED: 'Earned leave', UNPAID: 'Unpaid leave' };
const LEAVE_LABEL: Record<LeaveStatus, string> = { PENDING: 'Waiting for a decision', APPROVED: 'Approved', REJECTED: 'Turned down', CANCELLED: 'Cancelled' };
const LEAVE_TONE = { PENDING: 'attention', APPROVED: 'done', REJECTED: 'exception', CANCELLED: 'neutral' } as const;
const timeFmt = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
const time = (iso: string | null) => (iso ? timeFmt.format(new Date(iso)) : '');
const days = (n: number) => `${formatNumber(n)} ${n === 1 ? 'day' : 'days'}`;
const span = (l: Pick<Leave, 'fromDay' | 'toDay'>) => (l.fromDay === l.toDay ? formatDate(l.fromDay) : `${formatDate(l.fromDay)} to ${formatDate(l.toDay)}`);
const MINE = ['my-attendance'];
const TEAM = [['team-attendance'], ['team-leave'], ['team-month'], ['inbox']];

function Tabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: ReadonlyArray<readonly [T, string]> }) {
  return (
    <div role="tablist" aria-label="What to show" className="flex w-fit flex-wrap border border-rule">
      {options.map(([v, label]) => (
        <button key={v} role="tab" aria-selected={value === v} className={value === v ? 'bg-ink px-3 py-1.5 text-[14px] font-medium text-white' : 'px-3 py-1.5 text-[14px]'} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ my attendance
export function MyAttendance() {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const q = useQuery({ queryKey: MINE, queryFn: () => api<Mine>('/v1/me/attendance') });
  const mark = useMutation({
    mutationFn: (what: 'check-in' | 'check-out') => api(`/v1/me/attendance/${what}`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: MINE }),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api(`/v1/me/leave/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: MINE }),
  });
  const d = q.data;
  const t = d?.todayRow;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="My attendance" description="Check in when you start work and check out when you finish. Ask for leave here and see how many days you have left." actions={<Button variant="secondary" onClick={() => setAsking(true)}>Ask for leave</Button>} />
      {q.isLoading ? (
        <Loading />
      ) : q.error || !d ? (
        <ErrorNote error={q.error} />
      ) : (
        <>
          <section className="flex flex-wrap items-center justify-between gap-4 border border-rule p-5">
            <div className="flex flex-col gap-1">
              <h2 className="text-[18px] font-semibold">Today, {formatDate(d.today)}</h2>
              <p className="text-[15px]">
                {!t
                  ? 'You have not checked in yet.'
                  : t.status === 'ON_LEAVE'
                    ? `You are on leave today${t.note ? ` (${t.note.toLowerCase()})` : ''}.`
                    : t.checkInAt
                      ? `Checked in at ${time(t.checkInAt)}${t.checkOutAt ? `, checked out at ${time(t.checkOutAt)}` : ''}.`
                      : `Marked ${STATUS_LABEL[t.status].toLowerCase()} by the office.`}
              </p>
            </div>
            {!t?.checkInAt && t?.source !== 'LEAVE' ? (
              <Button busy={mark.isPending} onClick={() => mark.mutate('check-in')}>
                Check in
              </Button>
            ) : t?.checkInAt && !t.checkOutAt ? (
              <Button busy={mark.isPending} onClick={() => mark.mutate('check-out')}>
                Check out
              </Button>
            ) : null}
          </section>
          <ErrorNote error={mark.error ?? cancel.error} />
          <section className="flex flex-col gap-3">
            <h2 className="text-[18px] font-semibold">Leave left in {d.balanceYear}</h2>
            <dl className="grid grid-cols-3 gap-y-4 border-y border-rule py-5">
              {d.balances.map((b) => (
                <div key={b.kind} className="pr-4">
                  <dt className="text-[13px] text-muted">{KIND_LABEL[b.kind]}</dt>
                  <dd className="text-[22px] font-semibold tabular-nums">
                    {formatNumber(Math.max(b.left, 0))} <span className="text-[14px] font-normal text-muted">of {formatNumber(b.allowed)}</span>
                  </dd>
                  {b.pending ? <dd className="text-[13px] text-muted">{days(b.pending)} waiting for a decision</dd> : null}
                </div>
              ))}
            </dl>
          </section>
          <section className="flex flex-col gap-3">
            <h2 className="text-[18px] font-semibold">My leave</h2>
            {!d.leave.length ? (
              <Empty title="You have not asked for leave">Use “Ask for leave”. Your manager decides, and you see the answer here.</Empty>
            ) : (
              <Table head={['Days', 'Kind', 'Reason', 'Answer', '']}>
                {d.leave.map((l) => (
                  <tr key={l.id}>
                    <Td className="whitespace-nowrap">
                      {span(l)} <span className="text-[13px] text-muted">({days(l.days)})</span>
                    </Td>
                    <Td>{KIND_LABEL[l.kind]}</Td>
                    <Td>{l.reason}</Td>
                    <Td>
                      <div className="flex flex-col gap-1">
                        <Status value={LEAVE_LABEL[l.status]} tone={LEAVE_TONE[l.status]} />
                        {l.decisionNote ? <span className="text-[13px] text-muted">{l.decisionNote}</span> : null}
                      </div>
                    </Td>
                    <Td>
                      {l.status === 'PENDING' || (l.status === 'APPROVED' && l.fromDay > d.today) ? (
                        <Button variant="ghost" busy={cancel.isPending && cancel.variables === l.id} onClick={() => cancel.mutate(l.id)} aria-label={`Cancel leave from ${formatDate(l.fromDay)}`}>
                          Cancel
                        </Button>
                      ) : null}
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </section>
          <section className="flex flex-col gap-3">
            <h2 className="text-[18px] font-semibold">This month</h2>
            {!d.days.length ? (
              <Empty title="Nothing recorded this month yet">Each day you check in shows here.</Empty>
            ) : (
              <Table head={['Day', 'Status', 'In', 'Out', 'Note']}>
                {[...d.days].reverse().map((r) => (
                  <tr key={r.day}>
                    <Td className="whitespace-nowrap">{formatDate(r.day)}</Td>
                    <Td>
                      <Status value={STATUS_LABEL[r.status]} tone={STATUS_TONE[r.status]} />
                    </Td>
                    <Td className="tabular-nums">{time(r.checkInAt)}</Td>
                    <Td className="tabular-nums">{time(r.checkOutAt)}</Td>
                    <Td className="text-[14px] text-muted">{r.note ?? (r.source === 'OFFICE' ? 'Marked by the office' : '')}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </section>
        </>
      )}
      {asking && d ? <AskLeave balances={d.balances} today={d.today} onClose={() => setAsking(false)} /> : null}
    </div>
  );
}

function AskLeave({ balances, today, onClose }: { balances: LeaveBalance[]; today: string; onClose: () => void }) {
  const f = useFormState({ kind: 'CASUAL', fromDay: today, toDay: today, reason: '' });
  const save = useSave<object>('POST', '/v1/me/leave', [MINE], onClose);
  const v = f.values;
  const count = v.fromDay && v.toDay && v.fromDay <= v.toDay ? leaveDayList(v.fromDay, v.toDay).length : 0;
  const left = balances.find((b) => b.kind === v.kind)?.left;
  return (
    <Sheet
      open
      title="Ask for leave"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} onClick={() => save.mutate(clean(v))}>
            Send request
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(clean(v)); }}>
        <Field label="Kind of leave" hint={left != null ? `${days(Math.max(left, 0))} left this year.` : 'Unpaid leave does not use your leave balance.'}>
          {(id, d) => (
            <Select id={id} aria-describedby={d} {...f.bind('kind')}>
              {LEAVE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="First day" error={save.errors['fromDay']}>
            {(id) => <Input id={id} type="date" {...f.bind('fromDay')} required />}
          </Field>
          <Field label="Last day" error={save.errors['toDay']}>
            {(id) => <Input id={id} type="date" min={v.fromDay} {...f.bind('toDay')} required />}
          </Field>
        </div>
        <p className="text-[15px] tabular-nums">{count ? `This uses ${days(count)}. Sundays are not counted.` : 'Choose the first and last day.'}</p>
        <Field label="Reason" error={save.errors['reason']}>
          {(id) => <Input id={id} {...f.bind('reason')} required />}
        </Field>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

// ------------------------------------------------------------------ everyone
type View = 'DAY' | 'LEAVE' | 'MONTH';

export function Attendance() {
  const { can } = useSession();
  const editable = can('attendance:write');
  const [view, setView] = useState<View>('DAY');
  const [allowances, setAllowances] = useState(false);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Attendance"
        description="Who is at work, who is on leave, and leave waiting for your decision. People mark their own day; you can correct it for the last 45 days."
        actions={editable ? <Button variant="secondary" onClick={() => setAllowances(true)}>Leave days a year</Button> : undefined}
      />
      <Tabs value={view} onChange={setView} options={[['DAY', 'By day'], ['LEAVE', 'Leave requests'], ['MONTH', 'Month summary']]} />
      {view === 'DAY' ? <DayView editable={editable} /> : view === 'LEAVE' ? <LeaveView editable={editable} /> : <MonthView />}
      {allowances ? <Allowances onClose={() => setAllowances(false)} /> : null}
    </div>
  );
}

function DayView({ editable }: { editable: boolean }) {
  const qc = useQueryClient();
  const [day, setDay] = useState('');
  const q = useQuery({ queryKey: ['team-attendance', day], queryFn: () => api<TeamDay>(`/v1/attendance${day ? `?day=${day}` : ''}`) });
  const mark = useMutation({
    mutationFn: (body: { userId: string; day: string; status: string }) => api('/v1/attendance', { method: 'PUT', body }),
    onSuccess: () => Promise.all(TEAM.map((k) => qc.invalidateQueries({ queryKey: k }))),
  });
  const d = q.data;
  const canEdit = editable && !!d && d.day <= d.today && d.day >= d.editableFrom;
  return (
    <>
      <div className="flex flex-wrap items-end gap-6">
        <Field label="Day">{(id) => <Input id={id} type="date" max={d?.today} value={day || d?.day || ''} onChange={(e) => setDay(e.target.value)} />}</Field>
        {d ? (
          <p className="pb-2 text-[15px] tabular-nums">
            {formatNumber(d.summary.present)} at work, {formatNumber(d.summary.onLeave)} on leave, {formatNumber(d.summary.absent)} absent, {formatNumber(d.summary.notMarked)} not marked, of {formatNumber(d.summary.people)}.
          </p>
        ) : null}
      </div>
      <ErrorNote error={mark.error} />
      {q.isLoading ? (
        <Loading />
      ) : q.error || !d ? (
        <ErrorNote error={q.error} />
      ) : (
        <Table head={['Person', 'Status', 'In', 'Out', ...(canEdit ? ['Correct it'] : [])]}>
          {d.items.map((i) => (
            <tr key={i.userId}>
              <Td>
                <div className="flex flex-col">
                  <span className="font-medium">{i.fullName}</span>
                  {i.employeeCode ? <span className="text-[13px] text-muted">{i.employeeCode}</span> : null}
                </div>
              </Td>
              <Td>
                <div className="flex flex-col gap-1">
                  {i.status ? <Status value={STATUS_LABEL[i.status]} tone={STATUS_TONE[i.status]} /> : <span className="text-muted">Not marked</span>}
                  {i.note ? <span className="text-[13px] text-muted">{i.note}</span> : i.source === 'OFFICE' ? <span className="text-[13px] text-muted">Marked by the office</span> : null}
                </div>
              </Td>
              <Td className="tabular-nums">{time(i.checkInAt)}</Td>
              <Td className="tabular-nums">{time(i.checkOutAt)}</Td>
              {canEdit ? (
                <Td>
                  <Select
                    aria-label={`Mark ${i.fullName}`}
                    value=""
                    disabled={mark.isPending}
                    onChange={(e) => e.target.value && mark.mutate({ userId: i.userId, day: d.day, status: e.target.value })}
                  >
                    <option value="">Mark as</option>
                    {MARKABLE_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                  </Select>
                </Td>
              ) : null}
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

function LeaveView({ editable }: { editable: boolean }) {
  const q = useQuery({ queryKey: ['team-leave'], queryFn: () => api<{ items: Leave[] }>('/v1/leave') });
  const [deciding, setDeciding] = useState<{ leave: Leave; approve: boolean } | null>(null);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorNote error={q.error} />;
  const items = [...(q.data?.items ?? [])].sort((a, b) => (a.status === 'PENDING' ? 0 : 1) - (b.status === 'PENDING' ? 0 : 1));
  if (!items.length) return <Empty title="Nobody has asked for leave">Requests from your staff show here, waiting ones first.</Empty>;
  return (
    <>
      <Table head={['Person', 'Days', 'Kind', 'Reason', 'Answer', '']}>
        {items.map((l) => (
          <tr key={l.id}>
            <Td className="font-medium">{l.fullName}</Td>
            <Td className="whitespace-nowrap">
              {span(l)} <span className="text-[13px] text-muted">({days(l.days)})</span>
            </Td>
            <Td>{KIND_LABEL[l.kind]}</Td>
            <Td>{l.reason}</Td>
            <Td>
              <div className="flex flex-col gap-1">
                <Status value={LEAVE_LABEL[l.status]} tone={LEAVE_TONE[l.status]} />
                {l.decisionNote ? <span className="text-[13px] text-muted">{l.decisionNote}</span> : null}
              </div>
            </Td>
            <Td>
              {editable && l.status === 'PENDING' ? (
                l.mine ? (
                  <span className="text-[13px] text-muted">Someone else decides your own leave</span>
                ) : (
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => setDeciding({ leave: l, approve: true })} aria-label={`Approve leave for ${l.fullName}`}>
                      Approve
                    </Button>
                    <Button variant="ghost" onClick={() => setDeciding({ leave: l, approve: false })} aria-label={`Turn down leave for ${l.fullName}`}>
                      Turn down
                    </Button>
                  </div>
                )
              ) : null}
            </Td>
          </tr>
        ))}
      </Table>
      {deciding ? <Decide {...deciding} onClose={() => setDeciding(null)} /> : null}
    </>
  );
}

function Decide({ leave, approve, onClose }: { leave: Leave; approve: boolean; onClose: () => void }) {
  const f = useFormState({ note: '' });
  const save = useSave<object>('POST', `/v1/leave/${leave.id}/${approve ? 'approve' : 'reject'}`, TEAM, onClose);
  const submit = () => save.mutate(clean(f.values));
  return (
    <Sheet
      open
      title={approve ? 'Approve leave' : 'Turn down leave'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} variant={approve ? 'primary' : 'danger'} onClick={submit}>
            {approve ? 'Approve leave' : 'Turn down leave'}
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="text-[15px]">
          {leave.fullName}: {KIND_LABEL[leave.kind].toLowerCase()}, {span(leave)} ({days(leave.days)}). {leave.reason}
        </p>
        <Field label={approve ? 'Note (optional)' : 'Why is it turned down?'} hint={approve ? 'The days show as on leave on their attendance straight away.' : 'They see this reason.'} error={save.errors['note']}>
          {(id, d) => <Input id={id} aria-describedby={d} {...f.bind('note')} required={!approve} />}
        </Field>
        <ErrorNote error={save.error} />
      </form>
    </Sheet>
  );
}

function MonthView() {
  const [month, setMonth] = useState('');
  const q = useQuery({ queryKey: ['team-month', month], queryFn: () => api<TeamMonth>(`/v1/attendance/summary${month ? `?month=${month}` : ''}`) });
  return (
    <>
      <div className="w-fit">
        <Field label="Month">{(id) => <Input id={id} type="month" value={month || q.data?.month || ''} onChange={(e) => setMonth(e.target.value)} />}</Field>
      </div>
      {q.isLoading ? (
        <Loading />
      ) : q.error || !q.data ? (
        <ErrorNote error={q.error} />
      ) : (
        <Table head={['Person', 'Days worked', 'Present', 'Half days', 'On leave', 'Absent', 'Offs and holidays']}>
          {q.data.items.map((i) => (
            <tr key={i.userId}>
              <Td>
                <div className="flex flex-col">
                  <span className="font-medium">{i.fullName}</span>
                  {i.employeeCode ? <span className="text-[13px] text-muted">{i.employeeCode}</span> : null}
                </div>
              </Td>
              <Td className="font-medium tabular-nums">{formatNumber(i.worked)}</Td>
              <Td className="tabular-nums">{formatNumber(i.present)}</Td>
              <Td className="tabular-nums">{formatNumber(i.halfDays)}</Td>
              <Td className="tabular-nums">{formatNumber(i.onLeave)}</Td>
              <Td className="tabular-nums">{formatNumber(i.absent)}</Td>
              <Td className="tabular-nums">{formatNumber(i.off)}</Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

function Allowances({ onClose }: { onClose: () => void }) {
  const q = useQuery({ queryKey: ['leave-allowances'], queryFn: () => api<Record<'CASUAL' | 'SICK' | 'EARNED', number>>('/v1/leave-allowances') });
  return (
    <Sheet open title="Leave days a year" onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      {q.isLoading ? <Loading /> : q.error || !q.data ? <ErrorNote error={q.error} /> : <AllowanceForm initial={q.data} onClose={onClose} />}
    </Sheet>
  );
}

function AllowanceForm({ initial, onClose }: { initial: Record<'CASUAL' | 'SICK' | 'EARNED', number>; onClose: () => void }) {
  const f = useFormState({ CASUAL: String(initial.CASUAL), SICK: String(initial.SICK), EARNED: String(initial.EARNED) });
  const save = useSave<object>('PUT', '/v1/leave-allowances', [['leave-allowances'], MINE], onClose);
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate({ CASUAL: Number(f.values.CASUAL), SICK: Number(f.values.SICK), EARNED: Number(f.values.EARNED) }); }}>
      <p className="text-[15px]">How many paid leave days each person gets in a calendar year. It applies to everyone from now on; leave already approved stays.</p>
      {(['CASUAL', 'SICK', 'EARNED'] as const).map((k) => (
        <Field key={k} label={KIND_LABEL[k]} error={save.errors[k]}>
          {(id) => <Input id={id} type="number" min={0} max={60} {...f.bind(k)} required />}
        </Field>
      ))}
      <ErrorNote error={save.error} />
      <div>
        <Button busy={save.isPending} type="submit">
          Save leave days
        </Button>
      </div>
    </form>
  );
}
