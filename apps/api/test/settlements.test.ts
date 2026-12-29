import { beforeAll, describe, expect, it } from 'vitest';
import { computeSettlement, financialYear, proratedMonthly, tdsRate } from '@viking/domain';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let hq: string;
let ownerId: string;
let truck: string;
let tripId: string;
const admin = () => user('s-admin', 'accounts@konark.test', tenant);
const manager = () => user('s-manager', 'ops@konark.test', tenant);
const driver = () => user('s-driver', 'driver@konark.test', tenant);
const vendor = () => user('s-vendor', 'owner@mohanty.test', tenant);

const ist = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const today = ist(new Date());
const monthStart = `${today.slice(0, 8)}01`;
const daysAgo = (n: number) => ist(new Date(Date.now() - n * 86_400_000));
const hoursAgo = (n: number) => new Date(Date.now() - n * 3600_000).toISOString();
let k = 0;
const key = () => `ls-${++k}-${Date.now()}`;

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

async function move(id: string, status: string, who = admin()) {
  const t = (await h.call('GET', `/v1/trips/${id}`, admin())).body;
  return ok(h.call('POST', `/v1/trips/${id}/status`, who, { status, version: t.version }));
}

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Konark Logistics', slug: 'konark', admin: { email: 'accounts@konark.test', fullName: 'Accounts' } }), 201)).tenant.id;
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  ownerId = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Mohanty Carriers', ownerType: 'INDIVIDUAL', pan: 'ABCPM1234E', phone: '9437444444' }), 201)).id;
  truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD02K7777', vehicleType: 'Truck', ownership: 'LEASED', ownerId, fuelTankLitres: 300, expectedKmpl: 4 }), 201)).id;
  await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/users`, admin(), { email: 'owner@mohanty.test', fullName: 'Mohanty' }), 201);
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  const driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@konark.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@konark.test', fullName: 'Ops', roleIds: [role('MANAGER')] }), 201);
  for (const who of [driver(), manager(), vendor()]) await ok(h.call('GET', '/v1/me', who));
  const customerId = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Rourkela Steel' }), 201)).id;
  const trip = await ok(h.call('POST', '/v1/trips', admin(), { customerId, freightAmount: 60000, stops: [{ kind: 'PICKUP', name: 'Konark' }, { kind: 'DELIVERY', name: 'Rourkela' }] }), 201);
  tripId = trip.id;
  await ok(h.call('POST', `/v1/trips/${tripId}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: trip.version }));
  for (const s of ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT']) await move(tripId, s, driver());
  // Fuel and a toll on the trip, approved by someone other than the driver.
  const fuel = await ok(h.call('POST', '/v1/fuel', driver(), { idempotencyKey: key(), vehicleId: truck, tripId, litres: 200, pricePerLitre: 92.5, amount: 18500, filledAt: hoursAgo(2) }), 201);
  await ok(h.call('POST', `/v1/fuel/${fuel.id}/decision`, manager(), { decision: 'APPROVED', version: fuel.version }));
  const toll = await ok(h.call('POST', '/v1/expenses', driver(), { idempotencyKey: key(), tripId, category: 'TOLL', amount: 1450, incurredAt: hoursAgo(2), paidBy: 'FASTAG' }), 201);
  await ok(h.call('POST', `/v1/expenses/${toll.id}/decision`, manager(), { decision: 'APPROVED', version: toll.version }));
  // A loading charge is not on the owner's list of deductions.
  const loading = await ok(h.call('POST', '/v1/expenses', driver(), { idempotencyKey: key(), tripId, category: 'LOADING_CHARGES', amount: 800, incurredAt: hoursAgo(2), paidBy: 'DRIVER_CASH' }), 201);
  await ok(h.call('POST', `/v1/expenses/${loading.id}/decision`, manager(), { decision: 'APPROVED', version: loading.version }));
  for (const s of ['ARRIVED', 'UNLOADING', 'UNLOADED']) await move(tripId, s, driver());
  await move(tripId, 'POD_VERIFIED');
});

