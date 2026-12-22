import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let hq: string;
let driverId: string;
let customer: string;
let truckNo = 0;
const admin = () => user('dt-admin', 'accounts@kalinga.test', tenant);
const manager = () => user('dt-manager', 'ops@kalinga.test', tenant);
const driver = () => user('dt-driver', 'driver@kalinga.test', tenant);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

async function move(id: string, status: string, extra: Record<string, unknown> = {}) {
  const t = (await h.call('GET', `/v1/trips/${id}`, admin())).body;
  return ok(h.call('POST', `/v1/trips/${id}/status`, status === 'POD_VERIFIED' ? admin() : driver(), { status, version: t.version, ...extra }));
}

/** Moves the trip's recorded stage times, as if the stages had happened hours apart. */
async function setStageHours(tripId: string, hours: Record<string, number>) {
  const start = Date.now() - 200 * 3_600_000;
  await h.asSuperuser(async () => {
    for (const [status, hr] of Object.entries(hours)) {
      await h.pg.query(`update trip_status_history set created_at = $1 where trip_id = $2 and to_status = $3`, [new Date(start + hr * 3_600_000).toISOString(), tripId, status]);
    }
  });
}

async function deliveredTrip(hours: Record<string, number>) {
  const truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: `OD14D${String(++truckNo).padStart(4, '0')}`, vehicleType: 'Truck' }), 201)).id;
  const t = await ok(h.call('POST', '/v1/trips', admin(), { customerId: customer, freightAmount: 50000, stops: [{ kind: 'PICKUP', name: 'Jharsuguda' }, { kind: 'DELIVERY', name: 'Vizag' }] }), 201);
  await ok(h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: t.version }));
  for (const s of ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING', 'UNLOADED']) await move(t.id, s);
  await setStageHours(t.id, hours);
  await move(t.id, 'POD_VERIFIED');
  return t.id as string;
}

// Kept 61.5 h at loading (24 free: 2 days charged), 20 h at unloading (free).
const SLOW_LOADING = { TRUCK_ARRIVED: 0, LOADING: 30, LOADED: 61.5, IN_TRANSIT: 62, ARRIVED: 80, UNLOADING: 85, UNLOADED: 100 };

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Kalinga Freight', slug: 'kalinga', admin: { email: 'accounts@kalinga.test', fullName: 'Accounts' } }), 201)).tenant.id;
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@kalinga.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@kalinga.test', fullName: 'Ops', roleIds: [role('MANAGER')] }), 201);
  for (const who of [driver(), manager()]) await ok(h.call('GET', '/v1/me', who));
  customer = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Jharsuguda Steel', gstin: '21AABCJ1234L1Z5', billingAddress: 'Jharsuguda, Odisha' }), 201)).id;
  await ok(h.call('PUT', '/v1/billing-settings', admin(), { legalName: 'Kalinga Freight Pvt Ltd', gstRegime: 'RCM', gstRate: 5, invoicePrefix: 'KF', pan: 'AABCK1234K', bankName: 'SBI', bankAccountNo: '30012345678', bankIfsc: 'SBIN0001234' }));
});

