import { beforeAll, describe, expect, it } from 'vitest';
import { PLAN_FEATURES, STANDARD_PLANS, gateFor } from '@viking/domain';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
const admin = () => user('pt-admin', 'owner@tiers.test', tenant);
type Plan = { id: string; name: string; monthlyPrice: number; perTruck: boolean; annualPrice: number; onboardingFee: number; minTrucks: number; features: string[] };
let plans: Plan[];
const planNamed = (name: string) => plans.find((p) => p.name === name)!;

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
const status = async (method: string, path: string, body?: unknown) => (await h.call(method, path, admin(), body)).status;
const onPlan = (name: string, trucks?: number) => ok(h.call('PUT', `/v1/platform/tenants/${tenant}/plan`, platformAdmin, { planId: planNamed(name).id, ...(trucks ? { trucks } : {}) }));

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Tiers Transport', slug: 'tiers', admin: { email: 'owner@tiers.test', fullName: 'Owner' } }), 201)).tenant.id;
  await ok(h.call('GET', '/v1/me', admin()));
  plans = (await ok(h.call('GET', '/v1/platform/plans', platformAdmin))).items;
});

describe('the three plans on sale', () => {
  it('are in the database exactly as the price list says', () => {
    for (const s of STANDARD_PLANS) {
      const p = planNamed(s.name);
      expect(p, s.name).toBeTruthy();
      expect({ monthly: p.monthlyPrice, perTruck: p.perTruck, annual: p.annualPrice, fee: p.onboardingFee, min: p.minTrucks }).toEqual({ monthly: s.perTruckMonthly, perTruck: true, annual: s.perTruckAnnual, fee: s.onboardingFee, min: s.minTrucks });
      expect([...p.features].sort()).toEqual([...s.features].sort());
    }
  });
  it('each include everything the one below does, and Expert includes every switch', () => {
    const [starter, pro, expert] = STANDARD_PLANS.map((p) => new Set<string>(p.features));
    for (const f of starter!) expect(pro!.has(f)).toBe(true);
    for (const f of pro!) expect(expert!.has(f)).toBe(true);
    expect([...expert!].sort()).toEqual([...PLAN_FEATURES].sort());
  });
});

describe('which requests a plan switch covers', () => {
  it('maps paths to switches, and leaves the everyday core alone', () => {
    expect(gateFor('GET', '/quotations')).toBe('QUOTATIONS');
    expect(gateFor('POST', '/trips/abc/detention/waive')).toBe('DETENTION');
    expect(gateFor('GET', '/fleet-owners')).toBeNull();
    expect(gateFor('POST', '/fleet-owners')).toBe('FLEET_OWNERS');
    expect(gateFor('GET', '/fleet-owners/abc/lease-terms')).toBe('FLEET_OWNERS');
    expect(gateFor('GET', '/roles')).toBeNull();
    expect(gateFor('POST', '/roles')).toBe('CUSTOM_ROLES');
    for (const path of ['/trips', '/vehicles', '/invoices', '/customers', '/me', '/alerts', '/geofences', '/reports/overview', '/users']) expect(gateFor('POST', path), path).toBeNull();
  });
});

describe('a company on a plan', () => {
  it('with no plan can use everything', async () => {
    expect(await status('GET', '/v1/quotations')).toBe(200);
    expect(await status('GET', '/v1/tyres')).toBe(200);
    expect(await status('GET', '/v1/audit')).toBe(200);
  });

  it('on Starter keeps the core and is refused the rest', async () => {
    const saved = await onPlan('Starter');
    expect(saved.fleetLimit).toBeGreaterThanOrEqual(5);
    for (const path of ['/v1/trips', '/v1/vehicles', '/v1/invoices', '/v1/customers', '/v1/fleet-owners', '/v1/reports/overview', '/v1/roles']) expect(await status('GET', path), path).toBe(200);
    for (const path of ['/v1/quotations', '/v1/rate-cards', '/v1/booking-templates', '/v1/inbox', '/v1/planned-routes', '/v1/tally/settings', '/v1/settlements', '/v1/maintenance/board', '/v1/attendance', '/v1/reports/profitability', '/v1/tyres', '/v1/stock', '/v1/leakage', '/v1/reports/scorecards', '/v1/savings', '/v1/audit']) {
      const r = await h.call('GET', path, admin());
      expect(r.status, path).toBe(422);
      expect(r.body.message).toMatch(/Your plan does not include/);
    }
    expect(await status('POST', '/v1/fleet-owners', {})).toBe(422);
    expect((await ok(h.call('GET', '/v1/me', admin()))).features.sort()).toEqual(['GPS_CONNECTIONS', 'LOCATION_HISTORY']);
  });

  it('on Professional gains its tier and is still refused Expert\'s', async () => {
    await onPlan('Professional');
    for (const path of ['/v1/quotations', '/v1/rate-cards', '/v1/booking-templates', '/v1/inbox', '/v1/planned-routes', '/v1/settlements', '/v1/maintenance/board', '/v1/attendance', '/v1/reports/profitability']) expect(await status('GET', path), path).toBe(200);
    for (const path of ['/v1/tyres', '/v1/stock', '/v1/leakage', '/v1/reports/scorecards', '/v1/savings', '/v1/roi/scenarios', '/v1/audit', '/v1/reports/profitability?groupBy=owner']) expect(await status('GET', path), path).toBe(422);
  });

  it('on Expert has everything, and subscribes to its own number of trucks', async () => {
    const saved = await onPlan('Expert', 30);
    expect(saved.fleetLimit).toBe(30);
    for (const path of ['/v1/tyres', '/v1/stock', '/v1/leakage', '/v1/reports/scorecards', '/v1/savings', '/v1/audit', '/v1/reports/profitability?groupBy=owner']) expect(await status('GET', path), path).toBe(200);
    const usage = await ok(h.call('GET', '/v1/platform/usage', platformAdmin));
    const row = usage.items.find((i: { tenantId: string }) => i.tenantId === tenant);
    expect(row.monthlyPrice).toBe(30 * 3999);
  });

  it('cannot subscribe to fewer trucks than the plan\'s minimum', async () => {
    expect((await onPlan('Expert', 2)).fleetLimit).toBe(5);
  });
});
