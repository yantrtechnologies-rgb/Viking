import { beforeAll, describe, expect, it } from 'vitest';
import type { Claims } from '../src/context.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let other: string;
let hq: string;
let customerId: string;
let ownTruck: string;
let leasedTruck: string;
let spareTruck: string;
let ownerId: string;
let driverId: string;
let driver2Id: string;
let helperId: string;
const admin = () => user('t-admin', 'boss@kalinga.test', tenant);
const driver = () => user('t-driver', 'raju@kalinga.test', tenant);
const driver2 = () => user('t-driver2', 'mohan@kalinga.test', tenant);
const vendor = () => user('t-vendor', 'owner@patra.test', tenant);
const otherAdmin = () => user('o-admin', 'boss@other.test', other);

const stops = [
  { kind: 'PICKUP', name: 'Paradip Port, Gate 3' },
  { kind: 'DELIVERY', name: 'Rourkela Steel Plant' },
];

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

async function invite(email: string, fullName: string, role: string) {
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const body = await ok(h.call('POST', '/v1/users', admin(), { email, fullName, roleIds: [roles.find((r) => r.name === role)!.id] }), 201);
  return body.id as string;
}

async function book(extra: Record<string, unknown> = {}) {
  return ok(h.call('POST', '/v1/trips', admin(), { customerId, goodsSummary: 'Iron ore, 18 t', freightAmount: 42000, stops, ...extra }), 201);
}

async function getTrip(id: string, who: Claims = admin()) {
  return ok(h.call('GET', `/v1/trips/${id}`, who));
}

async function move(id: string, status: string, who: Claims = admin()) {
  const t = await getTrip(id);
  return h.call('POST', `/v1/trips/${id}/status`, who, { status, version: t.version });
}

