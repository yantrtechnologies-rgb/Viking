import { beforeAll, describe, expect, it } from 'vitest';
import { NOTIFICATION_DAILY_LIMIT, dueNotifications, normaliseIndianMobile } from '@viking/domain';
import { runNotifications } from '../src/notifications.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let hq: string;
let driverId: string;
let customer: string;
let tripId: string;
const admin = () => user('nt-admin', 'owner@jajpur.test', tenant);
const manager = () => user('nt-manager', 'manager@jajpur.test', tenant);
const driver = () => user('nt-driver', 'driver@jajpur.test', tenant);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
const whatsapp = () => h.published.filter((e) => e.type === 'notification.whatsapp').map((e) => e.payload as any);
const rule = (over: Record<string, unknown> = {}) => ({
  name: 'Emergencies',
  kinds: ['SOS', 'BREAKDOWN'],
  recipients: [{ name: 'Sanjay', phone: '98610 00001', level: 1 }, { name: 'Owner', phone: '+91-9861000002', level: 2 }],
  escalateAfterMinutes: 10,
  active: true,
  ...over,
});

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Jajpur Roadways', slug: 'jajpur-nt', admin: { email: 'owner@jajpur.test', fullName: 'Owner' } }), 201)).tenant.id;
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@jajpur.test', fullName: 'Bikram Driver', phone: '9437000002', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'manager@jajpur.test', fullName: 'Manager', roleIds: [role('MANAGER')] }), 201);
  for (const who of [driver(), manager()]) await ok(h.call('GET', '/v1/me', who));
  customer = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Jajpur Steel' }), 201)).id;
  const t = await ok(h.call('POST', '/v1/trips', admin(), { customerId: customer, freightAmount: 30000, stops: [{ kind: 'PICKUP', name: 'Jajpur' }, { kind: 'DELIVERY', name: 'Paradip' }] }), 201);
  const truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD04N0001', vehicleType: 'Truck' }), 201)).id;
  await ok(h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: t.version }));
  tripId = t.id;
});

describe('phone numbers', () => {
  it('accepts the ways people write an Indian mobile number', () => {
    for (const raw of ['9861183558', '098611 83558', '+91 98611-83558', '919861183558']) expect(normaliseIndianMobile(raw)).toBe('+919861183558');
    for (const raw of ['12345', '1234567890', '98611835589', 'abc']) expect(normaliseIndianMobile(raw)).toBeNull();
  });
});

describe('which messages are due', () => {
  const at = (minutesAgo: number, now: Date) => new Date(now.getTime() - minutesAgo * 60_000);
  it('tells the first group at once and the second only when nobody responded in time', () => {
    const now = new Date('2026-12-24T10:00:00Z');
    const r = { id: 'r1', kinds: ['SOS'], recipients: [{ name: 'A', phone: '+919861000001', level: 1 as const }, { name: 'B', phone: '+919861000002', level: 2 as const }], escalateAfterMinutes: 10, active: true, updatedAt: at(600, now) };
    const due = (status: string, age: number) => dueNotifications([{ id: 'a', kind: 'SOS', status, createdAt: at(age, now) }], [r], now).map((d) => d.name);
    expect(due('OPEN', 1)).toEqual(['A']);
    expect(due('OPEN', 12)).toEqual(['A', 'B']);
    expect(due('ACKNOWLEDGED', 12)).toEqual(['A']);
    // Old alerts are left alone, and so are alerts from before the rule was last changed.
    expect(due('OPEN', 26 * 60)).toEqual([]);
    expect(dueNotifications([{ id: 'a', kind: 'SOS', status: 'OPEN', createdAt: at(700, now) }], [r], now)).toEqual([]);
    expect(dueNotifications([{ id: 'a', kind: 'OVERSPEED', status: 'OPEN', createdAt: at(1, now) }], [r], now)).toEqual([]);
  });
});

