import { beforeAll, describe, expect, it } from 'vitest';
import { averageCostAfterReceipt, isLowStock } from '@viking/domain';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let hq: string;
let main: string;
let depot: string;
let oil: string;
let n = 0;
const admin = () => user('inv-admin', 'owner@rourkela.test', tenant);
const manager = () => user('inv-manager', 'manager@rourkela.test', tenant);
const accountant = () => user('inv-acc', 'accounts@rourkela.test', tenant);
const key = () => `test-key-${++n}`;

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
const stock = async (warehouseId?: string) => (await ok(h.call('GET', `/v1/stock${warehouseId ? `?warehouseId=${warehouseId}` : ''}`, accountant()))) as { summary: any; items: any[] };
const oilRow = async (warehouseId?: string) => (await stock(warehouseId)).items.find((i) => i.productId === oil);

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Rourkela Transport', slug: 'rourkela-inv', admin: { email: 'owner@rourkela.test', fullName: 'Owner' } }), 201)).tenant.id;
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (name: string) => roles.find((r) => r.name === name)!.id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'manager@rourkela.test', fullName: 'Manager', roleIds: [role('MANAGER')] }), 201);
  await ok(h.call('POST', '/v1/users', admin(), { email: 'accounts@rourkela.test', fullName: 'Accounts', roleIds: [role('ACCOUNTANT')] }), 201);
  for (const who of [manager(), accountant()]) await ok(h.call('GET', '/v1/me', who));
});

describe('stock sums', () => {
  it('keeps a weighted average cost and flags low stock', () => {
    expect(averageCostAfterReceipt(0, null, 10, 400)).toBe(400);
    expect(averageCostAfterReceipt(10, 400, 10, 500)).toBe(450);
    expect(averageCostAfterReceipt(0, 400, 5, 520)).toBe(520);
    expect(isLowStock(5, 5)).toBe(true);
    expect(isLowStock(6, 5)).toBe(false);
    expect(isLowStock(0, null)).toBe(false);
  });
});

describe('stores and items', () => {
  it('are set up by the office, with no duplicates', async () => {
    expect((await h.call('POST', '/v1/warehouses', accountant(), { name: 'Main store', branchId: hq })).status).toBe(403);
    main = (await ok(h.call('POST', '/v1/warehouses', admin(), { name: 'Main store', branchId: hq }), 201)).id;
    depot = (await ok(h.call('POST', '/v1/warehouses', manager(), { name: 'Depot store', branchId: hq }), 201)).id;
    expect((await h.call('POST', '/v1/warehouses', admin(), { name: 'main STORE', branchId: hq })).status).toBe(409);
    oil = (await ok(h.call('POST', '/v1/products', admin(), { sku: 'oil-15w40', name: 'Engine oil 15W40', unit: 'LITRE', reorderLevel: 40 }), 201)).id;
    expect((await h.call('POST', '/v1/products', admin(), { sku: 'OIL-15W40', name: 'Same code', unit: 'LITRE', reorderLevel: null })).status).toBe(409);
    expect((await ok(h.call('GET', '/v1/products', accountant()))).items[0]).toMatchObject({ sku: 'OIL-15W40', averageCost: null });
  });
});

