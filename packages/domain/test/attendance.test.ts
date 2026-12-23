import { describe, expect, it } from 'vitest';
import { DEFAULT_LEAVE_ALLOWANCE, leaveBalances, leaveDayList, leaveRequestSchema, monthRange } from '../src/index.js';

describe('leave days', () => {
  it('counts every day from first to last, leaving out Sundays', () => {
    // 2026-12-25 is a Friday, so the 27th is a Sunday.
    expect(leaveDayList('2026-12-25', '2026-12-28')).toEqual(['2026-12-25', '2026-12-26', '2026-12-28']);
    expect(leaveDayList('2026-12-27', '2026-12-27')).toEqual([]);
    expect(leaveDayList('2026-12-28', '2026-12-28')).toEqual(['2026-12-28']);
  });
  it('refuses a last day before the first, and a request across two years', () => {
    const base = { kind: 'CASUAL', reason: 'Family function' };
    expect(leaveRequestSchema.safeParse({ ...base, fromDay: '2026-03-05', toDay: '2026-03-04' }).success).toBe(false);
    expect(leaveRequestSchema.safeParse({ ...base, fromDay: '2026-12-30', toDay: '2027-01-02' }).success).toBe(false);
    expect(leaveRequestSchema.safeParse({ ...base, fromDay: '2026-03-05', toDay: '2026-03-06' }).success).toBe(true);
  });
});

describe('leave balances', () => {
  it('takes approved and waiting days off the allowance; rejected and unpaid do not count', () => {
    const b = leaveBalances(DEFAULT_LEAVE_ALLOWANCE, [
      { kind: 'CASUAL', status: 'APPROVED', days: 3 },
      { kind: 'CASUAL', status: 'PENDING', days: 2 },
      { kind: 'CASUAL', status: 'REJECTED', days: 5 },
      { kind: 'SICK', status: 'CANCELLED', days: 1 },
      { kind: 'UNPAID', status: 'APPROVED', days: 9 },
    ]);
    expect(b).toEqual([
      { kind: 'CASUAL', allowed: 12, used: 3, pending: 2, left: 7 },
      { kind: 'SICK', allowed: 12, used: 0, pending: 0, left: 12 },
      { kind: 'EARNED', allowed: 15, used: 0, pending: 0, left: 15 },
    ]);
  });
  it('knows where a month starts and ends', () => {
    expect(monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
});
