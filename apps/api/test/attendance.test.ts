import { beforeAll, describe, expect, it } from 'vitest';
import { leaveDayList } from '@viking/domain';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let managerId: string;
let accountantId: string;
const admin = () => user('at-admin', 'owner@konkan.test', tenant);
const manager = () => user('at-manager', 'ops@konkan.test', tenant);
const accountant = () => user('at-accounts', 'accounts@konkan.test', tenant);
const driver = () => user('at-driver', 'driver@konkan.test', tenant);
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const plus = (n: number, from = today()) => new Date(Date.parse(`${from}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The next Monday at least `after` days away, so a Monday-to-Wednesday request never touches a Sunday. */
function monday(after: number): string {
  let d = plus(after);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = plus(1, d);
  // Stay inside this calendar year when the year is about to turn.
  return d.slice(0, 4) === plus(2, d).slice(0, 4) ? d : monday(after + 7);
}

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
/** My attendance for a month; leave balances are for that month's year. */
const mine = (who: ReturnType<typeof admin>, day = today()) => ok(h.call('GET', `/v1/me/attendance?month=${day.slice(0, 7)}`, who));

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Konkan Lines', slug: 'konkan-at', admin: { email: 'owner@konkan.test', fullName: 'Owner' } }), 201)).tenant.id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  managerId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@konkan.test', fullName: 'Meera Ops', roleIds: [role('MANAGER')] }), 201)).id;
  accountantId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'accounts@konkan.test', fullName: 'Arun Accounts', roleIds: [role('ACCOUNTANT')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@konkan.test', fullName: 'Dev Driver', roleIds: [role('DRIVER')] }), 201);
  for (const who of [manager(), accountant(), driver()]) await ok(h.call('GET', '/v1/me', who));
});

describe('my attendance', () => {
  it('checks in and out once a day', async () => {
    expect((await mine(accountant())).todayRow).toBeNull();
    expect((await h.call('POST', '/v1/me/attendance/check-out', accountant())).status).toBe(409);
    const inRow = await ok(h.call('POST', '/v1/me/attendance/check-in', accountant()));
    expect(inRow).toMatchObject({ day: today(), status: 'PRESENT', source: 'SELF' });
    expect((await h.call('POST', '/v1/me/attendance/check-in', accountant())).status).toBe(409);
    const out = await ok(h.call('POST', '/v1/me/attendance/check-out', accountant()));
    expect(out.checkOutAt).toBeTruthy();
    expect((await h.call('POST', '/v1/me/attendance/check-out', accountant())).status).toBe(409);
    const me = await mine(accountant());
    expect(me.days).toHaveLength(1);
    expect(me.balances.map((b: any) => [b.kind, b.left])).toEqual([['CASUAL', 12], ['SICK', 12], ['EARNED', 15]]);
    // A driver can mark their own day too, but cannot see everyone's.
    await ok(h.call('POST', '/v1/me/attendance/check-in', driver()));
    expect((await h.call('GET', '/v1/attendance', driver())).status).toBe(403);
  });
});

describe('the office view', () => {
  it('lists everyone for a day and lets a manager correct it, within limits', async () => {
    const day = await ok(h.call('GET', '/v1/attendance', accountant()));
    expect(day.summary).toMatchObject({ people: 4, present: 2, notMarked: 2 });
    expect((await h.call('PUT', '/v1/attendance', accountant(), { userId: managerId, day: today(), status: 'ABSENT' })).status).toBe(403);
    await ok(h.call('PUT', '/v1/attendance', manager(), { userId: accountantId, day: plus(-1), status: 'HALF_DAY', note: 'Left at lunch' }));
    await ok(h.call('PUT', '/v1/attendance', manager(), { userId: accountantId, day: plus(-1), status: 'ABSENT' }));
    expect((await h.call('PUT', '/v1/attendance', manager(), { userId: accountantId, day: plus(1), status: 'PRESENT' })).status).toBe(400);
    expect((await h.call('PUT', '/v1/attendance', manager(), { userId: accountantId, day: plus(-60), status: 'PRESENT' })).status).toBe(400);
    expect((await h.call('PUT', '/v1/attendance', manager(), { userId: accountantId, day: today(), status: 'ON_LEAVE' })).status).toBe(400);
    expect((await h.call('PUT', '/v1/attendance', manager(), { userId: '00000000-0000-4000-8000-000000000000', day: today(), status: 'PRESENT' })).status).toBe(404);
    const yesterday = await ok(h.call('GET', `/v1/attendance?day=${plus(-1)}`, manager()));
    expect(yesterday.items.find((i: any) => i.userId === accountantId)).toMatchObject({ status: 'ABSENT', source: 'OFFICE', note: null });
    expect((await h.call('GET', '/v1/attendance?day=tomorrow', manager())).status).toBe(400);
  });
});

describe('leave', () => {
  it('goes from request to approval, shows on attendance, and comes off the balance', async () => {
    const from = monday(7);
    const to = plus(2, from);
    const asked = await ok(h.call('POST', '/v1/me/leave', accountant(), { kind: 'CASUAL', fromDay: from, toDay: to, reason: 'Sister\'s wedding' }), 201);
    expect(asked).toMatchObject({ status: 'PENDING', days: 3 });
    expect((await mine(accountant(), from)).balances[0]).toMatchObject({ kind: 'CASUAL', used: 0, pending: 3, left: 9 });
    const clash = await h.call('POST', '/v1/me/leave', accountant(), { kind: 'SICK', fromDay: to, toDay: to, reason: 'Fever' });
    expect(clash.status).toBe(409);

    // It waits in the manager's inbox, not in the asker's own.
    const inbox = await ok(h.call('GET', '/v1/inbox', manager()));
    expect(inbox.groups.find((g: any) => g.key === 'leave')).toMatchObject({ count: 1 });
    expect((await ok(h.call('GET', '/v1/inbox', accountant()))).groups.find((g: any) => g.key === 'leave')).toBeUndefined();
    expect((await h.call('POST', `/v1/leave/${asked.id}/approve`, accountant(), {})).status).toBe(403);

    const approved = await ok(h.call('POST', `/v1/leave/${asked.id}/approve`, manager(), { note: 'Enjoy' }));
    expect(approved).toMatchObject({ status: 'APPROVED', decidedBy: managerId });
    expect((await h.call('POST', `/v1/leave/${asked.id}/reject`, manager(), { note: 'Changed my mind' })).status).toBe(409);
    const thatDay = await ok(h.call('GET', `/v1/attendance?day=${from}`, manager()));
    expect(thatDay.items.find((i: any) => i.userId === accountantId)).toMatchObject({ status: 'ON_LEAVE', source: 'LEAVE' });
    expect((await mine(accountant(), from)).balances[0]).toMatchObject({ used: 3, pending: 0, left: 9 });

    // Cancelled before it starts, the days and the balance come back.
    await ok(h.call('POST', `/v1/me/leave/${asked.id}/cancel`, accountant()));
    expect((await ok(h.call('GET', `/v1/attendance?day=${from}`, manager()))).items.find((i: any) => i.userId === accountantId).status).toBeNull();
    expect((await mine(accountant(), from)).balances[0]).toMatchObject({ used: 0, left: 12 });
    expect((await h.call('POST', `/v1/me/leave/${asked.id}/cancel`, accountant())).status).toBe(409);
  });

  it('nobody decides their own leave, and another person cannot cancel it', async () => {
    const from = monday(21);
    const asked = await ok(h.call('POST', '/v1/me/leave', manager(), { kind: 'EARNED', fromDay: from, toDay: from, reason: 'Personal work' }), 201);
    const own = await h.call('POST', `/v1/leave/${asked.id}/approve`, manager(), {});
    expect(own.status).toBe(403);
    expect(own.body.message).toContain('Someone else');
    expect((await h.call('POST', `/v1/me/leave/${asked.id}/cancel`, accountant())).status).toBe(404);
    expect((await h.call('POST', `/v1/leave/${asked.id}/reject`, admin(), { note: '' })).status).toBe(400);
    expect(await ok(h.call('POST', `/v1/leave/${asked.id}/reject`, admin(), { note: 'Month end, please pick another day' }))).toMatchObject({ status: 'REJECTED' });
    expect((await mine(manager(), from)).balances.find((b: any) => b.kind === 'EARNED')).toMatchObject({ left: 15 });
    const list = await ok(h.call('GET', '/v1/leave?status=REJECTED', accountant()));
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ fullName: 'Meera Ops', mine: false });
  });

  it('keeps to the allowance the company sets; unpaid leave is not limited by it', async () => {
    expect(await ok(h.call('GET', '/v1/leave-allowances', accountant()))).toEqual({ CASUAL: 12, SICK: 12, EARNED: 15 });
    expect((await h.call('PUT', '/v1/leave-allowances', accountant(), { CASUAL: 1, SICK: 1, EARNED: 1 })).status).toBe(403);
    expect(await ok(h.call('PUT', '/v1/leave-allowances', manager(), { CASUAL: 12, SICK: 2, EARNED: 15 }))).toMatchObject({ SICK: 2 });
    const from = monday(35);
    const to = plus(2, from);
    const tooMany = await h.call('POST', '/v1/me/leave', driver(), { kind: 'SICK', fromDay: from, toDay: to, reason: 'Viral fever' });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.message).toContain('2 sick leave days left');
    const unpaid = await ok(h.call('POST', '/v1/me/leave', driver(), { kind: 'UNPAID', fromDay: from, toDay: to, reason: 'Viral fever' }), 201);
    expect(unpaid.days).toBe(leaveDayList(from, to).length);
    const month = await ok(h.call('GET', `/v1/attendance/summary?month=${today().slice(0, 7)}`, accountant()));
    expect(month.items.find((i: any) => i.userId === accountantId)).toMatchObject({ present: 1, absent: 1, worked: 1 });
    expect((await h.call('GET', '/v1/attendance/summary?month=2026-13', accountant())).status).toBe(400);
  });
});