describe('movements', () => {
  it('receiving adds stock and sets the average cost; a repeat is recorded once', async () => {
    const body = { warehouseId: main, productId: oil, qty: 100, unitCost: 400, reference: 'Bill 118', idempotencyKey: key() };
    expect((await h.call('POST', '/v1/stock/receive', accountant(), body)).status).toBe(403);
    expect((await h.call('POST', '/v1/stock/receive', admin(), { ...body, unitCost: undefined })).status).toBe(400);
    const first = await ok(h.call('POST', '/v1/stock/receive', admin(), body), 201);
    const again = await ok(h.call('POST', '/v1/stock/receive', admin(), body));
    expect(again.id).toBe(first.id);
    await ok(h.call('POST', '/v1/stock/receive', admin(), { warehouseId: main, productId: oil, qty: 100, unitCost: 500, idempotencyKey: key() }), 201);
    expect(await oilRow()).toMatchObject({ companyQty: 200, custodyQty: 0, averageCost: 450, value: 90000, low: false });
  });

  it('issuing takes stock out, never below zero', async () => {
    const truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD14R0001', vehicleType: 'Truck' }), 201)).id;
    await ok(h.call('POST', '/v1/stock/issue', manager(), { warehouseId: main, productId: oil, qty: 30, vehicleId: truck, note: 'Service', idempotencyKey: key() }), 201);
    const tooMuch = await h.call('POST', '/v1/stock/issue', manager(), { warehouseId: main, productId: oil, qty: 500, idempotencyKey: key() });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.message).toBe('Only 170 in this store');
    // Two people taking the last units at once: one of them is told there is not enough.
    const both = await Promise.all([1, 2].map(() => h.call('POST', '/v1/stock/issue', manager(), { warehouseId: main, productId: oil, qty: 100, idempotencyKey: key() })));
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await oilRow()).companyQty).toBe(70);
  });

  it('moving between stores keeps the total the same', async () => {
    expect((await h.call('POST', '/v1/stock/transfer', admin(), { fromWarehouseId: main, toWarehouseId: main, productId: oil, qty: 5, idempotencyKey: key() })).status).toBe(400);
    const body = { fromWarehouseId: main, toWarehouseId: depot, productId: oil, qty: 20, idempotencyKey: key() };
    await ok(h.call('POST', '/v1/stock/transfer', admin(), body), 201);
    await ok(h.call('POST', '/v1/stock/transfer', admin(), body));
    expect((await oilRow(main)).companyQty).toBe(50);
    expect((await oilRow(depot)).companyQty).toBe(20);
    expect(await oilRow()).toMatchObject({ companyQty: 70, value: 31500 });
    expect((await h.call('POST', '/v1/stock/transfer', admin(), { ...body, qty: 999, idempotencyKey: key() })).status).toBe(409);
    expect((await oilRow(main)).companyQty).toBe(50);
  });

  it("goods held for a customer are counted but have no value in the company's books", async () => {
    expect((await h.call('POST', '/v1/stock/receive', admin(), { warehouseId: depot, productId: oil, ownership: 'CUSTODY', qty: 10, unitCost: 5, idempotencyKey: key() })).status).toBe(400);
    await ok(h.call('POST', '/v1/stock/receive', admin(), { warehouseId: depot, productId: oil, ownership: 'CUSTODY', qty: 10, idempotencyKey: key() }), 201);
    expect(await oilRow()).toMatchObject({ companyQty: 70, custodyQty: 10, averageCost: 450, value: 31500 });
    // Company stock cannot be issued out of a customer's goods, or the other way round.
    expect((await h.call('POST', '/v1/stock/issue', admin(), { warehouseId: depot, productId: oil, ownership: 'CUSTODY', qty: 11, idempotencyKey: key() })).status).toBe(409);
  });

  it('the stock card lists every movement with the balance after it', async () => {
    const card = await ok(h.call('GET', `/v1/products/${oil}/ledger`, accountant()));
    expect(card.items.map((l: any) => l.kind).sort()).toEqual(['ISSUE', 'ISSUE', 'RECEIPT', 'RECEIPT', 'RECEIPT', 'TRANSFER_IN', 'TRANSFER_OUT']);
    expect(card.items.find((l: any) => l.note === 'Service')).toMatchObject({ qty: -30, balanceAfter: 170, registrationNo: 'OD14R0001', warehouseName: 'Main store' });
    // The ledger is a record: the application role cannot change or remove a line.
    await expect(h.pg.exec(`update stock_ledger set qty = 1`)).rejects.toThrow(/permission denied/);
    await expect(h.pg.exec(`delete from stock_ledger`)).rejects.toThrow(/permission denied/);
  });

  it('low stock looks at all stores together', async () => {
    await ok(h.call('POST', '/v1/stock/issue', manager(), { warehouseId: main, productId: oil, qty: 30, idempotencyKey: key() }), 201);
    const all = await stock();
    expect(all.summary).toMatchObject({ low: 1 });
    expect(all.items[0]).toMatchObject({ companyQty: 40, low: true });
  });
});

