import { beforeAll, describe, expect, it } from 'vitest';
import { invoiceVoucher, receiptVoucher, settlementVoucher, tallySettingsSchema, voucherImbalance, voucherXml, xmlEscape } from '@viking/domain';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let hq: string;
let driverId: string;
let customerId: string;
let ownerId: string;
let truck: string;
const admin = () => user('t-admin', 'accounts@lingaraj.test', tenant);
const manager = () => user('t-manager', 'ops@lingaraj.test', tenant);
const driver = () => user('t-driver', 'driver@lingaraj.test', tenant);
const vendor = () => user('t-vendor', 'owner@pradhan.test', tenant);

const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const monthStart = `${today.slice(0, 8)}01`;
let k = 0;
const key = () => `tally-${++k}-${Date.now()}`;
const settings = tallySettingsSchema.parse({ companyName: 'Lingaraj Logistics Pvt Ltd' });

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

async function move(id: string, status: string, who = admin()) {
  const t = (await h.call('GET', `/v1/trips/${id}`, admin())).body;
  return ok(h.call('POST', `/v1/trips/${id}/status`, who, { status, version: t.version }));
}

async function deliveredTrip(freightAmount: number) {
  const t = await ok(h.call('POST', '/v1/trips', admin(), { customerId, freightAmount, stops: [{ kind: 'PICKUP', name: 'Bhubaneswar' }, { kind: 'DELIVERY', name: 'Visakhapatnam' }] }), 201);
  await ok(h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: t.version }));
  for (const s of ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'UNLOADING', 'UNLOADED']) await move(t.id, s, driver());
  await move(t.id, 'POD_VERIFIED');
  return t.id as string;
}

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Lingaraj Logistics', slug: 'lingaraj', admin: { email: 'accounts@lingaraj.test', fullName: 'Accounts' } }), 201)).tenant.id;
  const branch = (await h.call('GET', '/v1/branches', admin())).body.items[0];
  hq = branch.id;
  await ok(h.call('PATCH', `/v1/branches/${hq}`, admin(), { gstin: '21AABCL1234Q1Z3', version: branch.version }));
  await ok(h.call('PUT', '/v1/billing-settings', admin(), { legalName: 'Lingaraj Logistics Pvt Ltd', gstRegime: 'FCM_5', gstRate: 5, invoicePrefix: 'LL' }));
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@lingaraj.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@lingaraj.test', fullName: 'Ops', roleIds: [role('MANAGER')] }), 201);
  ownerId = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Pradhan & Sons', ownerType: 'FIRM', pan: 'ABCFP1234E', phone: '9437888888' }), 201)).id;
  truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD33T1234', vehicleType: 'Truck', ownership: 'LEASED', ownerId }), 201)).id;
  await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/users`, admin(), { email: 'owner@pradhan.test', fullName: 'Pradhan' }), 201);
  for (const who of [driver(), manager(), vendor()]) await ok(h.call('GET', '/v1/me', who));
  customerId = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Coromandel <Fertilisers> & Co', gstin: '37AABCC1234C1Z1', billingAddress: 'Visakhapatnam' }), 201)).id;
});

describe('Tally vouchers', () => {
  it('escapes text for XML', () => {
    expect(xmlEscape(`A & B <"x">`)).toBe('A &amp; B &lt;&quot;x&quot;&gt;');
  });

  it('a sales invoice balances, with debits written as negative amounts', () => {
    const v = invoiceVoucher(settings, { id: 'i1', invoiceNo: 'LL/2627/0001', invoiceDate: '2026-12-10', customer: 'Acme', taxableValue: 10000.4, cgst: 0, sgst: 0, igst: 500.02, roundOff: -0.42, total: 10500, reverseCharge: false, tripNos: ['T-1'] });
    expect(voucherImbalance(v)).toBe(0);
    const xml = voucherXml(v);
    expect(xml).toContain('<LEDGERNAME>Acme</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-10500.00</AMOUNT>');
    expect(xml).toContain('<LEDGERNAME>Output IGST</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>500.02</AMOUNT>');
    expect(xml).toContain('<DATE>20261210</DATE>');
    expect(xml).not.toContain('Output CGST');
  });

  it('a reverse-charge invoice carries no output GST', () => {
    const v = invoiceVoucher(settings, { id: 'i2', invoiceNo: 'LL/2627/0002', invoiceDate: '2026-12-10', customer: 'Acme', taxableValue: 10000, cgst: 250, sgst: 250, igst: 0, roundOff: 0, total: 10000, reverseCharge: true, tripNos: ['T-2'] });
    expect(voucherImbalance(v)).toBe(0);
    expect(voucherXml(v)).not.toContain('Output CGST');
  });

  it('a receipt with TDS settles invoices and keeps the rest on account', () => {
    const v = receiptVoucher(settings, { id: 'p1', receiptNo: 'RCP/2627/0001', receivedOn: '2026-12-12', customer: 'Acme', mode: 'NEFT', reference: 'UTR1', amount: 9800, tdsAmount: 200, allocations: [{ invoiceNo: 'LL/2627/0001', amount: 7000 }] });
    expect(voucherImbalance(v)).toBe(0);
    const xml = voucherXml(v);
    expect(xml).toContain('<BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>7000.00</AMOUNT>');
    expect(xml).toContain('<BILLTYPE>On Account</BILLTYPE><AMOUNT>3000.00</AMOUNT>');
  });

  it('a settlement journal credits the owner with earnings less recoveries and TDS', () => {
    const v = settlementVoucher(settings, { id: 's1', settlementNo: 'LS/2627/0001', date: '2026-12-15', owner: 'Owner', periodFrom: '2026-12-01', periodTo: '2026-12-15', gross: 48000, fuel: 18500, expenses: 1450, tds: 480, tdsRate: 1 });
    expect(voucherImbalance(v)).toBe(0);
    expect(voucherXml(v)).toContain('<LEDGERNAME>Owner</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>27570.00</AMOUNT>');
  });
});

describe('Tally export', () => {
  let invoiceId: string;
  let paymentId: string;

  it('needs the ledger names confirmed first; only accounts staff can export', async () => {
    const draft = await ok(h.call('GET', '/v1/tally/settings', admin()));
    expect(draft.saved).toBe(false);
    expect(draft.settings.companyName).toBe('Lingaraj Logistics Pvt Ltd');
    expect((await h.call('POST', '/v1/tally/exports', admin(), { from: monthStart, to: today })).status).toBe(400);
    expect((await h.call('GET', '/v1/tally/settings', manager())).status).toBe(403);
    expect((await h.call('GET', '/v1/tally/exports', vendor())).status).toBe(403);
    const saved = await ok(h.call('PUT', '/v1/tally/settings', admin(), { ...draft.settings, bankLedger: 'SBI Current A/c', version: 0 }));
    expect(saved.version).toBe(1);
    expect((await h.call('PUT', '/v1/tally/settings', admin(), { ...draft.settings, version: 0 })).status).toBe(409);
  });

  it('exports issued invoices, receipts, advances, settlements and payouts once', async () => {
    // Invoice and receipt.
    const tripId = await deliveredTrip(40000);
    const draft = await ok(h.call('POST', '/v1/invoices', admin(), { customerId, tripIds: [tripId] }), 201);
    const inv = await ok(h.call('POST', `/v1/invoices/${draft.id}/issue`, admin(), { version: draft.version }));
    invoiceId = inv.id;
    paymentId = (await ok(h.call('POST', '/v1/payments', admin(), { idempotencyKey: key(), customerId, receivedOn: today, mode: 'NEFT', reference: 'UTR55', amount: 20000, tdsAmount: 0 }), 201)).id;
    // Fleet owner: advance and an approved, paid settlement.
    await ok(h.call('PUT', `/v1/fleet-owners/${ownerId}/lease-terms`, manager(), { basis: 'PER_TRIP', perTripAmount: 35000, effectiveFrom: monthStart }));
    await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/advances`, manager(), { idempotencyKey: key(), paidOn: today, amount: 5000, mode: 'CASH' }), 201);
    const st = await ok(h.call('POST', '/v1/settlements', manager(), { ownerId, periodFrom: monthStart, periodTo: today }), 201);
    const approved = await ok(h.call('POST', `/v1/settlements/${st.id}/approve`, admin(), { version: st.version }));
    await ok(h.call('POST', `/v1/settlements/${st.id}/pay`, admin(), { paidOn: today, mode: 'NEFT', reference: 'UTR66', version: approved.version }));

    const preview = await ok(h.call('POST', '/v1/tally/preview', admin(), { from: monthStart, to: today }));
    expect(preview.counts).toEqual({ INVOICE: 1, RECEIPT: 1, ADVANCE: 1, SETTLEMENT: 1, PAYOUT: 1 });
    expect(preview.ledgers).toBe(2);

    const exp = await ok(h.call('POST', '/v1/tally/exports', admin(), { from: monthStart, to: today }), 201);
    const files = (await ok(h.call('GET', `/v1/tally/exports/${exp.id}/files`, admin()))).files;
    expect(files.map((f: any) => f.name)).toEqual([expect.stringMatching(/^viking-ledgers-/), expect.stringMatching(/^viking-vouchers-/)]);
    const [ledgers, vouchers] = files.map((f: any) => f.content as string);
    expect(ledgers).toContain('<LEDGER NAME="Coromandel &lt;Fertilisers&gt; &amp; Co" ACTION="Create">');
    expect(ledgers).toContain('<LEDSTATENAME>Andhra Pradesh</LEDSTATENAME>');
    expect(ledgers).toContain('<PARENT>Sundry Creditors</PARENT>');
    expect(vouchers).toContain('<SVCURRENTCOMPANY>Lingaraj Logistics Pvt Ltd</SVCURRENTCOMPANY>');
    expect(vouchers).toContain('<LEDGERNAME>Output IGST</LEDGERNAME>'); // Odisha to Andhra Pradesh
    expect(vouchers).toContain('<LEDGERNAME>SBI Current A/c</LEDGERNAME>');
    expect(vouchers).toContain('<LEDGERNAME>Cash</LEDGERNAME>');
    expect(vouchers).toContain('<LEDGERNAME>TDS Payable 194C</LEDGERNAME>');
    expect(vouchers.match(/<VOUCHER /g)).toHaveLength(5);

    // A second export of the same period finds nothing new, unless asked to repeat.
    expect((await h.call('POST', '/v1/tally/exports', admin(), { from: monthStart, to: today })).status).toBe(400);
    const again = await ok(h.call('POST', '/v1/tally/preview', admin(), { from: monthStart, to: today, includeExported: true }));
    expect(again.counts.INVOICE).toBe(1);
  });

  it('flags items changed in Viking after they went to Tally', async () => {
    const p = await ok(h.call('GET', `/v1/payments/${paymentId}`, admin()));
    await ok(h.call('POST', `/v1/payments/${paymentId}/reverse`, admin(), { reason: 'Cheque bounced', version: p.version }));
    const list = await ok(h.call('GET', '/v1/tally/exports', admin()));
    expect(list.items).toHaveLength(1);
    expect(list.attention).toEqual([{ kind: 'RECEIPT', number: p.receiptNo, change: 'Reversed after it was sent to Tally', reason: 'Cheque bounced' }]);
    void invoiceId;
  });

  it('keeps exports as a permanent record', async () => {
    await expect(h.asSuperuser(() => h.pg.query(`delete from tally_export_item`))).rejects.toThrow(/cannot be changed/);
  });
});
