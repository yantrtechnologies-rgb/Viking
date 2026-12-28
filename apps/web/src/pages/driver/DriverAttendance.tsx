import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '../../lib/session';
import { LEAVE_KINDS, leaveDayList, type AttendanceStatus, type LeaveBalance, type LeaveKind, type LeaveStatus } from '@viking/domain';
import { api } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { Button, ErrorNote, Field, Input, Loading, Select, Status } from '../../components/ui';

/** Attendance and leave in the driver app: one button for the day, and a short leave form. */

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
  kind: LeaveKind;
  fromDay: string;
  toDay: string;
  days: number;
  reason: string;
  status: LeaveStatus;
  decisionNote: string | null;
}
interface Mine {
  today: string;
  todayRow: Day | null;
  balanceYear: string;
  balances: LeaveBalance[];
  leave: Leave[];
}

const KEY = ['my-attendance'];
const KIND_LABEL: Record<LeaveKind, string> = { CASUAL: 'Casual leave', SICK: 'Sick leave', EARNED: 'Earned leave', UNPAID: 'Unpaid leave' };
const LEAVE_LABEL: Record<LeaveStatus, string> = { PENDING: 'Waiting for the office', APPROVED: 'Approved', REJECTED: 'Turned down', CANCELLED: 'Cancelled' };
const LEAVE_TONE = { PENDING: 'attention', APPROVED: 'done', REJECTED: 'exception', CANCELLED: 'neutral' } as const;
const STATUS_LABEL: Record<AttendanceStatus, string> = { PRESENT: 'present', HALF_DAY: 'half day', ABSENT: 'absent', ON_LEAVE: 'on leave', WEEKLY_OFF: 'weekly off', HOLIDAY: 'holiday' };
const timeFmt = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
const time = (iso: string | null) => (iso ? timeFmt.format(new Date(iso)) : '');
const days = (n: number) => `${formatNumber(n)} ${n === 1 ? 'day' : 'days'}`;
const span = (l: Pick<Leave, 'fromDay' | 'toDay'>) => (l.fromDay === l.toDay ? formatDate(l.fromDay) : `${formatDate(l.fromDay)} to ${formatDate(l.toDay)}`);
const useMine = () => useQuery({ queryKey: KEY, queryFn: () => api<Mine>('/v1/me/attendance') });

/** Shown above the driver's trips: today's attendance with one large button. */
/** Attendance is shown only where the company's plan includes it. */
export function AttendanceCard() {
  const { has } = useSession();
  return has('ATTENDANCE') ? <AttendanceCardOnPlan /> : null;
}

