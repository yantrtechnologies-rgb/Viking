import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let hq: string;
let driverId: string;
let customer: string;
let truckNo = 0;
const admin = () => user('lk-admin', 'owner@sambalpur.test', tenant);
const manager = () => user('lk-manager', 'ops@sambalpur.test', tenant);
const driver = () => user('lk-driver', 'driver@sambalpur.test', tenant);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
async function move(id: string, status: string) {
  const t = (await h.call('GET', `/v1/trips/${id}`, admin())).body;
  return ok(h.call('POST', `/v1/trips/${id}/status`, status === 'POD_VERIFIED' ? admin() : driver(), { status, version: t.version }));
}
/** A delivered trip; `hours` spaces its stages out, and `verifiedDaysAgo` ages the proof of delivery. */
async function trip(opts: { freightAmount?: number; hours?: Record<string, number>; verify?: boolean; verifiedDaysAgo?: number } = {}) {
  const truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: `OD15L${String(++truckNo).padStart(4, '0')}`, vehicleType: 'Truck' }), 201)).id;
  const t = await ok(h.call('POST', '/v1/trips', admin(), { customerId: customer, ...(opts.freightAmount === 0 ? {} : { freightAmount: opts.freightAmount ?? 50000 }), stops: [{ kind: 'PICKUP', name: 'Sambalpur' }, { kind: 'DELIVERY', name: 'Vizag' }] }), 201);
  await ok(h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: t.version }));
  for (const s of ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING', 'UNLOADED']) await move(t.id, s);
  if (opts.hours) {
    const start = Date.now() - 600 * 3_600_000;
    await h.asSuperuser(async () => {
      for (const [status, hr] of Object.entries(opts.hours!)) await h.pg.query(`update trip_status_history set created_at = $1 where trip_id = $2 and to_status = $3`, [new Date(start + hr * 3_600_000).toISOString(), t.id, status]);
    });
  }
  if (opts.verify !== false) await move(t.id, 'POD_VERIFIED');
  if (opts.verifiedDaysAgo) {
    await h.asSuperuser(() => h.pg.query(`update trip_status_history set created_at = now() - make_interval(days => $1) where trip_id = $2 and to_status = 'POD_VERIFIED'`, [opts.verifiedDaysAgo, t.id]));
  }
  return { id: t.id as string, tripNo: t.tripNo as string };
}
const scan = () => ok(h.call('POST', '/v1/leakage/scan', admin()));
const list = () => ok(h.call('GET', '/v1/leakage', manager()));
const about = async (tripId: string) => (await list()).items.filter((f: any) => f.tripId === tripId);
async function invoice(tripId: string, includeCharges = true) {
  const draft = await ok(h.call('POST', '/v1/invoices', admin(), { customerId: customer, tripIds: [tripId], includeCharges }), 201);
  return { draft, issue: () => ok(h.call('POST', `/v1/invoices/${draft.id}/issue`, admin(), { version: draft.version })) };
}

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Sambalpur Carriers', slug: 'sambalpur-lk', admin: { email: 'owner@sambalpur.test', fullName: 'Owner' } }), 201)).tenant.id;
  const branch = (await h.call('GET', '/v1/branches', admin())).body.items[0];
  hq = branch.id;
  await ok(h.call('PATCH', `/v1/branches/${hq}`, admin(), { gstin: '21AABCS1234K1Z9', address: 'Sambalpur, Odisha', version: branch.version }));
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@sambalpur.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@sambalpur.test', fullName: 'Ops', roleIds: [role('MANAGER')] }), 201);
  for (const who of [driver(), manager()]) await ok(h.call('GET', '/v1/me', who));
  customer = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Hirakud Aluminium', gstin: '21AABCH1234L1Z5', billingAddress: 'Hirakud, Odisha' }), 201)).id;
  await ok(h.call('PUT', '/v1/billing-settings', admin(), { legalName: 'Sambalpur Carriers Pvt Ltd', gstRegime: 'RCM', gstRate: 5, invoicePrefix: 'SC', pan: 'AABCS1234K', bankName: 'SBI', bankAccountNo: '30012345678', bankIfsc: 'SBIN0001234' }));
});

