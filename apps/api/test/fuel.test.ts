import { beforeAll, describe, expect, it } from 'vitest';
import { fuelAnomalies } from '@viking/domain';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let truck: string;
let otherTruck: string;
let tripId: string;
let ownerId: string;
const admin = () => user('f-admin', 'ops@bhitar.test', tenant);
const manager = () => user('f-manager', 'manager@bhitar.test', tenant);
const driver = () => user('f-driver', 'driver@bhitar.test', tenant);
const vendor = () => user('f-vendor', 'owner@das.test', tenant);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

let k = 0;
const key = () => `fuel-test-${++k}-${Date.now()}`;
const hoursAgo = (n: number) => new Date(Date.now() - n * 3600_000).toISOString();

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Bhitarkanika Transport', slug: 'bhitar', admin: { email: 'ops@bhitar.test', fullName: 'Ops' } }), 201)).tenant.id;
  const hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  ownerId = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Das Roadways', phone: '9437333333' }), 201)).id;
  truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD04F5555', vehicleType: 'Truck', ownership: 'LEASED', ownerId, fuelTankLitres: 300, expectedKmpl: 4 }), 201)).id;
  otherTruck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD04F6666', vehicleType: 'Truck' }), 201)).id;
  await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/users`, admin(), { email: 'owner@das.test', fullName: 'Das' }), 201);
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  const driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@bhitar.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'manager@bhitar.test', fullName: 'Manager', roleIds: [role('MANAGER')] }), 201);
  for (const who of [driver(), manager(), vendor()]) await ok(h.call('GET', '/v1/me', who));
  const customerId = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Paradip Fertilisers' }), 201)).id;
  const trip = await ok(h.call('POST', '/v1/trips', admin(), { customerId, freightAmount: 60000, stops: [{ kind: 'PICKUP', name: 'Paradip' }, { kind: 'DELIVERY', name: 'Sambalpur' }] }), 201);
  tripId = trip.id;
  await ok(h.call('POST', `/v1/trips/${tripId}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: trip.version }));
});

describe('recording fuel', () => {
  it('a driver records fuel for the truck on their trip, once even if the phone retries', async () => {
    const body = { idempotencyKey: key(), vehicleId: truck, tripId, litres: 200, pricePerLitre: 92.5, amount: 18500, odometerKm: 100000, filledAt: hoursAgo(48), receiptNo: 'IOC-7781' };
    const first = await ok(h.call('POST', '/v1/fuel', driver(), body), 201);
    expect(first.anomalies).toEqual([]);
    expect(first.status).toBe('PENDING');
    const again = await ok(h.call('POST', '/v1/fuel', driver(), body), 200);
    expect(again.id).toBe(first.id);
  });

  it('a driver cannot book fuel against another truck', async () => {
    const res = await h.call('POST', '/v1/fuel', driver(), { idempotencyKey: key(), vehicleId: otherTruck, litres: 50, pricePerLitre: 92, amount: 4600, filledAt: hoursAgo(1) });
    expect(res.status).toBe(403);
  });

  it('refuses an amount that does not match litres × price', async () => {
    const res = await h.call('POST', '/v1/fuel', driver(), { idempotencyKey: key(), vehicleId: truck, tripId, litres: 100, pricePerLitre: 90, amount: 12000, filledAt: hoursAgo(1) });
    expect(res.status).toBe(400);
  });

  it('flags a fill for review rather than accusing anyone', async () => {
    const res = await ok(
      h.call('POST', '/v1/fuel', driver(), {
        idempotencyKey: key(),
        vehicleId: truck,
        tripId,
        litres: 320, // more than the 300 L tank
        pricePerLitre: 92.5,
        amount: 29600,
        odometerKm: 100400, // 400 km on 320 L = 1.25 km/l against 4 expected
        filledAt: hoursAgo(2),
        receiptNo: 'IOC-7781', // same receipt as before
      }),
      201,
    );
    expect(res.anomalies.map((a: { code: string }) => a.code).sort()).toEqual(['DUPLICATE_RECEIPT', 'EXCEEDS_TANK', 'LOW_MILEAGE']);
    expect(res.status).toBe('PENDING');
  });
});

