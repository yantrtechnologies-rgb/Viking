import { beforeAll, describe, expect, it } from 'vitest';
import { dueNotifications } from '@viking/domain';
import { runNotifications } from '../src/notifications.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let tripId: string;
const admin = () => user('ce-admin', 'owner@kendrapara.test', tenant);
const manager = () => user('ce-manager', 'manager@kendrapara.test', tenant);
const driver = () => user('ce-driver', 'driver@kendrapara.test', tenant);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
const sent = (type: string) => h.published.filter((e) => e.type === type).map((e) => e.payload as any);
const rule = (recipients: unknown[]) => ({ name: 'Emergencies', kinds: ['SOS', 'BREAKDOWN'], recipients, escalateAfterMinutes: null, active: true });

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Kendrapara Lines', slug: 'kendrapara-ce', admin: { email: 'owner@kendrapara.test', fullName: 'Owner' } }), 201)).tenant.id;
  const hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  const driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@kendrapara.test', fullName: 'Ramesh Driver', phone: '9437000009', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'manager@kendrapara.test', fullName: 'Manager', roleIds: [role('MANAGER')] }), 201);
  for (const who of [driver(), manager()]) await ok(h.call('GET', '/v1/me', who));
  const customer = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Kendrapara Jute' }), 201)).id;
  const t = await ok(h.call('POST', '/v1/trips', admin(), { customerId: customer, freightAmount: 30000, stops: [{ kind: 'PICKUP', name: 'Kendrapara' }, { kind: 'DELIVERY', name: 'Paradip' }] }), 201);
  const truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD29K0001', vehicleType: 'Truck' }), 201)).id;
  await ok(h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: t.version }));
  tripId = t.id;
});

describe('email alerts', () => {
  it('a person needs a WhatsApp number, an email address, or both', async () => {
    for (const bad of [
      rule([{ name: 'Nobody', level: 1 }]),
      rule([{ name: 'Nobody', phone: '', email: '  ', level: 1 }]),
      rule([{ name: 'Bad', email: 'not-an-address', level: 1 }]),
      rule([{ name: 'A', email: 'same@example.com', level: 1 }, { name: 'B', email: 'SAME@example.com', level: 1 }]),
    ]) {
      expect((await h.call('POST', '/v1/notification-rules', admin(), bad)).status).toBe(400);
    }
    const made = await ok(h.call('POST', '/v1/notification-rules', admin(), rule([{ name: 'Sanjay', phone: '98610 00001', email: 'Sanjay@Example.com', level: 1 }, { name: 'Accounts', phone: '', email: 'accounts@example.com', level: 1 }])), 201);
    expect(made.recipients).toEqual([
      { name: 'Sanjay', phone: '+919861000001', email: 'sanjay@example.com', level: 1 },
      { name: 'Accounts', email: 'accounts@example.com', level: 1 },
    ]);
  });

  it('works out one message per person and channel', () => {
    const now = new Date('2026-12-27T10:00:00Z');
    const due = dueNotifications(
      [{ id: 'a', kind: 'SOS', status: 'OPEN', createdAt: new Date(now.getTime() - 60_000) }],
      [{ id: 'r', kinds: ['SOS'], recipients: [{ name: 'A', phone: '+919861000001', email: 'a@example.com', level: 1 }, { name: 'B', email: 'b@example.com', level: 1 }], escalateAfterMinutes: null, active: true, updatedAt: new Date(now.getTime() - 3_600_000) }],
      now,
    );
    expect(due.map((d) => [d.name, d.channel, d.to])).toEqual([
      ['A', 'WHATSAPP', '+919861000001'],
      ['A', 'EMAIL', 'a@example.com'],
      ['B', 'EMAIL', 'b@example.com'],
    ]);
  });

  it('an SOS goes out on WhatsApp and by email, once each', async () => {
    await ok(h.call('POST', '/v1/emergency', driver(), { tripId, kind: 'SOS', note: 'Tyre burst' }), 201);
    expect(sent('notification.whatsapp')).toEqual([expect.objectContaining({ phone: '+919861000001', truck: 'OD29K0001' })]);
    expect(sent('notification.email')).toEqual([
      expect.objectContaining({ email: 'sanjay@example.com', name: 'Sanjay', company: 'Kendrapara Lines', truck: 'OD29K0001', text: 'SOS from Ramesh Driver (9437000009): Tyre burst' }),
      expect.objectContaining({ email: 'accounts@example.com', name: 'Accounts' }),
    ]);
    expect((await runNotifications(h.db)).queued).toBe(0);
    const log = (await ok(h.call('GET', '/v1/notifications', manager()))).items;
    expect(log.map((m: any) => [m.recipientName, m.channel, m.state]).sort()).toEqual([
      ['Accounts', 'EMAIL', 'NOT_CONNECTED'],
      ['Sanjay', 'EMAIL', 'NOT_CONNECTED'],
      ['Sanjay', 'WHATSAPP', 'NOT_CONNECTED'],
    ]);
  });
});

describe('closing alerts', () => {
  it('an open alert can be closed in one step with how it ended, and is then final', async () => {
    const [sos] = (await ok(h.call('GET', '/v1/alerts', manager()))).items;
    expect((await h.call('POST', '/v1/alerts/close', driver(), { ids: [sos.id], outcome: 'RESOLVED' })).status).toBe(403);
    expect((await h.call('POST', '/v1/alerts/close', manager(), { ids: [sos.id], outcome: 'SOMETHING' })).status).toBe(400);
    expect((await ok(h.call('POST', '/v1/alerts/close', manager(), { ids: [sos.id], outcome: 'RESOLVED', note: 'Spare tyre fitted' }))).closed).toBe(1);
    expect((await ok(h.call('POST', '/v1/alerts/close', manager(), { ids: [sos.id], outcome: 'FALSE_ALARM' }))).closed).toBe(0);
    expect((await ok(h.call('POST', '/v1/alerts/acknowledge', manager(), { ids: [sos.id] }))).acknowledged).toBe(0);
    expect((await ok(h.call('GET', '/v1/alerts', manager()))).open).toBe(0);
    const [closed] = (await ok(h.call('GET', '/v1/alerts?status=CLOSED', manager()))).items;
    expect(closed).toMatchObject({ id: sos.id, status: 'CLOSED', outcome: 'RESOLVED', closeNote: 'Spare tyre fitted' });
    expect(closed.acknowledgedAt).not.toBeNull();
    await expect(
      h.pg.transaction(async (tx) => {
        await tx.query(`select set_config('app.tenant_id', $1, true)`, [tenant]);
        await tx.query(`update alert set close_note = 'changed' where id = $1`, [sos.id]);
      }),
    ).rejects.toThrow(/closed/);
  });

  it('an acknowledged alert can be closed later, keeping what was written when it was acknowledged', async () => {
    await ok(h.call('POST', '/v1/emergency', driver(), { tripId, kind: 'BREAKDOWN', note: 'Clutch' }), 201);
    const [b] = (await ok(h.call('GET', '/v1/alerts', manager()))).items;
    await ok(h.call('POST', '/v1/alerts/acknowledge', manager(), { ids: [b.id], note: 'Mechanic sent' }));
    expect((await ok(h.call('POST', '/v1/alerts/close', admin(), { ids: [b.id], outcome: 'NO_ACTION_NEEDED' }))).closed).toBe(1);
    const closed = (await ok(h.call('GET', '/v1/alerts?status=CLOSED', manager()))).items.find((a: any) => a.id === b.id);
    expect(closed).toMatchObject({ outcome: 'NO_ACTION_NEEDED', note: 'Mechanic sent', closeNote: null });
  });
});