describe('revenue protection', () => {
  it('flags a delivered trip left off an invoice for a week, and closes the case once it is invoiced', async () => {
    const fresh = await trip();
    const old = await trip({ verifiedDaysAgo: 10 });
    expect(await scan()).toMatchObject({ found: 1, resolved: 0, open: 1 });
    expect(await about(fresh.id)).toEqual([]);
    const [f] = await about(old.id);
    expect(f).toMatchObject({ kind: 'UNBILLED_TRIP', status: 'IDENTIFIED', amount: 50000, tripNo: old.tripNo, customerName: 'Hirakud Aluminium' });
    expect(f.detail).toContain('10 days later');
    // Checking again does not raise it twice; a manager can look but not act.
    expect(await scan()).toMatchObject({ found: 0, open: 1 });
    expect((await h.call('POST', '/v1/leakage/scan', manager())).status).toBe(403);
    expect((await h.call('POST', `/v1/leakage/${f.id}/validate`, manager(), {})).status).toBe(403);
    expect((await h.call('GET', '/v1/leakage', driver())).status).toBe(403);
    const inbox = await ok(h.call('GET', '/v1/inbox', admin()));
    expect(inbox.groups.find((g: any) => g.key === 'leakage')).toMatchObject({ count: 1, amount: 50000 });

    // A draft invoice is not money billed yet; an issued one is.
    const inv = await invoice(old.id);
    expect(await scan()).toMatchObject({ found: 0, resolved: 0 });
    await inv.issue();
    expect(await scan()).toMatchObject({ resolved: 1, open: 0 });
    expect((await about(old.id))[0]).toMatchObject({ status: 'RECOVERED', recoveredAmount: 50000, autoResolved: true, recoveryNote: 'The trip has since been invoiced.' });
    expect((await list()).pipeline).toMatchObject({ identified: { count: 0, amount: 0 }, recovered: { count: 1, amount: 50000 } });
  });

  it('finds detention left off an invoice, and follows it from confirmed to recovered', async () => {
    await ok(h.call('POST', '/v1/rate-cards', admin(), { customerId: customer, name: 'Hirakud 2026', validFrom: '2026-01-01', detentionFreeHours: 24, detentionPerDay: 1500 }), 201);
    // Kept 61.5 h at loading: two days beyond the free day.
    const t = await trip({ hours: { TRUCK_ARRIVED: 0, LOADING: 30, LOADED: 61.5, IN_TRANSIT: 62, ARRIVED: 80, UNLOADING: 85, UNLOADED: 100 } });
    await (await invoice(t.id, false)).issue();
    expect(await scan()).toMatchObject({ found: 1 });
    const [f] = await about(t.id);
    expect(f).toMatchObject({ kind: 'DETENTION_NOT_BILLED', amount: 3000, status: 'IDENTIFIED' });

    const early = await h.call('POST', `/v1/leakage/${f.id}/recover`, admin(), { amount: 3000, note: 'Debit note DN-7' });
    expect(early.status).toBe(409);
    expect(early.body.message).toBe('Confirm the finding first');
    expect(await ok(h.call('POST', `/v1/leakage/${f.id}/validate`, admin(), { note: 'Checked with the gate register' }))).toMatchObject({ status: 'VALIDATED' });
    expect((await h.call('POST', `/v1/leakage/${f.id}/validate`, admin(), {})).status).toBe(409);
    expect((await h.call('POST', `/v1/leakage/${f.id}/recover`, admin(), { amount: 2500, note: '' })).status).toBe(400);
    expect(await ok(h.call('POST', `/v1/leakage/${f.id}/recover`, admin(), { amount: 2500, note: 'Debit note DN-7, customer agreed ₹2,500' }))).toMatchObject({ status: 'RECOVERED', recoveredAmount: 2500, autoResolved: false });
    expect((await h.call('POST', `/v1/leakage/${f.id}/dismiss`, admin(), { reason: 'Changed my mind' })).status).toBe(409);
    expect((await list()).pipeline.recovered).toEqual({ count: 2, amount: 52500 });
    // The database itself keeps closed cases closed.
    await expect(h.asSuperuser(() => h.pg.query(`update leakage_finding set amount = 1 where id = $1`, [f.id]))).rejects.toThrow(/already recovered/);
    await expect(h.asSuperuser(() => h.pg.query(`delete from leakage_finding where id = $1`, [f.id]))).rejects.toThrow(/cannot be deleted/);
  });

  it('flags a delivered trip with no freight amount; a dismissed case is not raised again', async () => {
    const t = await trip({ freightAmount: 0, verify: false });
    expect(await scan()).toMatchObject({ found: 1 });
    const [f] = await about(t.id);
    expect(f).toMatchObject({ kind: 'NO_FREIGHT', amount: 0 });
    expect((await h.call('POST', `/v1/leakage/${f.id}/dismiss`, admin(), { reason: 'no' })).status).toBe(400);
    expect(await ok(h.call('POST', `/v1/leakage/${f.id}/dismiss`, admin(), { reason: 'Own goods moved between our yards, not billable' }))).toMatchObject({ status: 'DISMISSED', autoResolved: false });
    expect(await scan()).toMatchObject({ found: 0 });
    expect((await ok(h.call('GET', '/v1/leakage?status=DISMISSED', manager()))).items).toHaveLength(1);
    expect((await h.call('GET', '/v1/leakage?status=LOST', manager())).status).toBe(400);
  });
});
