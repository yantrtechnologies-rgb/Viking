import { beforeAll, describe, expect, it } from 'vitest';
import { ageingBucket, allocateOldestFirst, financialYear } from '@viking/domain';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let hq: string;
let driverId: string;
let customerId: string;
let truckNo = 0;
const admin = () => user('p-admin', 'accounts@puri.test', tenant);
const manager = () => user('p-manager', 'ops@puri.test', tenant);
const driver = () => user('p-driver', 'driver@puri.test', tenant);
const vendor = () => user('p-vendor', 'owner@behera.test', tenant);

const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const fy = financialYear(today);
let k = 0;
const key = () => `pay-${++k}-${Date.now()}`;

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

async function move(id: string, status: string, who = admin()) {
  const t = (await h.call('GET', `/v1/trips/${id}`, admin())).body;
  return ok(h.call('POST', `/v1/trips/${id}/status`, who, { status, version: t.version }));
}

/** A delivered trip on an issued invoice. */
async function issuedInvoice(freightAmount: number) {
  const truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: `OD13P${String(++truckNo).padStart(4, '0')}`, vehicleType: 'Truck' }), 201)).id;
  const t = await ok(h.call('POST', '/v1/trips', admin(), { customerId, freightAmount, stops: [{ kind: 'PICKUP', name: 'Puri' }, { kind: 'DELIVERY', name: 'Kolkata' }] }), 201);
  await ok(h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: t.version }));
  for (const s of ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING', 'UNLOADED']) await move(t.id, s, driver());
  await move(t.id, 'POD_VERIFIED');
  const draft = await ok(h.call('POST', '/v1/invoices', admin(), { customerId, tripIds: [t.id] }), 201);
  const inv = await ok(h.call('POST', `/v1/invoices/${draft.id}/issue`, admin(), { version: draft.version }));
  return { id: inv.id as string, tripId: t.id as string, version: inv.version as number };
}

const invoice = (id: string) => ok(h.call('GET', `/v1/invoices/${id}`, admin()));
const tripStatus = async (id: string) => (await h.call('GET', `/v1/trips/${id}`, admin())).body.status;

