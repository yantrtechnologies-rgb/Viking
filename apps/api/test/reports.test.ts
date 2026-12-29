import { beforeAll, describe, expect, it } from 'vitest';
import { previousPeriod, tripEconomics } from '@viking/domain';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let hq: string;
let driverId: string;
let customerA: string;
let customerB: string;
let ownTruck: string;
let leasedTruck: string;
let ownerId: string;
const admin = () => user('rp-admin', 'ops@chilika.test', tenant);
const manager = () => user('rp-manager', 'manager@chilika.test', tenant);
const driver = () => user('rp-driver', 'driver@chilika.test', tenant);
const vendor = () => user('rp-vendor', 'owner@swain.test', tenant);

const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const monthStart = `${today.slice(0, 8)}01`;
const hoursAgo = (n: number) => new Date(Date.now() - n * 3600_000).toISOString();
let k = 0;
const key = () => `rp-${++k}-${Date.now()}`;

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

async function move(id: string, status: string, who = admin()) {
  const t = (await h.call('GET', `/v1/trips/${id}`, admin())).body;
  return ok(h.call('POST', `/v1/trips/${id}/status`, who, { status, version: t.version }));
}

/** A delivered trip with optional fuel and expenses, all approved. */
async function trip(customerId: string, truck: string, freightAmount: number, fuel: number, toll: number, to = 'Berhampur') {
  const t = await ok(h.call('POST', '/v1/trips', admin(), { customerId, freightAmount, stops: [{ kind: 'PICKUP', name: 'Chilika' }, { kind: 'DELIVERY', name: to }] }), 201);
  await ok(h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: t.version }));
  for (const s of ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT']) await move(t.id, s, driver());
  if (fuel) {
    const f = await ok(h.call('POST', '/v1/fuel', driver(), { idempotencyKey: key(), vehicleId: truck, tripId: t.id, litres: fuel / 100, pricePerLitre: 100, amount: fuel, filledAt: hoursAgo(1) }), 201);
    await ok(h.call('POST', `/v1/fuel/${f.id}/decision`, manager(), { decision: 'APPROVED', version: f.version }));
  }
  if (toll) {
    const e = await ok(h.call('POST', '/v1/expenses', driver(), { idempotencyKey: key(), tripId: t.id, category: 'TOLL', amount: toll, incurredAt: hoursAgo(1), paidBy: 'FASTAG' }), 201);
    await ok(h.call('POST', `/v1/expenses/${e.id}/decision`, manager(), { decision: 'APPROVED', version: e.version }));
  }
  for (const s of ['ARRIVED', 'UNLOADING', 'UNLOADED']) await move(t.id, s, driver());
  await move(t.id, 'POD_VERIFIED');
  return t.id as string;
}

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Chilika Carriers', slug: 'chilika', admin: { email: 'ops@chilika.test', fullName: 'Ops' } }), 201)).tenant.id;
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@chilika.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'manager@chilika.test', fullName: 'Manager', roleIds: [role('MANAGER')] }), 201);
  ownerId = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Swain Roadways', phone: '9437999999' }), 201)).id;
  await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/users`, admin(), { email: 'owner@swain.test', fullName: 'Swain' }), 201);
  for (const who of [driver(), manager(), vendor()]) await ok(h.call('GET', '/v1/me', who));
  ownTruck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD07C1111', vehicleType: 'Truck' }), 201)).id;
  leasedTruck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD07C2222', vehicleType: 'Truck', ownership: 'LEASED', ownerId }), 201)).id;
  await ok(h.call('PUT', `/v1/fleet-owners/${ownerId}/lease-terms`, admin(), { basis: 'REVENUE_SHARE', sharePct: 80, deductFuel: true, deductCategories: [], effectiveFrom: monthStart }));
  customerA = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Ganjam Salt' }), 201)).id;
  customerB = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Puri Cashew' }), 201)).id;
  await trip(customerA, ownTruck, 30000, 12000, 1000); // own truck: 30000 − 12000 − 1000 = 17000
  await trip(customerB, leasedTruck, 50000, 15000, 2000, 'Rayagada'); // leased: 50000 − (15000 + 2000 + 40000 − 15000) = 8000
  await trip(customerA, ownTruck, 10000, 9000, 1500, 'Rayagada'); // a loss: −500
});

describe('profitability rules', () => {
  it('a leased truck costs the owner’s share, less what is recovered from them', () => {
    const e = tripEconomics({
      freight: 50000,
      fuel: [{ amount: 15000 }],
      expenses: [{ amount: 2000, category: 'TOLL', paidBy: 'FASTAG', recoverable: false }, { amount: 700, category: 'LOADING_CHARGES', paidBy: 'DRIVER_CASH', recoverable: true }, { amount: 300, category: 'PARKING', paidBy: 'FLEET_OWNER', recoverable: false }],
      lease: { basis: 'REVENUE_SHARE', sharePct: 80, perTripAmount: null, deductFuel: true, deductCategories: ['TOLL'] },
      settledEarning: null,
    });
    expect(e).toMatchObject({ revenue: 50700, fuel: 15000, expenses: 2700, ownerHire: 40000, recoveries: 17000, cost: 40700, contribution: 10000, hireEstimated: true });
  });

  it('uses the settled earning once there is one', () => {
    const e = tripEconomics({ freight: 50000, fuel: [], expenses: [], lease: { basis: 'REVENUE_SHARE', sharePct: 80, perTripAmount: null, deductFuel: false, deductCategories: [] }, settledEarning: 39000 });
    expect(e).toMatchObject({ ownerHire: 39000, contribution: 11000, hireEstimated: false });
  });

  it('counts detention the customer owes as revenue', () => {
    const e = tripEconomics({ freight: 40000, fuel: [{ amount: 10000 }], expenses: [], lease: null, settledEarning: null, detention: 2000 });
    expect(e).toMatchObject({ revenue: 42000, cost: 10000, contribution: 32000 });
  });

  it('compares with the period just before', () => {
    expect(previousPeriod('2026-12-01', '2026-12-31')).toEqual({ from: '2026-10-31', to: '2026-11-30' });
  });
});

describe('reports', () => {
  it('is for the office only', async () => {
    expect((await h.call('GET', '/v1/reports/overview', vendor())).status).toBe(403);
    expect((await h.call('GET', '/v1/reports/profitability', driver())).status).toBe(403);
    await ok(h.call('GET', '/v1/reports/overview', manager()));
  });

  it('shows each trip’s contribution, worst last', async () => {
    const r = await ok(h.call('GET', `/v1/reports/profitability?from=${monthStart}&to=${today}&groupBy=trip`, admin()));
    expect(r.rows.map((x: any) => x.contribution)).toEqual([17000, 8000, -500]);
    expect(r.rows[1]).toMatchObject({ registrationNo: 'OD07C2222', lane: 'Chilika to Rayagada', ownerHire: 40000, recoveries: 15000, estimated: 1 });
    expect(r.total).toMatchObject({ trips: 3, revenue: 90000, contribution: 24500, margin: 27.2 });
  });

  it('groups by customer, truck, lane and owner', async () => {
    const q = (by: string) => ok(h.call('GET', `/v1/reports/profitability?from=${monthStart}&to=${today}&groupBy=${by}`, admin()));
    const byCustomer = await q('customer');
    expect(byCustomer.rows.map((x: any) => [x.label, x.trips, x.contribution])).toEqual([['Ganjam Salt', 2, 16500], ['Puri Cashew', 1, 8000]]);
    const byTruck = await q('vehicle');
    expect(byTruck.rows.map((x: any) => [x.label, x.revenue])).toEqual([['OD07C1111', 40000], ['OD07C2222', 50000]]);
    const byLane = await q('lane');
    expect(byLane.rows.find((x: any) => x.label === 'Chilika to Rayagada').trips).toBe(2);
    const byOwner = await q('owner');
    expect(byOwner.rows.map((x: any) => x.label).sort()).toEqual(['Own trucks', 'Swain Roadways']);
  });

  it('the overview sums the period and shows what needs attention now', async () => {
    const o = await ok(h.call('GET', `/v1/reports/overview?from=${monthStart}&to=${today}`, admin()));
    expect(o.current).toMatchObject({ tripsDelivered: 3, revenue: 90000, contribution: 24500, fuelSpend: 36000 });
    expect(o.current.lossTrips).toHaveLength(1);
    // The chart's series: a point for every day of the period, adding up to the same totals.
    expect(o.current.series.unit).toBe('day');
    expect(o.current.series.points).toHaveLength(Number(today.slice(8)));
    expect(o.current.series.points.reduce((s: number, p: { trips: number }) => s + p.trips, 0)).toBe(3);
    expect(o.current.series.points.reduce((s: number, p: { revenue: number }) => s + p.revenue, 0)).toBe(90000);
    expect(o.current.topCustomers[0].label).toBe('Ganjam Salt');
    expect(o.previous.tripsDelivered).toBe(0);
    expect(o.now.attention.tripsToInvoice).toBe(3);
    expect(o.now.attention.tripsToInvoiceAmount).toBe(90000);
    expect(o.now.fleet.total).toBe(2);
  });

  it('refuses a backwards period', async () => {
    expect((await h.call('GET', `/v1/reports/overview?from=${today}&to=2020-01-01`, admin())).status).toBe(400);
  });
});