describe('approval', () => {
  it('nobody approves their own entry; a rejection needs a reason', async () => {
    const own = await ok(h.call('POST', '/v1/fuel', manager(), { idempotencyKey: key(), vehicleId: otherTruck, litres: 40, pricePerLitre: 93, amount: 3720, filledAt: hoursAgo(5) }), 201);
    expect((await h.call('POST', `/v1/fuel/${own.id}/decision`, manager(), { decision: 'APPROVED', version: own.version })).status).toBe(403);
    expect((await h.call('POST', `/v1/fuel/${own.id}/decision`, admin(), { decision: 'REJECTED', version: own.version })).status).toBe(400);
    await ok(h.call('POST', `/v1/fuel/${own.id}/decision`, admin(), { decision: 'REJECTED', note: 'Duplicate entry', version: own.version }));
  });

  it('drivers cannot approve', async () => {
    const list = await ok(h.call('GET', '/v1/fuel?status=PENDING', admin()));
    const e = list.items[0];
    expect((await h.call('POST', `/v1/fuel/${e.id}/decision`, driver(), { decision: 'APPROVED', version: e.version })).status).toBe(403);
  });

  it('an approved reading moves the truck odometer forward', async () => {
    const list = await ok(h.call('GET', `/v1/fuel?status=PENDING&vehicleId=${truck}`, admin()));
    for (const e of list.items) await ok(h.call('POST', `/v1/fuel/${e.id}/decision`, manager(), { decision: 'APPROVED', version: e.version }));
    expect((await ok(h.call('GET', `/v1/vehicles/${truck}`, admin()))).odometerKm).toBe(100400);
  });
});

describe('expenses and trip profit', () => {
  it('records trip expenses with approval, and shows freight against approved costs', async () => {
    const toll = await ok(h.call('POST', '/v1/expenses', driver(), { idempotencyKey: key(), tripId, category: 'TOLL', amount: 1450, incurredAt: hoursAgo(3), paidBy: 'FASTAG' }), 201);
    const loading = await ok(h.call('POST', '/v1/expenses', driver(), { idempotencyKey: key(), tripId, category: 'LOADING_CHARGES', amount: 2000, incurredAt: hoursAgo(3), recoverable: true }), 201);
    await ok(h.call('POST', '/v1/expenses', driver(), { idempotencyKey: key(), tripId, category: 'PARKING', amount: 300, incurredAt: hoursAgo(3) }), 201);
    for (const e of [toll, loading]) await ok(h.call('POST', `/v1/expenses/${e.id}/decision`, manager(), { decision: 'APPROVED', version: e.version }));
    const costs = await ok(h.call('GET', `/v1/trips/${tripId}/costs`, admin()));
    expect(costs).toMatchObject({
      freight: 60000,
      fuelCost: 48100, // the two approved fills: 18,500 + 29,600
      expenses: { TOLL: 1450, LOADING_CHARGES: 2000 },
      totalCost: 51550,
      recoverable: 2000,
      profit: 10450,
      pending: { fuel: 0, expenses: 1 },
    });
  });

  it('an expense must point at a trip or a truck', async () => {
    expect((await h.call('POST', '/v1/expenses', admin(), { idempotencyKey: key(), category: 'OTHER', amount: 10, incurredAt: hoursAgo(1) })).status).toBe(400);
  });

  it('the fleet owner sees fuel for their truck, read-only', async () => {
    const list = await ok(h.call('GET', '/v1/fuel', vendor()));
    expect(list.items.every((e: { vehicleId: string }) => e.vehicleId === truck)).toBe(true);
    expect(list.items.length).toBeGreaterThan(0);
    expect((await h.call('GET', `/v1/trips/${tripId}/costs`, vendor())).status).toBe(403);
    expect((await h.call('POST', '/v1/fuel', vendor(), { idempotencyKey: key(), vehicleId: truck, litres: 10, pricePerLitre: 90, amount: 900, filledAt: hoursAgo(1) })).status).toBe(403);
  });

  it('summarises mileage and cost per km from approved full tanks', async () => {
    const s = await ok(h.call('GET', '/v1/fuel/summary', admin()));
    const row = s.items.find((r: { vehicleId: string }) => r.vehicleId === truck);
    expect(row).toMatchObject({ fills: 2, litres: 520, km: 400, kmpl: 1.25, expectedKmpl: 4, variancePct: -68.8 });
  });
});

describe('anomaly rule', () => {
  const base = { tankLitres: 400, expectedKmpl: 4, previous: [] };
  it('flags a price far from the recent average and a fill away from the truck', () => {
    const prev = [1, 2, 3].map((i) => ({ filledAt: hoursAgo(24 * i), litres: 100, amount: 9200, odometerKm: null, receiptNo: null, fullTank: true, pricePerLitre: 92 }));
    const out = fuelAnomalies({ litres: 100, amount: 12000, pricePerLitre: 120, filledAt: hoursAgo(1) }, { ...base, previous: prev, distanceFromTruckKm: 35 });
    expect(out.map((a) => a.code)).toEqual(['PRICE_OUT_OF_RANGE', 'FAR_FROM_TRUCK']);
  });
  it('flags an odometer that went backwards', () => {
    const prev = [{ filledAt: hoursAgo(24), litres: 100, amount: 9200, odometerKm: 5000, receiptNo: null, fullTank: true, pricePerLitre: 92 }];
    expect(fuelAnomalies({ litres: 50, amount: 4600, pricePerLitre: 92, odometerKm: 4900, filledAt: hoursAgo(1) }, { ...base, previous: prev }).map((a) => a.code)).toEqual(['ODOMETER_BACKWARDS']);
  });
});
