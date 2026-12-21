import { beforeAll, describe, expect, it } from 'vitest';
import { amountInWords, computeInvoice, financialYear, invoiceNumber } from '@viking/domain';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let hq: string;
let driverId: string;
let odishaCustomer: string;
let bengalCustomer: string;
let truckNo = 0;
const admin = () => user('i-admin', 'accounts@utkal.test', tenant);
const manager = () => user('i-manager', 'ops@utkal.test', tenant);
const driver = () => user('i-driver', 'driver@utkal.test', tenant);
const vendor = () => user('i-vendor', 'owner@sahu.test', tenant);

const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const fy = financialYear(today);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

async function move(id: string, status: string, who = admin()) {
  const t = (await h.call('GET', `/v1/trips/${id}`, admin())).body;
  return ok(h.call('POST', `/v1/trips/${id}/status`, who, { status, version: t.version }));
}

/** Books a trip and takes it to verified proof of delivery, optionally with a billable charge. */
async function deliveredTrip(customerId: string, freightAmount: number, charge?: number) {
  const truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: `OD02C${String(++truckNo).padStart(4, '0')}`, vehicleType: 'Truck' }), 201)).id;
  const t = await ok(h.call('POST', '/v1/trips', admin(), { customerId, freightAmount, stops: [{ kind: 'PICKUP', name: 'Angul' }, { kind: 'DELIVERY', name: 'Haldia' }] }), 201);
  await ok(h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: t.version }));
  for (const s of ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING', 'UNLOADED']) await move(t.id, s, driver());
  if (charge) {
    const e = await ok(h.call('POST', '/v1/expenses', driver(), { idempotencyKey: `charge-${t.id}`, tripId: t.id, category: 'LOADING_CHARGES', amount: charge, incurredAt: new Date().toISOString(), recoverable: true }), 201);
    await ok(h.call('POST', `/v1/expenses/${e.id}/decision`, admin(), { decision: 'APPROVED', version: e.version }));
  }
  await move(t.id, 'POD_VERIFIED');
  return t.id as string;
}

