import { beforeAll, describe, expect, it } from 'vitest';
import { fleetHeadroom, istMonthBounds } from '@viking/domain';
import { todayIst } from '../src/ledger.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let a: string;
let b: string;
const adminA = () => user('pl-a', 'owner@sambalpur.test', a);
const month = todayIst().slice(0, 7);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
const usage = async () => (await ok(h.call('GET', `/v1/platform/usage?month=${month}`, platformAdmin))) as { summary: any; items: any[] };

beforeAll(async () => {
  h = await createHarness();
  a = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Sambalpur Lines', slug: 'sambalpur-pl', fleetLimit: 2, admin: { email: 'owner@sambalpur.test', fullName: 'Owner A' } }), 201)).tenant.id;
  b = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Bargarh Cargo', slug: 'bargarh-pl', admin: { email: 'owner@bargarh.test', fullName: 'Owner B' } }), 201)).tenant.id;
  const hq = (await h.call('GET', '/v1/branches', adminA())).body.items[0].id;
  for (const reg of ['OD15P0001', 'OD15P0002']) await ok(h.call('POST', '/v1/vehicles', adminA(), { branchId: hq, registrationNo: reg, vehicleType: 'Truck' }), 201);
  const customer = (await ok(h.call('POST', '/v1/customers', adminA(), { name: 'Hirakud Mills' }), 201)).id;
  await ok(h.call('POST', '/v1/trips', adminA(), { customerId: customer, freightAmount: 10000, stops: [{ kind: 'PICKUP', name: 'Sambalpur' }, { kind: 'DELIVERY', name: 'Cuttack' }] }), 201);
});

describe('plan sums', () => {
  it('knows the India-time month and how full a fleet is', () => {
    const m = istMonthBounds('2026-12');
    expect(m.from.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(m.to.toISOString()).toBe('2026-12-31T18:30:00.000Z');
    expect(m.nextFirstDay).toBe('2027-01-01');
    expect(fleetHeadroom(5, 50).state).toBe('OK');
    expect(fleetHeadroom(45, 50).state).toBe('NEAR');
    expect(fleetHeadroom(50, 50)).toEqual({ share: 1, state: 'FULL' });
  });
});

describe('plans and usage', () => {
  let starter: string;
  let growth: string;

  it('belong to the platform owner only', async () => {
    expect((await h.call('GET', '/v1/platform/plans', adminA())).status).toBe(403);
    expect((await h.call('GET', '/v1/platform/usage', adminA())).status).toBe(403);
    expect((await h.call('POST', '/v1/platform/plans', adminA(), { name: 'Free', fleetLimit: 9999, monthlyPrice: 0 })).status).toBe(403);
    starter = (await ok(h.call('POST', '/v1/platform/plans', platformAdmin, { name: 'Starter', fleetLimit: 10, monthlyPrice: 4999 }), 201)).id;
    growth = (await ok(h.call('POST', '/v1/platform/plans', platformAdmin, { name: 'Growth', fleetLimit: 50, monthlyPrice: 14999 }), 201)).id;
    expect((await h.call('POST', '/v1/platform/plans', platformAdmin, { name: 'starter', fleetLimit: 5, monthlyPrice: 1 })).status).toBe(409);
    // A company cannot read the plan table even with direct SQL: the database refuses.
    const rows = await h.pg.query(`select set_config('app.tenant_id', '${a}', false)`).then(() => h.pg.query('select * from plan'));
    expect(rows.rows).toHaveLength(0);
    await h.pg.query(`select set_config('app.tenant_id', '', false)`);
  });

  it('usage shows what each company did, and who is at its limit', async () => {
    const u = await usage();
    expect(u.summary).toEqual({ companies: 2, monthlyRevenue: 0, withoutPlan: 2, nearLimit: 1 });
    const rowA = u.items.find((i) => i.tenantId === a);
    expect(rowA).toMatchObject({ name: 'Sambalpur Lines', planName: null, fleetLimit: 2, activeVehicles: 2, people: 1, trips: 1, invoices: 0, whatsappMessages: 0, mapLookups: 0, fleet: { share: 1, state: 'FULL' } });
    expect(u.items.find((i) => i.tenantId === b)).toMatchObject({ activeVehicles: 0, trips: 0, fleet: { state: 'OK' } });
    expect((await h.call('GET', '/v1/platform/usage?month=2026-13', platformAdmin)).status).toBe(400);
    // Another month has no trips.
    expect((await ok(h.call('GET', '/v1/platform/usage?month=2020-01', platformAdmin))).items.find((i: any) => i.tenantId === a).trips).toBe(0);
  });

  it("putting a company on a plan gives it the plan's truck allowance", async () => {
    const hq = (await h.call('GET', '/v1/branches', adminA())).body.items[0].id;
    const third = { branchId: hq, registrationNo: 'OD15P0003', vehicleType: 'Truck' };
    expect((await h.call('POST', '/v1/vehicles', adminA(), third)).status).toBe(422);
    expect((await ok(h.call('PUT', `/v1/platform/tenants/${a}/plan`, platformAdmin, { planId: starter }))).fleetLimit).toBe(10);
    await ok(h.call('POST', '/v1/vehicles', adminA(), third), 201);
    const u = await usage();
    expect(u.summary).toMatchObject({ monthlyRevenue: 4999, withoutPlan: 1, nearLimit: 0 });
    expect(u.items.find((i) => i.tenantId === a)).toMatchObject({ planName: 'Starter', monthlyPrice: 4999, activeVehicles: 3 });
    expect((await ok(h.call('GET', '/v1/platform/plans', platformAdmin))).items.map((p: any) => [p.name, p.companies])).toEqual([['Starter', 1], ['Growth', 0]]);
  });

  it('changing a plan changes the allowance of the companies on it', async () => {
    await ok(h.call('PUT', `/v1/platform/plans/${starter}`, platformAdmin, { name: 'Starter', fleetLimit: 15, monthlyPrice: 5999 }));
    expect((await usage()).items.find((i) => i.tenantId === a)).toMatchObject({ fleetLimit: 15, monthlyPrice: 5999 });
    await ok(h.call('PUT', `/v1/platform/plans/${growth}`, platformAdmin, { name: 'Growth', fleetLimit: 50, monthlyPrice: 14999, active: false }));
    expect((await h.call('PUT', `/v1/platform/tenants/${b}/plan`, platformAdmin, { planId: growth })).status).toBe(400);
    // Taking a company off its plan keeps the allowance it has.
    expect(await ok(h.call('PUT', `/v1/platform/tenants/${a}/plan`, platformAdmin, { planId: null }))).toMatchObject({ planId: null, fleetLimit: 15 });
  });
});