let i1: Awaited<ReturnType<typeof issuedInvoice>>;
let i2: Awaited<ReturnType<typeof issuedInvoice>>;
let i3: Awaited<ReturnType<typeof issuedInvoice>>;

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Puri Freight Carriers', slug: 'puri', admin: { email: 'accounts@puri.test', fullName: 'Accounts' } }), 201)).tenant.id;
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const branch = (await h.call('GET', '/v1/branches', admin())).body.items[0];
  await ok(h.call('PATCH', `/v1/branches/${hq}`, admin(), { gstin: '21AABCP1234Q1Z3', version: branch.version }));
  await ok(h.call('PUT', '/v1/billing-settings', admin(), { legalName: 'Puri Freight Carriers LLP', gstRegime: 'RCM', gstRate: 5, invoicePrefix: 'PF' }));
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@puri.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@puri.test', fullName: 'Ops', roleIds: [role('MANAGER')] }), 201);
  const ownerId = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Behera Trucks', phone: '9437222222' }), 201)).id;
  await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/users`, admin(), { email: 'owner@behera.test', fullName: 'Behera' }), 201);
  for (const who of [driver(), manager(), vendor()]) await ok(h.call('GET', '/v1/me', who));
  customerId = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Bengal Cement Ltd', gstin: '19AABCB1234C1Z1', paymentTermsDays: 30, creditLimit: 70000 }), 201)).id;
  i1 = await issuedInvoice(50000);
  i2 = await issuedInvoice(30000);
  i3 = await issuedInvoice(20000);
});

describe('money rules', () => {
  it('splits money across invoices oldest first, to the paisa', () => {
    expect(allocateOldestFirst(600.5, [{ id: 'a', balance: 500 }, { id: 'b', balance: 300 }, { id: 'c', balance: 10 }])).toEqual([
      { invoiceId: 'a', amount: 500 },
      { invoiceId: 'b', amount: 100.5 },
    ]);
  });
  it('ages by days past the due date', () => {
    expect(ageingBucket('2026-12-01', '2026-12-01')).toBe('current');
    expect(ageingBucket('2026-12-01', '2026-12-31')).toBe('d1_30');
    expect(ageingBucket('2026-12-01', '2027-01-15')).toBe('d31_60');
    expect(ageingBucket('2026-09-01', '2026-12-31')).toBe('over90');
  });
});

describe('customer payments', () => {
  let first: { id: string; version: number };

  it('a payment with TDS settles the oldest invoices first; a settled trip becomes paid', async () => {
    const body = { idempotencyKey: key(), customerId, receivedOn: today, mode: 'NEFT', reference: 'UTR123', amount: 58800, tdsAmount: 1200 };
    const p = await ok(h.call('POST', '/v1/payments', admin(), body), 201);
    expect(p).toMatchObject({ receiptNo: `RCP/${fy}/0001`, allocated: 60000, unallocated: 0 });
    const split = Object.fromEntries(p.allocations.map((a: { invoiceId: string; amount: number }) => [a.invoiceId, a.amount]));
    expect(split).toEqual({ [i1.id]: 50000, [i2.id]: 10000 });
    expect(await invoice(i1.id)).toMatchObject({ balance: 0, paymentState: 'PAID', received: 50000 });
    expect(await invoice(i2.id)).toMatchObject({ balance: 20000, paymentState: 'PART_PAID' });
    expect(await tripStatus(i1.tripId)).toBe('PAID');
    expect(await tripStatus(i2.tripId)).toBe('INVOICED');
    // A retry from a slow connection records nothing new.
    const again = await ok(h.call('POST', '/v1/payments', admin(), body), 200);
    expect(again.id).toBe(p.id);
    first = p;
  });

  it('refuses splits beyond what an invoice owes or the payment holds, cheques without numbers and future dates', async () => {
    const base = { customerId, receivedOn: today, mode: 'NEFT', amount: 25000 };
    expect((await h.call('POST', '/v1/payments', admin(), { ...base, idempotencyKey: key(), allocations: [{ invoiceId: i2.id, amount: 25000 }] })).status).toBe(400);
    expect((await h.call('POST', '/v1/payments', admin(), { ...base, idempotencyKey: key(), amount: 1000, allocations: [{ invoiceId: i3.id, amount: 2000 }] })).status).toBe(400);
    expect((await h.call('POST', '/v1/payments', admin(), { ...base, idempotencyKey: key(), mode: 'CHEQUE' })).status).toBe(400);
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    expect((await h.call('POST', '/v1/payments', admin(), { ...base, idempotencyKey: key(), receivedOn: tomorrow })).status).toBe(400);
    expect((await h.call('POST', '/v1/payments', manager(), { ...base, idempotencyKey: key() })).status).toBe(403);
  });

  it('an advance sits on account until it is applied', async () => {
    const adv = await ok(h.call('POST', '/v1/payments', admin(), { idempotencyKey: key(), customerId, receivedOn: today, mode: 'UPI', amount: 15000, allocations: [] }), 201);
    expect(adv).toMatchObject({ receiptNo: `RCP/${fy}/0002`, unallocated: 15000 });
    expect((await ok(h.call('GET', '/v1/receivables', admin()))).items[0]).toMatchObject({ onAccount: 15000 });
    const applied = await ok(h.call('POST', `/v1/payments/${adv.id}/allocate`, admin(), { allocations: [{ invoiceId: i3.id, amount: 15000 }], version: adv.version }));
    expect(applied.unallocated).toBe(0);
    expect(await invoice(i3.id)).toMatchObject({ balance: 5000 });
  });

  it('a credit note reduces what is due and carries its own number', async () => {
    const cn = await ok(h.call('POST', `/v1/invoices/${i2.id}/credit-notes`, admin(), { taxableValue: 5000, reason: 'Shortage of 2 bags agreed with customer' }), 201);
    // Odisha branch, West Bengal customer: IGST. Reverse charge: the GST is the customer's to pay, so only the freight is credited.
    expect(cn).toMatchObject({ creditNoteNo: `PFC/${fy}/0001`, taxableValue: 5000, igst: 250, cgst: 0, taxOnReverseCharge: 250, total: 5000 });
    expect(await invoice(i2.id)).toMatchObject({ balance: 15000, credited: 5000 });
    // The printable note carries the invoice it corrects, with the details frozen at issue.
    const doc = await ok(h.call('GET', `/v1/credit-notes/${cn.id}`, manager()));
    expect(doc).toMatchObject({ creditNoteNo: `PFC/${fy}/0001`, amountInWords: 'Rupees Five Thousand Only', invoice: { id: i2.id, invoiceNo: `PF/${fy}/0002`, reverseCharge: true, interState: true } });
    expect(doc.invoice.supplier.legalName).toBeTruthy();
    expect((await h.call('GET', `/v1/credit-notes/${cn.id}`, vendor())).status).toBe(403);
    expect((await h.call('GET', `/v1/credit-notes/${cn.id}`, driver())).status).toBe(403);
    expect((await h.call('POST', `/v1/invoices/${i2.id}/credit-notes`, admin(), { taxableValue: 20000, reason: 'More than is still due' })).status).toBe(400);
    expect((await h.call('POST', `/v1/invoices/${i2.id}/credit-notes`, manager(), { taxableValue: 10, reason: 'Manager cannot' })).status).toBe(403);
    // An invoice with money or credit against it is not cancelled.
    expect((await h.call('POST', `/v1/invoices/${i1.id}/cancel`, admin(), { reason: 'Trying to cancel', version: i1.version })).status).toBe(409);
  });

  it('a bounced cheque is reversed: the invoices open again and the trip goes back to invoiced', async () => {
    const before = await ok(h.call('GET', `/v1/payments/${first.id}`, admin()));
    const rev = await ok(h.call('POST', `/v1/payments/${first.id}/reverse`, admin(), { reason: 'Returned by bank: insufficient funds', version: before.version }));
    expect(rev).toMatchObject({ status: 'REVERSED', unallocated: 0 });
    expect(await invoice(i1.id)).toMatchObject({ balance: 50000, paymentState: 'UNPAID' });
    expect(await tripStatus(i1.tripId)).toBe('INVOICED');
    expect((await h.call('POST', `/v1/payments/${first.id}/reverse`, admin(), { reason: 'Again please', version: rev.version })).status).toBe(409);
  });

  it('money records cannot be edited or deleted, even by the database superuser', async () => {
    await expect(h.asSuperuser(() => h.pg.query(`update payment set amount = 1 where id = '${first.id}'`))).rejects.toThrow();
    await expect(h.asSuperuser(() => h.pg.query(`delete from payment_allocation where payment_id = '${first.id}'`))).rejects.toThrow(/cannot be deleted/);
    await expect(h.asSuperuser(() => h.pg.query(`update credit_note set total = 1`))).rejects.toThrow(/cannot be changed/);
  });

  it('receivables show outstanding, ageing and the credit limit', async () => {
    const r = await ok(h.call('GET', '/v1/receivables', admin()));
    // 50,000 (payment reversed) + 25,000 (30,000 less 5,000 credit; its 10,000 was reversed too) + 5,000
    expect(r.items[0]).toMatchObject({ name: 'Bengal Cement Ltd', openInvoices: 3, outstanding: 80000, overdue: 0, onAccount: 0, creditLimit: 70000, overLimit: true });
    expect(r.items[0].ageing.current).toBe(80000);
    const billable = await ok(h.call('GET', `/v1/invoices/billable?customerId=${customerId}`, admin()));
    expect(billable.credit).toEqual({ limit: 70000, outstanding: 80000 });
  });

  it('the statement runs every entry to the closing balance', async () => {
    const s = await ok(h.call('GET', `/v1/customers/${customerId}/statement`, admin()));
    expect(s.lines.map((l: { kind: string }) => l.kind).sort()).toEqual(['CREDIT_NOTE', 'INVOICE', 'INVOICE', 'INVOICE', 'PAYMENT', 'PAYMENT', 'REVERSAL', 'TDS'].sort());
    expect(s.closing).toBe(80000);
    expect(s.openInvoices).toHaveLength(3);
  });

  it('fleet owners see no money', async () => {
    expect((await h.call('GET', '/v1/receivables', vendor())).status).toBe(403);
    expect((await h.call('GET', '/v1/payments', vendor())).status).toBe(403);
    expect((await h.call('GET', `/v1/customers/${customerId}/statement`, driver())).status).toBe(403);
  });
});
