import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let other: string;
let hq: string;
let driverId: string;
let customer: string;
let rival: string;
let truckNo = 0;
const admin = () => user('cp-admin', 'owner@dhenkanal.test', tenant);
const driver = () => user('cp-driver', 'driver@dhenkanal.test', tenant);
const accountant = () => user('cp-acc', 'accounts@dhenkanal.test', tenant);
const outsider = () => user('cp-other', 'owner@elsewhere.test', other);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
async function move(id: string, status: string) {
  const t = (await h.call('GET', `/v1/trips/${id}`, admin())).body;
  return ok(h.call('POST', `/v1/trips/${id}/status`, status === 'POD_VERIFIED' ? admin() : driver(), { status, version: t.version }));
}
/** Books a trip for a customer and takes it as far as asked. */
async function trip(customerId: string, upTo: string | null, freight = 50000) {
  const t = await ok(h.call('POST', '/v1/trips', admin(), { customerId, freightAmount: freight, goodsSummary: 'Steel coils', stops: [{ kind: 'PICKUP', name: 'Dhenkanal' }, { kind: 'DELIVERY', name: 'Vizag port' }] }), 201);
  if (!upTo) return t.id as string;
  const truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: `OD06C${String(++truckNo).padStart(4, '0')}`, vehicleType: 'Truck' }), 201)).id;
  await ok(h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: t.version }));
  const stages = ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING', 'UNLOADED', 'POD_VERIFIED'];
  for (const s of stages.slice(0, stages.indexOf(upTo) + 1)) await move(t.id, s);
  return t.id as string;
}
const open = (token: string) => h.call('GET', `/public/portal/${token}`, null);

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Dhenkanal Roadways', slug: 'dhenkanal-cp', admin: { email: 'owner@dhenkanal.test', fullName: 'Owner' } }), 201)).tenant.id;
  other = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Elsewhere Freight', slug: 'elsewhere-cp', admin: { email: 'owner@elsewhere.test', fullName: 'Other' } }), 201)).tenant.id;
  const branch = (await h.call('GET', '/v1/branches', admin())).body.items[0];
  hq = branch.id;
  await ok(h.call('PATCH', `/v1/branches/${hq}`, admin(), { gstin: '21AABCD1234K1Z9', address: 'Dhenkanal, Odisha', version: branch.version }));
  await ok(h.call('PUT', '/v1/billing-settings', admin(), { legalName: 'Dhenkanal Roadways Pvt Ltd', gstRegime: 'RCM', gstRate: 5, invoicePrefix: 'DR' }));
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@dhenkanal.test', fullName: 'Secret Driver', phone: '9437000009', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'accounts@dhenkanal.test', fullName: 'Accounts', roleIds: [role('ACCOUNTANT')] }), 201);
  for (const who of [driver(), accountant(), outsider()]) await ok(h.call('GET', '/v1/me', who));
  customer = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Bhushan Steel', gstin: '21AABCB1234L1Z5', billingAddress: 'Dhenkanal, Odisha' }), 201)).id;
  rival = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Rival Metals', gstin: '21AABCR1234L1Z5', billingAddress: 'Angul, Odisha' }), 201)).id;
});

