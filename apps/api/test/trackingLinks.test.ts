import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let other: string;
let hq: string;
let driverId: string;
let customer: string;
let truckNo = 0;
const admin = () => user('tl-admin', 'owner@baitarani.test', tenant);
const manager = () => user('tl-manager', 'ops@baitarani.test', tenant);
const accountant = () => user('tl-accounts', 'accounts@baitarani.test', tenant);
const driver = () => user('tl-driver', 'driver@baitarani.test', tenant);
const outsider = () => user('tl-other', 'owner@other.test', other);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

async function move(id: string, status: string) {
  const t = (await h.call('GET', `/v1/trips/${id}`, admin())).body;
  return ok(h.call('POST', `/v1/trips/${id}/status`, driver(), { status, version: t.version }));
}

function seen(vehicleId: string, minutesAgo: number) {
  const ts = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  const others = (h.positions.get(tenant) ?? []).filter((p) => p.vehicleId !== vehicleId);
  h.positions.set(tenant, [...others, { vehicleId, lat: 20.3, lng: 85.8, accuracy: 8, speed: 46, heading: null, deviceTs: ts, receivedAt: ts, source: 'DEVICE', deviceId: 'd1', ownerId: null }]);
}

async function newTrip(assign = false) {
  const truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: `OD09T${String(++truckNo).padStart(4, '0')}`, vehicleType: 'Truck' }), 201)).id as string;
  const t = await ok(h.call('POST', '/v1/trips', admin(), { customerId: customer, freightAmount: 64000, stops: [{ kind: 'PICKUP', name: 'Paradip Port' }, { kind: 'DELIVERY', name: 'Raipur warehouse' }] }), 201);
  await ok(h.call('POST', `/v1/trips/${t.id}/items`, admin(), { items: [{ description: 'Urea, 50 kg bags', uom: 'BAG', quantity: 600, declaredValue: 400000 }] }), 201);
  if (assign) {
    const cur = (await h.call('GET', `/v1/trips/${t.id}`, admin())).body;
    await ok(h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: cur.version }));
  }
  return { tripId: t.id as string, truck };
}
const open = (token: string) => h.call('GET', `/public/track/${token}`, null);

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Baitarani Logistics', slug: 'baitarani', admin: { email: 'owner@baitarani.test', fullName: 'Owner' } }), 201)).tenant.id;
  other = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Other Freight', slug: 'otherfreight', admin: { email: 'owner@other.test', fullName: 'Other' } }), 201)).tenant.id;
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@baitarani.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@baitarani.test', fullName: 'Ops Manager', roleIds: [role('MANAGER')] }), 201);
  await ok(h.call('POST', '/v1/users', admin(), { email: 'accounts@baitarani.test', fullName: 'Accounts', roleIds: [role('ACCOUNTANT')] }), 201);
  for (const who of [driver(), manager(), accountant(), outsider()]) await ok(h.call('GET', '/v1/me', who));
  customer = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'IFFCO Paradip' }), 201)).id;
});

