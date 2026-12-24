import { beforeAll, describe, expect, it } from 'vitest';
import { describeWeekdays, nextRun, runsOn, weekdayOf } from '@viking/domain';
import { runRegularBookings } from '../src/bookingTemplates.js';
import { todayIst } from '../src/ledger.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let customer: string;
const admin = () => user('bt-admin', 'owner@angul.test', tenant);
const accountant = () => user('bt-acc', 'accounts@angul.test', tenant);
const today = todayIst();
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
const booking = (over: Record<string, unknown> = {}) => ({
  name: 'Coal to NALCO',
  customerId: customer,
  goodsSummary: 'Coal, 30 tonnes',
  freightAmount: 42000,
  stops: [{ kind: 'PICKUP', name: 'Talcher mines' }, { kind: 'DELIVERY', name: 'NALCO Angul' }],
  weekdays: [weekdayOf(today)],
  startTime: '06:30',
  startsOn: today,
  endsOn: null,
  active: true,
  ...over,
});

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Angul Carriers', slug: 'angul-bt', admin: { email: 'owner@angul.test', fullName: 'Owner' } }), 201)).tenant.id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'accounts@angul.test', fullName: 'Accounts', roleIds: [roles.find((r) => r.name === 'ACCOUNTANT')!.id] }), 201);
  await ok(h.call('GET', '/v1/me', accountant()));
  customer = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'NALCO' }), 201)).id;
});

describe('the schedule', () => {
  it('runs on the chosen days between the first and last day', () => {
    // 2026-12-21 is a Monday.
    const t = { weekdays: [1, 3, 5], startsOn: '2026-12-21', endsOn: '2026-12-31', active: true };
    expect(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-25', '2026-12-27'].map((d) => runsOn(t, d))).toEqual([true, false, true, true, false]);
    expect(runsOn(t, '2026-12-18')).toBe(false);
    expect(runsOn(t, '2027-01-01')).toBe(false);
    expect(runsOn({ ...t, active: false }, '2026-12-21')).toBe(false);
    expect(nextRun(t, '2026-12-22')).toBe('2026-12-23');
    expect(nextRun(t, '2026-12-01')).toBe('2026-12-21');
    expect(nextRun(t, '2026-12-31')).toBeNull();
    expect(describeWeekdays([5, 1, 3])).toBe('Monday, Wednesday, Friday');
    expect(describeWeekdays([0, 1, 2, 3, 4, 5, 6])).toBe('Every day');
  });
});

describe('regular bookings', () => {
  let id: string;

  it('are set up by people who can book trips', async () => {
    expect((await h.call('POST', '/v1/booking-templates', accountant(), booking())).status).toBe(403);
    for (const bad of [booking({ weekdays: [] }), booking({ weekdays: [1, 1] }), booking({ startTime: '25:00' }), booking({ stops: [{ kind: 'PICKUP', name: 'Talcher' }, { kind: 'WAYPOINT', name: 'Angul' }] }), booking({ endsOn: plus(today, -1) })]) {
      expect((await h.call('POST', '/v1/booking-templates', admin(), bad)).status).toBe(400);
    }
    id = (await ok(h.call('POST', '/v1/booking-templates', admin(), booking()), 201)).id;
    const list = await ok(h.call('GET', '/v1/booking-templates', accountant()));
    expect(list.items[0]).toMatchObject({ name: 'Coal to NALCO', customerName: 'NALCO', tripsBooked: 0, nextRun: today });
  });

  it("book today's trip once, however often the job runs", async () => {
    expect((await runRegularBookings(h.db)).booked).toBe(1);
    expect((await runRegularBookings(h.db)).booked).toBe(0);
    const trips = (await ok(h.call('GET', '/v1/trips', admin()))).items;
    expect(trips).toHaveLength(1);
    const trip = await ok(h.call('GET', `/v1/trips/${trips[0].id}`, admin()));
    expect(trip).toMatchObject({ status: 'BOOKED', freightAmount: 42000, goodsSummary: 'Coal, 30 tonnes', notes: 'Regular booking: Coal to NALCO', bookedFor: today });
    expect(new Date(trip.plannedStart).toISOString()).toBe(new Date(`${today}T06:30:00+05:30`).toISOString());
    expect(trip.stops.map((s: any) => `${s.kind} ${s.name}`)).toEqual(['PICKUP Talcher mines', 'DELIVERY NALCO Angul']);
    expect((await ok(h.call('GET', '/v1/booking-templates', admin()))).items[0].tripsBooked).toBe(1);
  });

  it('can be booked by hand for another day, once', async () => {
    const day = plus(today, 2);
    const first = await ok(h.call('POST', `/v1/booking-templates/${id}/book`, admin(), { date: day }), 201);
    expect(first.booked).toBe(true);
    const again = await ok(h.call('POST', `/v1/booking-templates/${id}/book`, admin(), { date: day }));
    expect(again).toEqual({ booked: false, trip: first.trip });
    expect((await h.call('POST', `/v1/booking-templates/${id}/book`, admin(), { date: plus(today, -1) })).status).toBe(400);
    expect((await h.call('POST', `/v1/booking-templates/${id}/book`, admin(), { date: plus(today, 30) })).status).toBe(400);
    expect((await h.call('POST', `/v1/booking-templates/${id}/book`, accountant(), { date: plus(today, 3) })).status).toBe(403);
  });

  it('stop when switched off, and skip an inactive customer', async () => {
    const t = (await ok(h.call('GET', '/v1/booking-templates', admin()))).items[0];
    const { id: _i, tenantId: _t, customerName: _c, tripsBooked: _b, nextRun: _n, createdBy: _cb, createdAt: _ca, updatedAt: _u, ...body } = t;
    const off = await ok(h.call('PUT', `/v1/booking-templates/${id}`, admin(), { ...body, goodsSummary: body.goodsSummary ?? undefined, active: false }));
    expect((await h.call('PUT', `/v1/booking-templates/${id}`, admin(), { ...body, active: true })).status).toBe(409);
    expect((await runRegularBookings(h.db, plus(today, 7))).booked).toBe(0);
    await ok(h.call('PUT', `/v1/booking-templates/${id}`, admin(), { ...body, active: true, version: off.version }));
    expect((await runRegularBookings(h.db, plus(today, 7))).booked).toBe(1);

    await h.asSuperuser(async () => void (await h.pg.exec(`update customer set status = 'INACTIVE' where id = '${customer}'`)));
    expect((await runRegularBookings(h.db, plus(today, 14))).booked).toBe(0);
  });
});