describe('customer page links', () => {
  let token: string;
  let linkId: string;

  it('are created by people who manage customers, and the token is shown once', async () => {
    expect((await h.call('POST', `/v1/customers/${customer}/portal-links`, driver(), {})).status).toBe(403);
    expect((await h.call('POST', `/v1/customers/${customer}/portal-links`, outsider(), {})).status).toBe(404);
    expect((await h.call('POST', `/v1/customers/${customer}/portal-links`, admin(), { expiresInDays: 365 })).status).toBe(400);
    const made = await ok(h.call('POST', `/v1/customers/${customer}/portal-links`, admin(), {}), 201);
    token = made.token;
    linkId = made.id;
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const days = (new Date(made.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    const list = await ok(h.call('GET', `/v1/customers/${customer}/portal-links`, accountant()));
    expect(list.items).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(token);
    // Only the hash is stored.
    const stored = await h.asSuperuser(() => h.pg.query<{ token_hash: string }>('select token_hash from customer_portal_link'));
    expect(stored.rows[0]!.token_hash).not.toContain(token);
  });

  it("show this customer's consignments and dues, and nobody else's", async () => {
    // One driver, so the delivered trip is finished before the next one starts.
    const done = await trip(customer, 'POD_VERIFIED', 80000);
    await trip(customer, 'IN_TRANSIT');
    await trip(customer, null);
    await trip(rival, null, 77777);
    const draft = await ok(h.call('POST', '/v1/invoices', admin(), { customerId: customer, tripIds: [done], includeCharges: false }), 201);
    const issued = await ok(h.call('POST', `/v1/invoices/${draft.id}/issue`, admin(), { version: draft.version }));

    const res = await open(token);
    expect(res.status).toBe(200);
    const page = res.body;
    expect(page).toMatchObject({ transporter: 'Dhenkanal Roadways', customer: 'Bhushan Steel' });
    expect(page.active.map((t: any) => t.stage).sort()).toEqual(['ON_THE_WAY', 'PLANNED']);
    expect(page.active.find((t: any) => t.stage === 'ON_THE_WAY')).toMatchObject({ from: 'Dhenkanal', to: 'Vizag port', goods: 'Steel coils', truck: 'OD06C0002' });
    expect(page.delivered).toHaveLength(1);
    expect(page.delivered[0]).toMatchObject({ from: 'Dhenkanal', to: 'Vizag port', truck: 'OD06C0001' });
    expect(page.invoices).toHaveLength(1);
    expect(page.invoices[0]).toMatchObject({ invoiceNo: issued.invoiceNo, total: issued.total, balance: issued.total, overdue: false });
    expect(page.outstanding).toBe(issued.total);
    expect(page.overdue).toBe(0);
    // Nothing internal, and nothing of the other customer.
    const text = JSON.stringify(page);
    for (const secret of ['Rival', '77777', 'Secret Driver', '9437000009', '50000', customer, tenant, done, 'freight']) expect(text).not.toContain(secret);
    expect(res.status).toBe(200);
  });

  it('drop an invoice once it is paid, and count how often the page was opened', async () => {
    const before = (await open(token)).body;
    await ok(h.call('POST', '/v1/payments', admin(), { idempotencyKey: 'cp-payment-0001', customerId: customer, receivedOn: new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10), mode: 'NEFT', reference: 'UTR-1', amount: before.outstanding }), 201);
    const after = (await open(token)).body;
    expect(after.invoices).toEqual([]);
    expect(after.outstanding).toBe(0);
    const list = await ok(h.call('GET', `/v1/customers/${customer}/portal-links`, admin()));
    expect(list.items[0].viewCount).toBe(3);
  });

  it('stop working when withdrawn, expired, malformed, or the company is suspended', async () => {
    expect((await open('short')).status).toBe(404);
    expect((await open('A'.repeat(32))).status).toBe(404);
    expect((await h.call('POST', `/v1/portal-links/${linkId}/revoke`, outsider(), {})).status).toBe(404);
    expect((await h.call('POST', `/v1/portal-links/${linkId}/revoke`, driver(), {})).status).toBe(403);
    await ok(h.call('POST', `/v1/portal-links/${linkId}/revoke`, admin(), {}));
    expect((await open(token)).status).toBe(404);
    expect((await h.call('POST', `/v1/portal-links/${linkId}/revoke`, admin(), {})).status).toBe(409);

    const second = await ok(h.call('POST', `/v1/customers/${customer}/portal-links`, admin(), { expiresInDays: 7 }), 201);
    expect((await open(second.token)).status).toBe(200);
    await ok(h.call('PATCH', `/v1/platform/tenants/${tenant}/status`, platformAdmin, { status: 'SUSPENDED' }));
    expect((await open(second.token)).status).toBe(404);
    await ok(h.call('PATCH', `/v1/platform/tenants/${tenant}/status`, platformAdmin, { status: 'ACTIVE' }));
    await h.asSuperuser(() => h.pg.query(`update customer_portal_link set created_at = now() - interval '9 days', expires_at = now() - interval '1 day' where id = $1`, [second.id]));
    expect((await open(second.token)).status).toBe(404);
  });
});