describe('customer tracking links', () => {
  it('opens without an account and shows only what the customer needs', async () => {
    const { tripId, truck } = await newTrip(true);
    const link = await ok(h.call('POST', `/v1/trips/${tripId}/tracking-links`, manager(), { expiresInDays: 3 }), 201);
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{32}$/);

    const v = await ok(open(link.token));
    expect(v).toMatchObject({ transporter: 'Baitarani Logistics', consignor: 'IFFCO Paradip', stage: 'TRUCK_ASSIGNED', position: null, deliveredAt: null });
    expect(v.truck).toMatch(/^OD09T/);
    expect(v.stops.map((s: any) => [s.kind, s.name])).toEqual([['PICKUP', 'Paradip Port'], ['DELIVERY', 'Raipur warehouse']]);
    expect(v.goods).toEqual([{ description: 'Urea, 50 kg bags', quantity: 600, uom: 'BAG' }]);
    const text = JSON.stringify(v);
    for (const secret of ['64000', '400000', 'freight', 'declaredValue', driverId, tenant, tripId, truck]) expect(text).not.toContain(secret);

    // The truck's position is shared only while it carries the goods, and only if recent.
    seen(truck, 5);
    expect((await ok(open(link.token))).position).toBeNull();
    for (const s of ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT']) await move(tripId, s);
    const moving = await ok(open(link.token));
    expect(moving.stage).toBe('ON_THE_WAY');
    expect(moving.position).toMatchObject({ lat: 20.3, lng: 85.8, speedKmph: 46 });
    seen(truck, 7 * 60);
    expect((await ok(open(link.token))).position).toBeNull();
    seen(truck, 1);
    for (const s of ['ARRIVED', 'UNLOADING', 'UNLOADED']) await move(tripId, s);
    const done = await ok(open(link.token));
    expect(done.stage).toBe('DELIVERED');
    expect(done.position).toBeNull();
    expect(done.deliveredAt).toBeTruthy();

    const list = await ok(h.call('GET', `/v1/trips/${tripId}/tracking-links`, accountant()));
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ active: true, createdByName: 'Ops Manager' });
    expect(list.items[0].viewCount).toBe(5);
    expect(JSON.stringify(list)).not.toContain(link.token);
  });

  it('stops working when withdrawn or expired, and a made-up token finds nothing', async () => {
    const { tripId } = await newTrip();
    const a = await ok(h.call('POST', `/v1/trips/${tripId}/tracking-links`, admin(), {}), 201);
    const b = await ok(h.call('POST', `/v1/trips/${tripId}/tracking-links`, admin(), { expiresInDays: 1 }), 201);
    await ok(h.call('POST', `/v1/tracking-links/${a.id}/revoke`, manager(), {}));
    expect((await h.call('POST', `/v1/tracking-links/${a.id}/revoke`, manager(), {})).status).toBe(409);
    const gone = await open(a.token);
    expect(gone.status).toBe(404);
    expect(gone.body.message).toMatch(/expired or was withdrawn/);
    await ok(open(b.token));
    await h.asSuperuser(() => h.pg.query(`update tracking_link set created_at = now() - interval '3 days', expires_at = now() - interval '1 second' where id = $1`, [b.id]));
    expect((await open(b.token)).status).toBe(404);
    expect((await open('A'.repeat(32))).status).toBe(404);
    expect((await open('not-a-token')).status).toBe(404);
    expect((await ok(h.call('GET', `/v1/trips/${tripId}/tracking-links`, admin()))).items.map((l: any) => l.active)).toEqual([false, false]);
  });

  it('is created and withdrawn only by those who manage trips, in their own company', async () => {
    const { tripId } = await newTrip();
    expect((await h.call('POST', `/v1/trips/${tripId}/tracking-links`, accountant(), {})).status).toBe(403);
    expect((await h.call('POST', `/v1/trips/${tripId}/tracking-links`, driver(), {})).status).toBe(403);
    expect((await h.call('POST', `/v1/trips/${tripId}/tracking-links`, admin(), { expiresInDays: 90 })).status).toBe(400);
    expect((await h.call('POST', `/v1/trips/${tripId}/tracking-links`, outsider(), {})).status).toBe(404);
    const mine = await ok(h.call('POST', `/v1/trips/${tripId}/tracking-links`, admin(), {}), 201);
    expect((await h.call('POST', `/v1/tracking-links/${mine.id}/revoke`, outsider(), {})).status).toBe(404);
    expect((await h.call('GET', `/v1/trips/${tripId}/tracking-links`, outsider())).status).toBe(404);
    await ok(open(mine.token));
  });

  it('is not offered for a cancelled trip, and stops working if the company is suspended', async () => {
    const t = await ok(h.call('POST', '/v1/trips', admin(), { customerId: customer, stops: [{ kind: 'PICKUP', name: 'Angul' }, { kind: 'DELIVERY', name: 'Bhilai' }] }), 201);
    await ok(h.call('POST', `/v1/trips/${t.id}/status`, admin(), { status: 'CANCELLED', version: t.version, note: 'Customer called off' }));
    expect((await h.call('POST', `/v1/trips/${t.id}/tracking-links`, admin(), {})).status).toBe(409);

    const { tripId } = await newTrip();
    const link = await ok(h.call('POST', `/v1/trips/${tripId}/tracking-links`, admin(), {}), 201);
    await h.asSuperuser(() => h.pg.query(`update tenant set status = 'SUSPENDED' where id = $1`, [tenant]));
    try {
      expect((await open(link.token)).status).toBe(404);
    } finally {
      await h.asSuperuser(() => h.pg.query(`update tenant set status = 'ACTIVE' where id = $1`, [tenant]));
    }
  });
});