function AttendanceCardOnPlan() {
  const qc = useQueryClient();
  const q = useMine();
  const mark = useMutation({
    mutationFn: (what: 'check-in' | 'check-out') => api(`/v1/me/attendance/${what}`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
  // Attendance needs signal; without it the card stays out of the way of the trips.
  if (q.isLoading || q.error || !q.data) return null;
  const t = q.data.todayRow;
  const canIn = !t?.checkInAt && t?.source !== 'LEAVE';
  const canOut = !!t?.checkInAt && !t.checkOutAt;
  return (
    <section className="flex flex-col gap-3 border border-rule bg-surface px-4 py-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[18px] font-semibold">Attendance today</h2>
        <Link to="/driver/leave" className="shrink-0 text-[14px] text-route underline">
          Leave
        </Link>
      </div>
      <p className="text-[15px]">
        {!t
          ? 'You have not checked in yet.'
          : t.source === 'LEAVE'
            ? 'You are on approved leave today.'
            : t.checkInAt
              ? `Checked in at ${time(t.checkInAt)}${t.checkOutAt ? `, checked out at ${time(t.checkOutAt)}` : ''}.`
              : `The office marked you ${STATUS_LABEL[t.status]}.`}
      </p>
      {canIn || canOut ? (
        <Button className="h-12 text-[16px]" busy={mark.isPending} onClick={() => mark.mutate(canIn ? 'check-in' : 'check-out')}>
          {canIn ? 'Check in' : 'Check out'}
        </Button>
      ) : null}
      <ErrorNote error={mark.error} />
    </section>
  );
}

export function DriverLeave() {
  const qc = useQueryClient();
  const q = useMine();
  const [form, setForm] = useState({ kind: 'CASUAL' as LeaveKind, fromDay: '', toDay: '', reason: '' });
  const done = () => qc.invalidateQueries({ queryKey: KEY });
  const ask = useMutation({
    mutationFn: () => api('/v1/me/leave', { method: 'POST', body: { ...form, toDay: form.toDay || form.fromDay } }),
    onSuccess: () => {
      setForm((f) => ({ ...f, fromDay: '', toDay: '', reason: '' }));
      return done();
    },
  });
  const cancel = useMutation({ mutationFn: (id: string) => api(`/v1/me/leave/${id}/cancel`, { method: 'POST' }), onSuccess: done });
  if (q.isLoading) return <Loading label="Loading your leave" />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const d = q.data;
  const last = form.toDay || form.fromDay;
  const count = form.fromDay && last >= form.fromDay ? leaveDayList(form.fromDay, last).length : 0;
  return (
    <>
      <Link to="/driver" className="flex items-center gap-1 text-[15px] text-route">
        <ChevronLeft className="size-4" aria-hidden /> Your trips
      </Link>
      <h1 className="text-[22px] font-semibold">Leave</h1>
      <dl className="grid grid-cols-3 gap-2 border-y border-rule py-4">
        {d.balances.map((b) => (
          <div key={b.kind}>
            <dt className="text-[13px] text-muted">{KIND_LABEL[b.kind].replace(' leave', '')}</dt>
            <dd className="text-[20px] font-semibold tabular-nums">
              {formatNumber(Math.max(b.left, 0))} <span className="text-[13px] font-normal text-muted">of {formatNumber(b.allowed)}</span>
            </dd>
          </div>
        ))}
      </dl>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          ask.mutate();
        }}
      >
        <h2 className="text-[18px] font-semibold">Ask for leave</h2>
        <Field label="Kind of leave">
          {(id) => (
            <Select id={id} className="h-12" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as LeaveKind })}>
              {LEAVE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="First day">{(id) => <Input id={id} className="h-12" type="date" value={form.fromDay} onChange={(e) => setForm({ ...form, fromDay: e.target.value })} required />}</Field>
          <Field label="Last day">{(id) => <Input id={id} className="h-12" type="date" min={form.fromDay} value={form.toDay} onChange={(e) => setForm({ ...form, toDay: e.target.value })} />}</Field>
        </div>
        {count ? <p className="text-[15px] tabular-nums">This uses {days(count)}. Sundays are not counted.</p> : null}
        <Field label="Reason">{(id) => <Input id={id} className="h-12" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} required />}</Field>
        <ErrorNote error={ask.error ?? cancel.error} />
        <Button className="h-12 text-[16px]" type="submit" busy={ask.isPending}>
          Send to the office
        </Button>
      </form>
      {d.leave.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-[18px] font-semibold">Your requests</h2>
          <ul className="flex flex-col divide-y divide-rule-soft border-y border-rule">
            {d.leave.map((l) => (
              <li key={l.id} className="flex flex-col gap-1.5 py-3">
                <span className="text-[15px] font-medium">
                  {span(l)} <span className="font-normal text-muted">({days(l.days)}, {KIND_LABEL[l.kind].toLowerCase()})</span>
                </span>
                <div>
                  <Status value={LEAVE_LABEL[l.status]} tone={LEAVE_TONE[l.status]} />
                </div>
                {l.decisionNote ? <span className="text-[14px] text-muted">{l.decisionNote}</span> : null}
                {l.status === 'PENDING' || (l.status === 'APPROVED' && l.fromDay > d.today) ? (
                  <button className="self-start text-[14px] text-route underline" disabled={cancel.isPending} onClick={() => cancel.mutate(l.id)}>
                    Cancel this request
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
