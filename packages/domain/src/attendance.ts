/**
 * Staff attendance and leave: daily attendance (self check-in or marked by the office),
 * leave requests with approval, and yearly leave balances.
 */
import { z } from 'zod';

export const ATTENDANCE_STATUSES = ['PRESENT', 'HALF_DAY', 'ABSENT', 'ON_LEAVE', 'WEEKLY_OFF', 'HOLIDAY'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
/** What the office can mark by hand; leave is recorded by approving a leave request. */
export const MARKABLE_STATUSES = ['PRESENT', 'HALF_DAY', 'ABSENT', 'WEEKLY_OFF', 'HOLIDAY'] as const;

export const LEAVE_KINDS = ['CASUAL', 'SICK', 'EARNED', 'UNPAID'] as const;
export type LeaveKind = (typeof LEAVE_KINDS)[number];
export const PAID_LEAVE_KINDS = ['CASUAL', 'SICK', 'EARNED'] as const;
export type PaidLeaveKind = (typeof PAID_LEAVE_KINDS)[number];
export const LEAVE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];

/** Days a year for each kind of paid leave until the company sets its own. */
export const DEFAULT_LEAVE_ALLOWANCE: Record<PaidLeaveKind, number> = { CASUAL: 12, SICK: 12, EARNED: 15 };
/** How far back the office may correct attendance. */
export const ATTENDANCE_EDIT_DAYS = 45;
export const MAX_LEAVE_SPAN_DAYS = 60;

const day = z.iso.date();

export const leaveRequestSchema = z
  .object({ kind: z.enum(LEAVE_KINDS), fromDay: day, toDay: day, reason: z.string().trim().min(3).max(500) })
  .refine((l) => l.fromDay <= l.toDay, { message: 'The last day cannot be before the first', path: ['toDay'] })
  .refine((l) => l.fromDay.slice(0, 4) === l.toDay.slice(0, 4), { message: 'Ask separately for each calendar year', path: ['toDay'] });

export const leaveApproveSchema = z.object({ note: z.string().trim().max(500).optional() });
export const leaveRejectSchema = z.object({ note: z.string().trim().min(3).max(500) });

export const attendanceMarkSchema = z.object({
  userId: z.uuid(),
  day,
  status: z.enum(MARKABLE_STATUSES),
  note: z.string().trim().max(300).optional(),
});

const allowance = z.number().int().min(0).max(60);
export const leaveAllowanceSchema = z.object({ CASUAL: allowance, SICK: allowance, EARNED: allowance });

export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

const DAY_MS = 86_400_000;
const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const addDaysIso = (iso: string, n: number) => new Date(at(iso) + n * DAY_MS).toISOString().slice(0, 10);

/** The days a leave request uses: every day from first to last, Sundays (the weekly off) left out. */
export function leaveDayList(fromDay: string, toDay: string): string[] {
  const out: string[] = [];
  for (let t = at(fromDay); t <= at(toDay); t += DAY_MS) {
    if (new Date(t).getUTCDay() !== 0) out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

export interface LeaveBalance {
  kind: PaidLeaveKind;
  allowed: number;
  used: number;
  pending: number;
  /** What can still be asked for: allowed, less approved and waiting requests. */
  left: number;
}

export function leaveBalances(
  allowed: Record<PaidLeaveKind, number>,
  requests: ReadonlyArray<{ kind: string; status: string; days: number }>,
): LeaveBalance[] {
  return PAID_LEAVE_KINDS.map((kind) => {
    const of = (status: string) => requests.filter((r) => r.kind === kind && r.status === status).reduce((s, r) => s + r.days, 0);
    const used = of('APPROVED');
    const pending = of('PENDING');
    return { kind, allowed: allowed[kind], used, pending, left: allowed[kind] - used - pending };
  });
}

/** First and last day of a month given as YYYY-MM. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}
