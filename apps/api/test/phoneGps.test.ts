import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let truck: string;
let tripId: string;
const admin = () => user('pg-admin', 'owner@baitarani.test', tenant);
const driver = () => user('pg-driver', 'd-1.baitarani@drivers.viking.xolnet.in', tenant);
const helper = () => user('pg-helper', 'd-2.baitarani@drivers.viking.xolnet.in', tenant);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

const fix = (minsAgo: number, lat = 20.46, lng = 85.88) => ({ ts: new Date(Date.now() - minsAgo * 60_000).toISOString(), lat, lng, accuracy: 12, speed: 40 });
const send = (who: ReturnType<typeof driver>, points: unknown[], id = tripId) => h.call('POST', `/v1/trips/${id}/positions`, who, { points });

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Baitarani Carriers', slug: 'baitarani', admin: { email: 'owner@baitarani.test', fullName: 'Owner' } }), 201)).tenant.id;
  const hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD09B4321', vehicleType: 'Truck' }), 201)).id;
  const d = await ok(h.call('POST', '/v1/drivers', admin(), { fullName: 'Bikash', employeeCode: 'D-1' }), 201);
  await ok(h.call('POST', '/v1/drivers', admin(), { fullName: 'Prakash', employeeCode: 'D-2', crewRole: 'HELPER' }), 201);
  for (const who of [driver(), helper()]) await ok(h.call('GET', '/v1/me', who));
  const customerId = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Paradip Port' }), 201)).id;
  const trip = await ok(h.call('POST', '/v1/trips', admin(), { customerId, freightAmount: 30000, stops: [{ kind: 'PICKUP', name: 'Keonjhar' }, { kind: 'DELIVERY', name: 'Paradip' }] }), 201);
  tripId = trip.id;
  await ok(h.call('POST', `/v1/trips/${tripId}/assign`, admin(), { vehicleId: truck, driverUserId: d.id, version: trip.version }));
});

describe('phone GPS from the driver app', () => {
  it('stores the crew’s points as the truck’s position, ignoring repeats and bad fixes', async () => {
    const first = fix(2);
    const second = fix(1);
    const r = await ok(send(driver(), [first, second, { ts: 'yesterday', lat: 1, lng: 2 }]), 202);
    expect(r).toMatchObject({ sharing: true, stored: 2, rejected: 1 });
    const again = await ok(send(driver(), [second]), 202);
    expect(again).toMatchObject({ stored: 0, duplicates: 1 });
    const pos = h.positions.get(tenant)?.find((p) => p.vehicleId === truck);
    expect(pos).toMatchObject({ source: 'PHONE', lat: 20.46 });
    // The live map reads the same positions.
    const live = await ok(h.call('GET', '/v1/tracking/positions', admin()));
    expect(live.items.find((p: { vehicleId: string }) => p.vehicleId === truck)).toBeTruthy();
  });

  it('only the trip’s own crew can send', async () => {
    expect((await send(helper(), [fix(0.5)])).status).toBe(404);
    // Office staff are not on the trip's crew, whatever their permissions.
    expect((await send(admin(), [fix(0.5)])).status).toBe(404);
    expect((await h.call('POST', `/v1/trips/${tripId}/positions`, null, { points: [fix(0.5)] })).status).toBe(401);
  });

  it('a truck’s own tracker wins while it is reporting', async () => {
    const list = (h.positions.get(tenant) ?? []).filter((p) => p.vehicleId !== truck);
    const now = new Date().toISOString();
    h.positions.set(tenant, [...list, { vehicleId: truck, lat: 20.5, lng: 85.9, accuracy: 5, speed: 30, heading: null, deviceTs: now, receivedAt: now, source: 'DEVICE', deviceId: 'tata-1', ownerId: null }]);
    const r = await ok(send(driver(), [fix(0.2)]));
    expect(r).toMatchObject({ sharing: false, reason: 'TRACKER_ACTIVE', stored: 0 });
    expect(h.positions.get(tenant)?.find((p) => p.vehicleId === truck)?.source).toBe('DEVICE');
  });

  it('stops once the trip is finished', async () => {
    let t = (await h.call('GET', `/v1/trips/${tripId}`, admin())).body;
    await ok(h.call('POST', `/v1/trips/${tripId}/status`, admin(), { status: 'CANCELLED', version: t.version }));
    const r = await ok(send(driver(), [fix(0.1)]));
    expect(r).toMatchObject({ sharing: false, reason: 'TRIP_NOT_ACTIVE' });
    t = (await h.call('GET', `/v1/trips/${tripId}`, admin())).body;
    expect(t.status).toBe('CANCELLED');
  });
});