describe('settlement rules', () => {
  it('works out TDS on hire payments', () => {
    expect(tdsRate({ ownerType: 'INDIVIDUAL', pan: 'ABCPM1234E' }, false)).toBe(1);
    expect(tdsRate({ ownerType: 'FIRM', pan: 'ABCFM1234E' }, false)).toBe(2);
    expect(tdsRate({ ownerType: 'FIRM', pan: 'ABCFM1234E' }, true)).toBe(0);
    expect(tdsRate({ ownerType: 'INDIVIDUAL', pan: null }, true)).toBe(20);
  });

  it('pro-rates monthly hire by the days of each month', () => {
    expect(proratedMonthly(31000, '2026-12-01', '2026-12-31')).toBe(31000);
    expect(proratedMonthly(30000, '2026-11-16', '2026-12-15')).toBe(29516.13);
  });

  it('deducts no TDS while under ₹30,000 a time and ₹1,00,000 a year', () => {
    const base = {
      terms: { basis: 'PER_TRIP' as const, sharePct: null, perTripAmount: 12500.5, monthlyRent: null },
      periodFrom: '2026-12-01',
      periodTo: '2026-12-31',
      trips: [{ id: 't1', tripNo: 'T1', freight: 1, registrationNo: null, endedOn: '2026-12-02' }, { id: 't2', tripNo: 'T2', freight: 1, registrationNo: null, endedOn: '2026-12-03' }],
      vehicles: [],
      fuel: [],
      expenses: [],
      advances: [],
      tdsRatePct: 2,
    };
    expect(computeSettlement({ ...base, earnedEarlierThisYear: 0 }).tds).toBe(0);
    const over = computeSettlement({ ...base, earnedEarlierThisYear: 80000 });
    // Crossing ₹1,00,000: 2% of this 25,001 (500) and of the 80,000 settled earlier untaxed (1,600).
    expect(over.tds).toBe(2100);
    expect(over.net).toBe(22901);
    expect(over.lines.filter((l) => l.kind === 'TDS').map((l) => l.amount)).toEqual([-500, -1600]);
    // Tax already taken from the earlier settlements is not taken twice.
    expect(computeSettlement({ ...base, earnedEarlierThisYear: 80000, tdsEarlierThisYear: 1600 }).tds).toBe(500);
    expect(tdsRate({ ownerType: 'HUF', pan: 'AAAHA1234A' }, false)).toBe(1);
    expect(tdsRate({ ownerType: 'FIRM', pan: 'AAAFA1234A' }, false)).toBe(2);
  });
});