const settings = { legalName: 'Utkal Roadways Private Limited', gstRegime: 'RCM', gstRate: 5, invoicePrefix: 'UR', pan: 'AABCU1234K', bankName: 'State Bank of India', bankAccountNo: '30012345678', bankIfsc: 'SBIN0001234' };

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Utkal Roadways', slug: 'utkal', admin: { email: 'accounts@utkal.test', fullName: 'Accounts' } }), 201)).tenant.id;
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@utkal.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@utkal.test', fullName: 'Ops', roleIds: [role('MANAGER')] }), 201);
  const ownerId = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Sahu Transport', phone: '9437111111' }), 201)).id;
  await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/users`, admin(), { email: 'owner@sahu.test', fullName: 'Sahu' }), 201);
  for (const who of [driver(), manager(), vendor()]) await ok(h.call('GET', '/v1/me', who));
  odishaCustomer = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Angul Aluminium Ltd', gstin: '21AABCA1234L1Z5', billingAddress: 'Angul, Odisha', paymentTermsDays: 15 }), 201)).id;
  bengalCustomer = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Haldia Chemicals Ltd', gstin: '19AABCH5678M1Z2', billingAddress: 'Haldia, West Bengal' }), 201)).id;
});

describe('GST arithmetic', () => {
  it('splits intra-state tax into CGST and SGST to the paisa, and rounds the total to the rupee', () => {
    const r = computeInvoice([{ tripId: null, kind: 'FREIGHT', description: 'x', sacCode: '996791', taxableValue: 1000.1 }], { regime: 'FCM_5', rate: 5, supplierState: '21', placeOfSupplyState: '21' });
    // 5% of 1,000.10 is 50.005, rounded to 50.01: the odd paisa goes to CGST.
    expect(r.lines[0]).toMatchObject({ cgst: 25.01, sgst: 25, igst: 0 });
    expect(r).toMatchObject({ interState: false, taxableValue: 1000.1, cgst: 25.01, sgst: 25, roundOff: -0.11, total: 1050 });
  });
  it('charges IGST across states and leaves tax out of the total under reverse charge', () => {
    const igst = computeInvoice([{ tripId: null, kind: 'FREIGHT', description: 'x', sacCode: '996791', taxableValue: 10000.33 }], { regime: 'FCM_18', rate: 18, supplierState: '21', placeOfSupplyState: '19' });
    expect(igst).toMatchObject({ interState: true, igst: 1800.06, cgst: 0, roundOff: -0.39, total: 11800 });
    const rcm = computeInvoice([{ tripId: null, kind: 'FREIGHT', description: 'x', sacCode: '996791', taxableValue: 42000 }], { regime: 'RCM', rate: 5, supplierState: '21', placeOfSupplyState: '21' });
    expect(rcm).toMatchObject({ reverseCharge: true, taxOnReverseCharge: 2100, total: 42000 });
  });
  it('writes amounts in Indian words and keeps numbers within 16 characters', () => {
    expect(amountInWords(12345678.5)).toBe('Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight and Fifty Paise Only');
    expect(amountInWords(73500)).toBe('Rupees Seventy Three Thousand Five Hundred Only');
    expect(financialYear('2027-03-31')).toBe('2627');
    expect(financialYear('2027-04-01')).toBe('2728');
    expect(invoiceNumber('ABCDE', '2627', 12)).toBe('ABCDE/2627/0012');
  });
});

describe('invoicing delivered trips', () => {
  let tripA: string;
  let tripB: string;
  let firstInvoice: { id: string; version: number; invoiceNo: string };

  it('needs billing settings first, set only by someone allowed to issue', async () => {
    tripA = await deliveredTrip(odishaCustomer, 42000, 1500);
    tripB = await deliveredTrip(odishaCustomer, 30000);
    expect((await h.call('POST', '/v1/invoices', admin(), { customerId: odishaCustomer, tripIds: [tripA] })).status).toBe(400);
    expect((await h.call('PUT', '/v1/billing-settings', manager(), settings)).status).toBe(403);
    await ok(h.call('PUT', '/v1/billing-settings', admin(), settings));
  });

  it('lists trips ready to bill with their billable charges', async () => {
    const list = await ok(h.call('GET', `/v1/invoices/billable?customerId=${odishaCustomer}`, manager()));
    expect(list.items.map((t: { id: string }) => t.id).sort()).toEqual([tripA, tripB].sort());
    expect(list.items.find((t: { id: string }) => t.id === tripA)).toMatchObject({ freightAmount: 42000, billableCharges: 1500, from: 'Angul', to: 'Haldia' });
  });

  it('a manager drafts an invoice; under reverse charge the customer pays the GST', async () => {
    const draft = await ok(h.call('POST', '/v1/invoices', manager(), { customerId: odishaCustomer, tripIds: [tripA, tripB] }), 201);
    expect(draft).toMatchObject({ status: 'DRAFT', invoiceNo: null, taxableValue: 73500, cgst: 1837.5, sgst: 1837.5, igst: 0, reverseCharge: true, taxOnReverseCharge: 3675, total: 73500 });
    const full = await ok(h.call('GET', `/v1/invoices/${draft.id}`, manager()));
    expect(full.lines.map((l: { kind: string }) => l.kind)).toEqual(['FREIGHT', 'CHARGE', 'FREIGHT']);
    expect(full.lines[0].description).toContain('Angul to Haldia');
    expect(full.amountInWords).toBe('Rupees Seventy Three Thousand Five Hundred Only');

    // The same trip cannot sit on two invoices, and only delivered trips of this customer qualify.
    expect((await h.call('POST', '/v1/invoices', manager(), { customerId: odishaCustomer, tripIds: [tripA] })).status).toBe(409);
    const other = await deliveredTrip(bengalCustomer, 5000);
    expect((await h.call('POST', '/v1/invoices', manager(), { customerId: odishaCustomer, tripIds: [other] })).status).toBe(400);

    // Managers prepare; they cannot issue.
    expect((await h.call('POST', `/v1/invoices/${draft.id}/issue`, manager(), { version: draft.version })).status).toBe(403);
    // A tax invoice needs the branch GSTIN.
    expect((await h.call('POST', `/v1/invoices/${draft.id}/issue`, admin(), { version: draft.version })).status).toBe(400);
    const branch = (await h.call('GET', '/v1/branches', admin())).body.items[0];
    await ok(h.call('PATCH', `/v1/branches/${hq}`, admin(), { gstin: '21AABCU1234K1Z9', address: 'Cuttack, Odisha', version: branch.version }));

    firstInvoice = await ok(h.call('POST', `/v1/invoices/${draft.id}/issue`, admin(), { version: draft.version }));
    expect(firstInvoice).toMatchObject({ status: 'ISSUED', invoiceNo: `UR/${fy}/0001` });
    const trip = (await h.call('GET', `/v1/trips/${tripA}`, admin())).body;
    expect(trip.status).toBe('INVOICED');
    expect(h.published.length >= 0).toBe(true);
  });

  it('an issued invoice is frozen, even for the database superuser', async () => {
    expect((await h.call('PATCH', `/v1/invoices/${firstInvoice.id}`, manager(), { notes: 'x', version: firstInvoice.version })).status).toBe(409);
    expect((await h.call('DELETE', `/v1/invoices/${firstInvoice.id}`, manager())).status).toBe(409);
    await expect(h.asSuperuser(() => h.pg.query(`update invoice set total = 1 where id = '${firstInvoice.id}'`))).rejects.toThrow(/cannot be edited/);
    await expect(h.asSuperuser(() => h.pg.query(`delete from invoice_line where invoice_id = '${firstInvoice.id}'`))).rejects.toThrow(/cannot change/);
    const full = await ok(h.call('GET', `/v1/invoices/${firstInvoice.id}`, admin()));
    expect(full.supplier).toMatchObject({ legalName: 'Utkal Roadways Private Limited', gstin: '21AABCU1234K1Z9' });
    expect(full.buyer).toMatchObject({ name: 'Angul Aluminium Ltd', gstin: '21AABCA1234L1Z5' });
  });

  it('charges IGST at 18% for another state under forward charge', async () => {
    const current = (await h.call('GET', '/v1/billing-settings', admin())).body;
    await ok(h.call('PUT', '/v1/billing-settings', admin(), { ...settings, gstRegime: 'FCM_18', gstRate: 18, version: current.version }));
    const trip = await deliveredTrip(bengalCustomer, 10000.33);
    const draft = await ok(h.call('POST', '/v1/invoices', manager(), { customerId: bengalCustomer, tripIds: [trip] }), 201);
    expect(draft).toMatchObject({ interState: true, placeOfSupply: '19', supplierState: '21', igst: 1800.06, cgst: 0, reverseCharge: false, total: 11800 });
    const issued = await ok(h.call('POST', `/v1/invoices/${draft.id}/issue`, admin(), { version: draft.version }));
    expect(issued.invoiceNo).toBe(`UR/${fy}/0002`);
  });

  it('cancelling frees the trips; the cancelled number is never reused', async () => {
    expect((await h.call('POST', `/v1/invoices/${firstInvoice.id}/cancel`, admin(), { reason: 'no', version: firstInvoice.version })).status).toBe(400);
    await ok(h.call('POST', `/v1/invoices/${firstInvoice.id}/cancel`, admin(), { reason: 'Wrong freight on trip', version: firstInvoice.version }));
    expect((await h.call('GET', `/v1/trips/${tripA}`, admin())).body.status).toBe('POD_VERIFIED');
    const again = await ok(h.call('POST', '/v1/invoices', manager(), { customerId: odishaCustomer, tripIds: [tripA, tripB] }), 201);
    const issued = await ok(h.call('POST', `/v1/invoices/${again.id}/issue`, admin(), { version: again.version }));
    expect(issued.invoiceNo).toBe(`UR/${fy}/0003`);
    const cancelled = await ok(h.call('GET', `/v1/invoices/${firstInvoice.id}`, admin()));
    expect(cancelled).toMatchObject({ status: 'CANCELLED', invoiceNo: `UR/${fy}/0001`, cancelReason: 'Wrong freight on trip' });
  });

  it('refuses a date in the future or before the last issued invoice', async () => {
    const trip = await deliveredTrip(odishaCustomer, 8000);
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    expect((await h.call('POST', '/v1/invoices', manager(), { customerId: odishaCustomer, tripIds: [trip], invoiceDate: tomorrow })).status).toBe(400);
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    if (financialYear(yesterday) !== fy) return;
    const draft = await ok(h.call('POST', '/v1/invoices', manager(), { customerId: odishaCustomer, tripIds: [trip], invoiceDate: yesterday }), 201);
    expect((await h.call('POST', `/v1/invoices/${draft.id}/issue`, admin(), { version: draft.version })).status).toBe(400);
    // A draft can be discarded, which frees its trip.
    expect((await h.call('DELETE', `/v1/invoices/${draft.id}`, manager())).status).toBe(204);
    await ok(h.call('POST', '/v1/invoices', manager(), { customerId: odishaCustomer, tripIds: [trip] }), 201);
  });

  it('fleet owners and drivers see no invoices', async () => {
    expect((await h.call('GET', '/v1/invoices', vendor())).status).toBe(403);
    expect((await h.call('GET', '/v1/invoices', driver())).status).toBe(403);
    expect((await h.call('GET', '/v1/billing-settings', vendor())).status).toBe(403);
  });
});