describe('notification rules', () => {
  let ruleId: string;

  it('are set by the company admin only, with sensible checks', async () => {
    expect((await h.call('POST', '/v1/notification-rules', manager(), rule())).status).toBe(403);
    for (const bad of [
      rule({ recipients: [{ name: 'Owner', phone: '9861000002', level: 2 }] }),
      rule({ escalateAfterMinutes: null }),
      rule({ recipients: [{ name: 'X', phone: '12345', level: 1 }], escalateAfterMinutes: null }),
      rule({ kinds: [] }),
      rule({ recipients: [{ name: 'A', phone: '9861000001', level: 1 }, { name: 'B', phone: '+919861000001', level: 1 }], escalateAfterMinutes: null }),
    ]) {
      expect((await h.call('POST', '/v1/notification-rules', admin(), bad)).status).toBe(400);
    }
    const made = await ok(h.call('POST', '/v1/notification-rules', admin(), rule()), 201);
    ruleId = made.id;
    expect(made.recipients).toEqual([{ name: 'Sanjay', phone: '+919861000001', level: 1 }, { name: 'Owner', phone: '+919861000002', level: 2 }]);
    const list = await ok(h.call('GET', '/v1/notification-rules', manager()));
    expect(list).toMatchObject({ connected: false, dailyLimit: NOTIFICATION_DAILY_LIMIT });
    expect(list.items).toHaveLength(1);
  });

  it('an SOS reaches the first group at once, once', async () => {
    await ok(h.call('POST', '/v1/emergency', driver(), { tripId, kind: 'SOS', note: 'Accident\nnear   toll' }), 201);
    expect(whatsapp()).toEqual([
      expect.objectContaining({ phone: '+919861000001', company: 'Jajpur Roadways', truck: 'OD04N0001', text: 'SOS from Bikram Driver (9437000002): Accident near toll' }),
    ]);
    // The minute checker finds nothing more to send.
    expect((await runNotifications(h.db)).queued).toBe(0);
    const log = await ok(h.call('GET', '/v1/notifications', manager()));
    expect(log.items).toHaveLength(1);
    // Nothing claims to have been sent while WhatsApp is not connected.
    expect(log.items[0]).toMatchObject({ recipientName: 'Sanjay', level: 1, state: 'NOT_CONNECTED', sentAt: null });
  });

  it('the second group is told when nobody responds, and not once someone has', async () => {
    const later = new Date(Date.now() + 11 * 60_000);
    expect((await runNotifications(h.db, later)).queued).toBe(1);
    expect((await runNotifications(h.db, later)).queued).toBe(0);
    const log = (await ok(h.call('GET', '/v1/notifications', admin()))).items;
    expect(log.find((n: any) => n.level === 2)).toMatchObject({ recipientName: 'Owner', phone: '+919861000002', body: 'Not answered yet. SOS from Bikram Driver (9437000002): Accident near toll' });

    // A breakdown that the office acknowledges is never escalated.
    await ok(h.call('POST', '/v1/emergency', driver(), { tripId, kind: 'BREAKDOWN', note: 'Clutch' }), 201);
    const open = await ok(h.call('GET', '/v1/alerts?status=OPEN&kind=BREAKDOWN', admin()));
    await ok(h.call('POST', '/v1/alerts/acknowledge', admin(), { ids: [open.items[0].id] }));
    const before = whatsapp().length;
    await runNotifications(h.db, new Date(Date.now() + 30 * 60_000));
    expect(whatsapp().length).toBe(before);
    expect((await ok(h.call('GET', '/v1/notifications', admin()))).items).toHaveLength(3);
  });

  it('a changed or switched-off rule does not send for what already happened', async () => {
    await ok(h.call('PUT', `/v1/notification-rules/${ruleId}`, admin(), rule({ recipients: [{ name: 'New person', phone: '9861000009', level: 1 }], escalateAfterMinutes: null })));
    expect((await runNotifications(h.db)).queued).toBe(0);
    await ok(h.call('PUT', `/v1/notification-rules/${ruleId}`, admin(), rule({ active: false })));
    expect((await h.call('DELETE', `/v1/notification-rules/${ruleId}`, manager())).status).toBe(403);
    expect((await h.call('DELETE', `/v1/notification-rules/${ruleId}`, admin())).status).toBe(204);
    expect((await ok(h.call('GET', '/v1/notification-rules', admin()))).items).toHaveLength(0);
  });

  it('never sends more than the daily limit', async () => {
    await ok(h.call('POST', '/v1/notification-rules', admin(), rule({ escalateAfterMinutes: null, recipients: [{ name: 'Sanjay', phone: '9861000001', level: 1 }] })), 201);
    await h.asSuperuser(async () => {
      await h.pg.exec(`insert into notification (tenant_id, alert_id, rule_id, level, recipient_name, phone, body)
        select '${tenant}', gen_random_uuid(), (select id from notification_rule where tenant_id = '${tenant}'), 1, 'x', '+919861000001', 'x' from generate_series(1, ${NOTIFICATION_DAILY_LIMIT})`);
    });
    const before = whatsapp().length;
    await h.asSuperuser(async () => {
      await h.pg.exec(`insert into alert (tenant_id, kind, vehicle_id, occurred_at, details, dedup_key)
        select '${tenant}', 'BREAKDOWN', id, now(), '{"driver":"Bikram"}', 'limit-test' from vehicle where tenant_id = '${tenant}'`);
    });
    expect((await runNotifications(h.db)).queued).toBe(0);
    expect(whatsapp().length).toBe(before);
  });
});