describe('detention charges', () => {
  it('rate cards take free hours and a charge per day, both or neither', async () => {
    expect((await h.call('POST', '/v1/rate-cards', manager(), { name: 'Half terms', validFrom: '2026-01-01', detentionFreeHours: 24 })).status).toBe(400);
    const card = await ok(h.call('POST', '/v1/rate-cards', manager(), { customerId: customer, name: 'Jharsuguda Steel 2026', validFrom: '2026-01-01', detentionFreeHours: 24, detentionPerDay: 1500 }), 201);
    expect(card).toMatchObject({ detentionFreeHours: 24, detentionPerDay: 1500 });
  });

  it('works out the waiting at loading and unloading from the trip’s stage times', async () => {
    const tripId = await deliveredTrip(SLOW_LOADING);
    const d = await ok(h.call('GET', `/v1/trips/${tripId}/detention`, manager()));
    expect(d.terms).toMatchObject({ freeHours: 24, perDay: 1500, cardName: 'Jharsuguda Steel 2026' });
    expect(d.places).toEqual([
      { place: 'LOADING', waitedHours: 61.5, chargeableDays: 2, amount: 3000 },
      { place: 'UNLOADING', waitedHours: 20, chargeableDays: 0, amount: 0 },
    ]);
    expect(d.billable).toBe(3000);
    expect((await h.call('GET', `/v1/trips/${tripId}/detention`, driver())).status).toBe(403);

    // Ready to invoice shows it, and the invoice carries it as its own line.
    const ready = await ok(h.call('GET', `/v1/invoices/billable?customerId=${customer}`, manager()));
    expect(ready.items.find((r: { id: string }) => r.id === tripId).detention).toBe(3000);
    const inv = await ok(h.call('POST', '/v1/invoices', manager(), { customerId: customer, tripIds: [tripId] }), 201);
    const full = await ok(h.call('GET', `/v1/invoices/${inv.id}`, manager()));
    const line = full.lines.find((l: { kind: string }) => l.kind === 'DETENTION');
    expect(line.taxableValue).toBe(3000);
    expect(line.description).toContain('Detention at loading');
    expect(line.description).toContain('2 days beyond 24 free hours');

    // Leaving charges off leaves detention off too.
    const plain = await ok(h.call('POST', '/v1/invoices', manager(), { customerId: customer, tripIds: [await deliveredTrip(SLOW_LOADING)], includeCharges: false }), 201);
    expect((await ok(h.call('GET', `/v1/invoices/${plain.id}`, manager()))).lines.map((l: { kind: string }) => l.kind)).toEqual(['FREIGHT']);
  });

  it('can be waived with a reason, and restored', async () => {
    const tripId = await deliveredTrip(SLOW_LOADING);
    expect((await h.call('POST', `/v1/trips/${tripId}/detention/waive`, manager(), { reason: 'x' })).status).toBe(400);
    const waived = await ok(h.call('POST', `/v1/trips/${tripId}/detention/waive`, manager(), { reason: 'Goodwill for a new customer' }));
    expect(waived).toMatchObject({ amount: 3000, billable: 0, waived: { reason: 'Goodwill for a new customer' } });
    expect((await h.call('POST', `/v1/trips/${tripId}/detention/waive`, manager(), { reason: 'Goodwill again' })).status).toBe(409);
    const inv = await ok(h.call('POST', '/v1/invoices', manager(), { customerId: customer, tripIds: [tripId] }), 201);
    expect((await ok(h.call('GET', `/v1/invoices/${inv.id}`, manager()))).lines.some((l: { kind: string }) => l.kind === 'DETENTION')).toBe(false);
    expect((await ok(h.call('POST', `/v1/trips/${tripId}/detention/restore`, manager()))).billable).toBe(3000);
  });

  it('charges nothing within the free time or without terms', async () => {
    const quick = await deliveredTrip({ TRUCK_ARRIVED: 0, LOADING: 2, LOADED: 10, IN_TRANSIT: 11, ARRIVED: 30, UNLOADING: 31, UNLOADED: 40 });
    expect((await ok(h.call('GET', `/v1/trips/${quick}/detention`, manager()))).amount).toBe(0);
    const other = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'No Contract Ltd' }), 201)).id;
    const t = await ok(h.call('POST', '/v1/trips', admin(), { customerId: other, freightAmount: 1000, stops: [{ kind: 'PICKUP', name: 'A town' }, { kind: 'DELIVERY', name: 'B town' }] }), 201);
    expect(await ok(h.call('GET', `/v1/trips/${t.id}/detention`, manager()))).toMatchObject({ terms: null, amount: 0 });
  });
});

describe('stage times sent late from a phone without signal', () => {
  it('keeps the time the stage happened, within limits', async () => {
    const truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD14E0001', vehicleType: 'Truck' }), 201)).id;
    const t = await ok(h.call('POST', '/v1/trips', admin(), { customerId: customer, freightAmount: 1000, stops: [{ kind: 'PICKUP', name: 'Sambalpur' }, { kind: 'DELIVERY', name: 'Rourkela' }] }), 201);
    await ok(h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: t.version }));
    await setStageHours(t.id, { ASSIGNED: 0 }); // assigned 200 h ago
    const tenHoursAgo = new Date(Date.now() - 10 * 3_600_000).toISOString();
    await move(t.id, 'TRUCK_ARRIVED', { happenedAt: tenHoursAgo });
    expect((await move(t.id, 'LOADING', { happenedAt: new Date(Date.now() + 3_600_000).toISOString() }).catch(() => null))).toBeNull();
    const history = await h.asSuperuser(() => h.pg.query<{ to_status: string; created_at: Date }>(`select to_status, created_at from trip_status_history where trip_id = $1 order by id`, [t.id]));
    const arrived = history.rows.find((r) => r.to_status === 'TRUCK_ARRIVED')!;
    expect(Math.abs(new Date(arrived.created_at).getTime() - Date.parse(tenHoursAgo))).toBeLessThan(1000);
    // Never before the previous stage.
    await move(t.id, 'LOADING', { happenedAt: new Date(Date.now() - 20 * 3_600_000).toISOString() });
    const again = await h.asSuperuser(() => h.pg.query<{ to_status: string; created_at: Date }>(`select to_status, created_at from trip_status_history where trip_id = $1 order by id`, [t.id]));
    const loading = again.rows.find((r) => r.to_status === 'LOADING')!;
    expect(new Date(loading.created_at).getTime()).toBe(new Date(arrived.created_at).getTime());
  });
});