describe('stock counts', () => {
  it('a count that agrees with the books changes nothing', async () => {
    expect(await ok(h.call('POST', '/v1/stock/counts', manager(), { warehouseId: main, productId: oil, countedQty: 20 }))).toEqual({ matches: true, systemQty: 20 });
    expect((await ok(h.call('GET', '/v1/stock/counts', accountant()))).items).toHaveLength(0);
  });

  it('a difference is corrected only after someone else approves', async () => {
    const made = await ok(h.call('POST', '/v1/stock/counts', manager(), { warehouseId: main, productId: oil, countedQty: 17.5, note: 'One can leaking' }), 201);
    const id = made.count.id as string;
    expect((await h.call('POST', '/v1/stock/counts', admin(), { warehouseId: main, productId: oil, countedQty: 18 })).status).toBe(409);
    expect((await ok(h.call('GET', '/v1/stock/counts', admin()))).items[0]).toMatchObject({ systemQty: 20, countedQty: 17.5, difference: -2.5, countedByName: 'Manager', mine: false });
    expect((await h.call('POST', `/v1/stock/counts/${id}/approve`, manager(), {})).status).toBe(403);
    expect((await h.call('POST', `/v1/stock/counts/${id}/approve`, accountant(), {})).status).toBe(403);
    expect((await oilRow(main)).companyQty).toBe(20);
    // Stock moves between the count and the approval: the books end at what was counted.
    await ok(h.call('POST', '/v1/stock/issue', manager(), { warehouseId: main, productId: oil, qty: 1, idempotencyKey: key() }), 201);
    await ok(h.call('POST', `/v1/stock/counts/${id}/approve`, admin(), { note: 'Checked the can' }));
    expect((await oilRow(main)).companyQty).toBe(17.5);
    expect((await h.call('POST', `/v1/stock/counts/${id}/approve`, admin(), {})).status).toBe(409);
    const card = await ok(h.call('GET', `/v1/products/${oil}/ledger`, admin()));
    expect(card.items.find((l: any) => l.kind === 'ADJUSTMENT')).toMatchObject({ qty: -1.5, balanceAfter: 17.5, stockCountId: id });
  });

  it('a rejected count needs a reason and changes nothing', async () => {
    const id = (await ok(h.call('POST', '/v1/stock/counts', admin(), { warehouseId: depot, productId: oil, countedQty: 25 }), 201)).count.id as string;
    expect((await h.call('POST', `/v1/stock/counts/${id}/reject`, manager(), {})).status).toBe(400);
    await ok(h.call('POST', `/v1/stock/counts/${id}/reject`, manager(), { note: 'Count again, two drums were outside' }));
    expect((await oilRow(depot)).companyQty).toBe(20);
    expect((await ok(h.call('GET', '/v1/stock/counts?status=REJECTED', admin()))).items).toHaveLength(1);
  });

  it('a closed store or retired item takes no more movements', async () => {
    await ok(h.call('PUT', `/v1/warehouses/${depot}`, admin(), { name: 'Depot store', branchId: hq, active: false }));
    expect((await h.call('POST', '/v1/stock/receive', admin(), { warehouseId: depot, productId: oil, qty: 1, unitCost: 1, idempotencyKey: key() })).status).toBe(400);
    await ok(h.call('PUT', `/v1/products/${oil}`, admin(), { sku: 'OIL-15W40', name: 'Engine oil 15W40', unit: 'LITRE', reorderLevel: 40, active: false }));
    expect((await h.call('POST', '/v1/stock/issue', admin(), { warehouseId: main, productId: oil, qty: 1, idempotencyKey: key() })).status).toBe(400);
    // It still shows while there is stock of it.
    expect((await stock()).items).toHaveLength(1);
  });
});