beforeAll(async () => {
  h = await createHarness();
  const t = await ok(
    h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Kalinga Roadlines', slug: 'kalinga', admin: { email: 'boss@kalinga.test', fullName: 'Bijay Das' } }),
    201,
  );
  tenant = t.tenant.id;
  const o = await ok(
    h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Other Co', slug: 'otherco', admin: { email: 'boss@other.test', fullName: 'Other Boss' } }),
    201,
  );
  other = o.tenant.id;
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  customerId = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Odisha Steel Ltd' }), 201)).id;
  ownTruck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD05AA1111', vehicleType: '12-wheeler' }), 201)).id;
  spareTruck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD05AA3333', vehicleType: '12-wheeler' }), 201)).id;
  ownerId = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Patra Carriers', phone: '9437000000' }), 201)).id;
  leasedTruck = (
    await ok(
      h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD05AA2222', vehicleType: 'Trailer', ownership: 'LEASED', ownerId }),
      201,
    )
  ).id;
  await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/users`, admin(), { email: 'owner@patra.test', fullName: 'Prakash Patra' }), 201);
  driverId = await invite('raju@kalinga.test', 'Raju Nayak', 'DRIVER');
  driver2Id = await invite('mohan@kalinga.test', 'Mohan Sahu', 'DRIVER');
  helperId = await invite('sunil@kalinga.test', 'Sunil Behera', 'HELPER');
  // First sign-in links each invited login to its user record.
  for (const who of [driver(), driver2(), vendor(), otherAdmin()]) await ok(h.call('GET', '/v1/me', who));
});

describe('booking', () => {
  it('numbers trips per month without gaps', async () => {
    const a = await book();
    const b = await book();
    expect(a.tripNo).toMatch(/^TRP-\d{4}-\d{4}$/);
    expect(Number(b.tripNo.slice(-4))).toBe(Number(a.tripNo.slice(-4)) + 1);
    expect(a.status).toBe('BOOKED');
  });

  it('requires a pickup and a delivery, and a customer unless it is an empty movement', async () => {
    expect((await h.call('POST', '/v1/trips', admin(), { customerId, stops: [stops[0], stops[0]] })).status).toBe(400);
    expect((await h.call('POST', '/v1/trips', admin(), { stops })).status).toBe(400);
    await book({ customerId: undefined, tripType: 'EMPTY_MOVEMENT' });
  });

  it('drivers and fleet owners cannot book trips', async () => {
    expect((await h.call('POST', '/v1/trips', driver(), { customerId, stops })).status).toBe(403);
    expect((await h.call('POST', '/v1/trips', vendor(), { customerId, stops })).status).toBe(403);
  });
});

describe('assignment', () => {
  it('assigns truck and crew, and the truck becomes assigned', async () => {
    const t = await book();
    const res = await ok(h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: ownTruck, driverUserId: driverId, helperUserId: helperId, version: t.version }));
    expect(res.status).toBe('ASSIGNED');
    const v = await ok(h.call('GET', `/v1/vehicles/${ownTruck}`, admin()));
    expect(v.status).toBe('ASSIGNED');

    const second = await book();
    const busyTruck = await h.call('POST', `/v1/trips/${second.id}/assign`, admin(), { vehicleId: ownTruck, driverUserId: driver2Id, version: second.version });
    expect(busyTruck.status).toBe(409);
    const busyDriver = await h.call('POST', `/v1/trips/${second.id}/assign`, admin(), { vehicleId: spareTruck, driverUserId: driverId, version: second.version });
    expect(busyDriver.status).toBe(409);
  });

  it('refuses a truck with expired insurance', async () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await ok(h.call('POST', `/v1/vehicles/${spareTruck}/documents`, admin(), { docType: 'INSURANCE', validTo: yesterday }), 201);
    const t = await book();
    const res = await h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: spareTruck, driverUserId: driver2Id, version: t.version });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/expired insurance/);
  });

  it('only accepts people with the driver role as the driver', async () => {
    const t = await book();
    const res = await h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: leasedTruck, driverUserId: helperId, version: t.version });
    expect(res.status).toBe(400);
  });
});

describe('progress through the lifecycle', () => {
  let tripId: string;

  beforeAll(async () => {
    const t = await book();
    tripId = t.id;
    await ok(h.call('POST', `/v1/trips/${tripId}/assign`, admin(), { vehicleId: leasedTruck, driverUserId: driver2Id, version: t.version }));
  });

  it('the driver sees only their own trips', async () => {
    const mine = await ok(h.call('GET', '/v1/trips', driver2()));
    expect(mine.items.map((t: { id: string }) => t.id)).toEqual([tripId]);
    const someoneElses = (await ok(h.call('GET', '/v1/trips', admin()))).items.find((t: { id: string }) => t.id !== tripId);
    expect((await h.call('GET', `/v1/trips/${someoneElses.id}`, driver2())).status).toBe(404);
  });

  it('the driver records the operational stages and the truck status follows', async () => {
    for (const s of ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT']) {
      const r = await move(tripId, s, driver2());
      expect(r.status, `${s}: ${JSON.stringify(r.body)}`).toBe(200);
    }
    expect((await ok(h.call('GET', `/v1/vehicles/${leasedTruck}`, admin()))).status).toBe('IN_TRANSIT');
    expect((await getTrip(tripId)).actualStart).toBeTruthy();
  });

  it('skipping a stage is refused', async () => {
    expect((await move(tripId, 'UNLOADED', driver2())).status).toBe(409);
  });

  it('the driver cannot verify delivery or cancel', async () => {
    for (const s of ['ARRIVED', 'UNLOADING', 'UNLOADED']) expect((await move(tripId, s, driver2())).status).toBe(200);
    expect((await ok(h.call('GET', `/v1/vehicles/${leasedTruck}`, admin()))).status).toBe('AVAILABLE');
    expect((await move(tripId, 'POD_VERIFIED', driver2())).status).toBe(403);
    expect((await move(tripId, 'POD_VERIFIED', admin())).status).toBe(200);
  });

  it('keeps a timestamped history of every stage', async () => {
    const t = await getTrip(tripId);
    expect(t.history.map((x: { toStatus: string }) => x.toStatus)).toEqual([
      'BOOKED', 'ASSIGNED', 'TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING', 'UNLOADED', 'POD_VERIFIED',
    ]);
    expect(t.nextStatuses).toEqual(['CLOSED']);
  });

  it('invoicing is left to the billing module', async () => {
    expect((await move(tripId, 'INVOICED', admin())).status).toBe(400);
  });
});

describe('fleet owners and other companies', () => {
  it('the fleet owner sees trips on their own truck only, read-only', async () => {
    const list = await ok(h.call('GET', '/v1/trips', vendor()));
    expect(list.items.length).toBeGreaterThan(0);
    for (const t of list.items) expect(t.registrationNo).toBe('OD05AA2222');
    expect((await move(list.items[0].id, 'CLOSED', vendor())).status).toBe(403);
  });

  it('another company sees none of these trips', async () => {
    expect((await ok(h.call('GET', '/v1/trips', otherAdmin()))).items).toEqual([]);
  });
});

describe('cancellation', () => {
  it('cancelling before loading frees the truck', async () => {
    const t = await book();
    await ok(h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: leasedTruck, driverUserId: driver2Id, version: t.version }));
    expect((await ok(h.call('GET', `/v1/vehicles/${leasedTruck}`, admin()))).status).toBe('ASSIGNED');
    expect((await move(t.id, 'CANCELLED', admin())).status).toBe(200);
    expect((await ok(h.call('GET', `/v1/vehicles/${leasedTruck}`, admin()))).status).toBe('AVAILABLE');
  });
});