describe('fleet-owner settlements', () => {
  let draft: any;

  it('needs lease terms before a settlement can be prepared', async () => {
    const r = await h.call('POST', '/v1/settlements', manager(), { ownerId, periodFrom: monthStart, periodTo: today });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/lease terms/);
  });

  it('saves lease terms; the fleet owner can read but not change them', async () => {
    const terms = { basis: 'REVENUE_SHARE', sharePct: 80, deductFuel: true, deductCategories: ['TOLL'], effectiveFrom: daysAgo(40) };
    expect((await h.call('PUT', `/v1/fleet-owners/${ownerId}/lease-terms`, vendor(), terms)).status).toBe(403);
    await ok(h.call('PUT', `/v1/fleet-owners/${ownerId}/lease-terms`, manager(), terms));
    const read = await ok(h.call('GET', `/v1/fleet-owners/${ownerId}/lease-terms`, vendor()));
    expect(read.terms.sharePct).toBe(80);
    expect(read.tdsRate).toBe(1);
  });

  it('records an advance once, even if retried', async () => {
    const body = { idempotencyKey: key(), paidOn: daysAgo(3), amount: 5000, mode: 'UPI', reference: 'UPI998' };
    const a = await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/advances`, manager(), body), 201);
    const again = await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/advances`, manager(), body), 200);
    expect(again.id).toBe(a.id);
    expect((await h.call('POST', `/v1/fleet-owners/${ownerId}/advances`, vendor(), { ...body, idempotencyKey: key() })).status).toBe(403);
  });

  it('prepares a settlement: share of freight less fuel, tolls, advances and TDS', async () => {
    draft = await ok(h.call('POST', '/v1/settlements', manager(), { ownerId, periodFrom: monthStart, periodTo: today }), 201);
    expect(draft.status).toBe('DRAFT');
    expect(draft.gross).toBe(48000);
    expect(draft.fuel).toBe(18500);
    expect(draft.expenses).toBe(1450); // the loading charge is not deducted
    expect(draft.advances).toBe(5000);
    expect(draft.tdsRate).toBe(1);
    expect(draft.tds).toBe(480);
    expect(draft.net).toBe(22570);
    const detail = await ok(h.call('GET', `/v1/settlements/${draft.id}`, manager()));
    expect(detail.lines.map((l: any) => l.kind)).toEqual(['EARNING', 'FUEL', 'EXPENSE', 'ADVANCE', 'TDS']);
  });

  it('refuses an overlapping period and hides drafts from the fleet owner', async () => {
    expect((await h.call('POST', '/v1/settlements', manager(), { ownerId, periodFrom: daysAgo(60), periodTo: monthStart })).status).toBe(409);
    expect((await ok(h.call('GET', '/v1/settlements', vendor()))).items).toEqual([]);
    expect((await h.call('GET', `/v1/settlements/${draft.id}`, vendor())).status).toBe(404);
  });

  it('must be approved by someone else, on the figures they saw', async () => {
    expect((await h.call('POST', `/v1/settlements/${draft.id}/approve`, manager(), { version: draft.version })).status).toBe(403);
    // A further advance lands after the draft was prepared: approval sends it back for review.
    await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/advances`, admin(), { idempotencyKey: key(), paidOn: today, amount: 2000, mode: 'CASH' }), 201);
    const stale = await h.call('POST', `/v1/settlements/${draft.id}/approve`, admin(), { version: draft.version });
    expect(stale.status).toBe(409);
    draft = await ok(h.call('GET', `/v1/settlements/${draft.id}`, admin()));
    expect(draft.net).toBe(20570);
    const approved = await ok(h.call('POST', `/v1/settlements/${draft.id}/approve`, admin(), { version: draft.version }));
    expect(approved.status).toBe('APPROVED');
    expect(approved.settlementNo).toBe(`LS/${financialYear(today)}/0001`);
    draft = approved;
  });

  it('freezes an approved settlement, even for a superuser', async () => {
    await expect(h.asSuperuser(() => h.pg.query(`update settlement set net = 1 where id = '${draft.id}'`))).rejects.toThrow(/cannot be edited/);
    await expect(h.asSuperuser(() => h.pg.query(`delete from settlement_line where settlement_id = '${draft.id}'`))).rejects.toThrow(/cannot change/);
  });

  it('the fleet owner sees the approved settlement and its lines', async () => {
    const list = await ok(h.call('GET', '/v1/settlements', vendor()));
    expect(list.items.map((s: any) => s.settlementNo)).toEqual([draft.settlementNo]);
    const detail = await ok(h.call('GET', `/v1/settlements/${draft.id}`, vendor()));
    expect(detail.lines).toHaveLength(6);
    expect((await h.call('POST', '/v1/settlements', vendor(), { ownerId, periodFrom: monthStart, periodTo: today })).status).toBe(403);
  });

  it('records the payout; a paid settlement cannot be cancelled', async () => {
    expect((await h.call('POST', `/v1/settlements/${draft.id}/pay`, manager(), { paidOn: today, mode: 'NEFT', version: draft.version })).status).toBe(403);
    const paid = await ok(h.call('POST', `/v1/settlements/${draft.id}/pay`, admin(), { paidOn: today, mode: 'NEFT', reference: 'UTR777', version: draft.version }));
    expect(paid.status).toBe('PAID');
    expect((await h.call('POST', `/v1/settlements/${draft.id}/cancel`, admin(), { reason: 'Entered by mistake', version: paid.version })).status).toBe(409);
  });

  it('a cancelled settlement releases its trips, fuel and advances', async () => {
    const owner2 = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Sahu Transport', ownerType: 'FIRM', pan: 'ABCFS1234E', phone: '9437555555' }), 201)).id;
    await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD02K8888', vehicleType: 'Truck', ownership: 'LEASED', ownerId: owner2 }), 201);
    await ok(h.call('PUT', `/v1/fleet-owners/${owner2}/lease-terms`, manager(), { basis: 'FIXED_MONTHLY', monthlyRent: 31000, effectiveFrom: monthStart }));
    await ok(h.call('POST', `/v1/fleet-owners/${owner2}/advances`, manager(), { idempotencyKey: key(), paidOn: today, amount: 1000, mode: 'CASH' }), 201);
    const s = await ok(h.call('POST', '/v1/settlements', manager(), { ownerId: owner2, periodFrom: monthStart, periodTo: today }), 201);
    expect(s.gross).toBe(proratedMonthly(31000, monthStart, today));
    const approved = await ok(h.call('POST', `/v1/settlements/${s.id}/approve`, admin(), { version: s.version }));
    const cancelled = await ok(h.call('POST', `/v1/settlements/${s.id}/cancel`, admin(), { reason: 'Wrong monthly hire', version: approved.version }));
    expect(cancelled.status).toBe('CANCELLED');
    const again = await ok(h.call('POST', '/v1/settlements', manager(), { ownerId: owner2, periodFrom: monthStart, periodTo: today }), 201);
    expect(again.advances).toBe(1000);
  });

  it('when the owner ends up owing, the balance is carried to the next settlement', async () => {
    const owner3 = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Nayak Roadlines', phone: '9437666666' }), 201)).id;
    await ok(h.call('PUT', `/v1/fleet-owners/${owner3}/lease-terms`, manager(), { basis: 'PER_TRIP', perTripAmount: 15000, effectiveFrom: monthStart }));
    await ok(h.call('POST', `/v1/fleet-owners/${owner3}/advances`, manager(), { idempotencyKey: key(), paidOn: today, amount: 3000, mode: 'CASH' }), 201);
    const s = await ok(h.call('POST', '/v1/settlements', manager(), { ownerId: owner3, periodFrom: monthStart, periodTo: today }), 201);
    expect(s.net).toBe(-3000);
    const closed = await ok(h.call('POST', `/v1/settlements/${s.id}/approve`, admin(), { version: s.version }));
    expect(closed.status).toBe('PAID');
    const advances = (await ok(h.call('GET', `/v1/fleet-owners/${owner3}/advances`, admin()))).items;
    const carried = advances.find((a: any) => a.kind === 'CARRY_FORWARD');
    expect(carried.amount).toBe(3000);
    expect(carried.reference).toBe(closed.settlementNo);
    await expect(h.asSuperuser(() => h.pg.query(`delete from fleet_owner_advance where id = '${carried.id}'`))).rejects.toThrow(/cannot be changed/);
  });
});
