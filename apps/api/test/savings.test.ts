import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ROI_RATES, canMove, computeRoi, fuelSaving, fullToFull, overallScore, roiInputsSchema } from '@viking/domain';
import { completedMonths } from '../src/routes/savings.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let truck: string;
let driverId: string;
const admin = () => user('sv-admin', 'owner@rushikulya.test', tenant);
const manager = () => user('sv-manager', 'ops@rushikulya.test', tenant);
const accountant = () => user('sv-accounts', 'accounts@rushikulya.test', tenant);
const driver = () => user('sv-driver', 'driver@rushikulya.test', tenant);
const vendor = () => user('sv-vendor', 'owner@behera.test', tenant);

const ist = new Date(Date.now() + 330 * 60_000);
const today = ist.toISOString().slice(0, 10);
const lastMonth = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
const twoMonthsAgo = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - 2, 1)).toISOString().slice(0, 10);
const yearStart = `${twoMonthsAgo.slice(0, 4)}-01-01`;
let k = 0;
const key = () => `sv-${++k}-${Date.now()}`;

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

async function fill(day: string, litres: number, odometerKm: number) {
  const f = await ok(h.call('POST', '/v1/fuel', admin(), { idempotencyKey: key(), vehicleId: truck, litres, pricePerLitre: 100, amount: litres * 100, odometerKm, fullTank: true, filledAt: `${lastMonth}-${day}T12:00:00+05:30` }), 201);
  await ok(h.call('POST', `/v1/fuel/${f.id}/decision`, manager(), { decision: 'APPROVED', version: f.version }));
}

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Rushikulya Transport', slug: 'rushikulya', admin: { email: 'owner@rushikulya.test', fullName: 'Owner' } }), 201)).tenant.id;
  const hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@rushikulya.test', fullName: 'Ops', roleIds: [role('MANAGER')] }), 201);
  await ok(h.call('POST', '/v1/users', admin(), { email: 'accounts@rushikulya.test', fullName: 'Accounts', roleIds: [role('ACCOUNTANT')] }), 201);
  driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@rushikulya.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201)).id;
  const owner = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Behera Carriers', phone: '9437888888' }), 201)).id;
  await ok(h.call('POST', `/v1/fleet-owners/${owner}/users`, admin(), { email: 'owner@behera.test', fullName: 'Behera' }), 201);
  for (const who of [manager(), accountant(), driver(), vendor()]) await ok(h.call('GET', '/v1/me', who));
  truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD32A5555', vehicleType: 'Truck', expectedKmpl: 8 }), 201)).id;
  // Last month: 900 km on 100 litres after the first full tank, 9 km/l.
  await fill('05', 40, 10_000);
  await fill('15', 50, 10_400);
  await fill('25', 50, 10_900);
});

describe('savings rules', () => {
  it('measures mileage full tank to full tank and savings against the baseline', () => {
    const m = fullToFull([
      { litres: 40, amount: 4000, odometerKm: 10_000, fullTank: true },
      { litres: 50, amount: 5000, odometerKm: 10_400, fullTank: true },
      { litres: 50, amount: 5000, odometerKm: 10_900, fullTank: true },
    ]);
    expect(m).toEqual({ km: 900, litres: 100, kmpl: 9, pricePerLitre: 100 });
    expect(fuelSaving(900, 100, 100, 7.5)).toEqual({ expectedLitres: 120, litresSaved: 20, amount: 2000 });
    expect(fuelSaving(900, 130, 100, 7.5).amount).toBe(0);
  });

  it('moves estimated to validated to verified, never backwards', () => {
    expect(canMove('ESTIMATED', 'VALIDATED')).toBe(true);
    expect(canMove('ESTIMATED', 'VERIFIED')).toBe(false);
    expect(canMove('VALIDATED', 'VERIFIED')).toBe(true);
    expect(canMove('VERIFIED', 'REJECTED')).toBe(false);
  });

  it('works out ROI for low, base and high cases', () => {
    const [low, base, high] = computeRoi(
      roiInputsSchema.parse({ fleetSize: 20, horizonMonths: 24, oneTimeCost: 100_000, monthlyCostPerTruck: 500, monthlyFixedCost: 5000, monthlyFuelSpend: 1_000_000, monthlyClaims: 100_000, monthlyCargoLoss: 50_000, monthlyFreight: 2_000_000 }),
    );
    // Base: fuel 60000 + claims 30000 + cargo 20000 + billing 20000 = 130000 a month, cost 15000.
    expect(base).toMatchObject({ monthlySaving: 130_000, monthlyCost: 15_000, netMonthly: 115_000, paybackMonths: 0.9, totalCost: 460_000, totalSaving: 3_120_000 });
    expect(base!.roiPct).toBe(578.3);
    expect(low!.monthlySaving).toBeLessThan(base!.monthlySaving);
    expect(high!.monthlySaving).toBeGreaterThan(base!.monthlySaving);
    const loss = computeRoi(roiInputsSchema.parse({ fleetSize: 1, oneTimeCost: 1000, monthlyFixedCost: 10_000, rates: DEFAULT_ROI_RATES }));
    expect(loss[1]!.paybackMonths).toBeNull();
  });

  it('scores only what it has data for', () => {
    expect(overallScore([{ key: 'a', label: '', value: '', score: 100, weight: 30, rule: '' }, { key: 'b', label: '', value: '', score: null, weight: 70, rule: '' }])).toBe(100);
    expect(overallScore([{ key: 'a', label: '', value: '', score: null, weight: 30, rule: '' }])).toBeNull();
  });

  it('only measures months that have ended', () => {
    expect(completedMonths('2026-10-15', '2026-12-31', '2026-12-22')).toEqual(['2026-10', '2026-11']);
  });
});

describe('baselines', () => {
  let baselineId: string;
  it('are proposed by staff and approved by the company admin only', async () => {
    const b = await ok(h.call('POST', '/v1/savings/baselines', manager(), { effectiveFrom: twoMonthsAgo, kmPerLitre: 7.5, monthlyFuelSpend: 400000, notes: 'Average of the six months before Viking' }), 201);
    baselineId = b.id;
    expect(b).toMatchObject({ versionNo: 1, status: 'DRAFT' });
    expect((await h.call('POST', `/v1/savings/baselines/${b.id}/approve`, manager(), { version: b.version })).status).toBe(403);
    const a = await ok(h.call('POST', `/v1/savings/baselines/${b.id}/approve`, admin(), { version: b.version }));
    expect(a.status).toBe('APPROVED');
  });

  it('cannot be changed once approved', async () => {
    await expect(h.asSuperuser(() => h.pg.query(`update savings_baseline set metrics = '{"kmPerLitre": 9}' where id = $1`, [baselineId]))).rejects.toThrow(/cannot be changed/);
  });
});

describe('savings', () => {
  let fuelClaim: string;
  it('finds savings in the records: rejected claims and fuel efficiency', async () => {
    const f = await ok(h.call('POST', '/v1/fuel', admin(), { idempotencyKey: key(), vehicleId: truck, litres: 30, pricePerLitre: 100, amount: 3000, fullTank: false, filledAt: new Date().toISOString() }), 201);
    await ok(h.call('POST', `/v1/fuel/${f.id}/decision`, manager(), { decision: 'REJECTED', note: 'No receipt and the truck was parked', version: f.version }));
    fuelClaim = f.id;
    const c = await ok(h.call('GET', `/v1/savings/candidates?from=${yearStart}&to=${today}`, manager()));
    expect(c.noBaseline).toBe(true); // months before the baseline started
    const eff = c.items.find((x: any) => x.category === 'FUEL_EFFICIENCY');
    expect(eff).toMatchObject({ sourceId: truck, sourcePeriod: lastMonth, amount: 2000 });
    expect(eff.basis).toContain('20 l saved');
    expect(c.items.find((x: any) => x.category === 'FUEL_CLAIM_REJECTED')).toMatchObject({ sourceId: fuelClaim, amount: 3000 });
  });

  it('counts each record once, and never more than the record shows', async () => {
    const entry = { category: 'FUEL_CLAIM_REJECTED', sourceId: fuelClaim, amount: 3000, occurredOn: today, basis: 'Rejected fuel claim' };
    expect((await h.call('POST', '/v1/savings', manager(), { ...entry, amount: 3500 })).status).toBe(400);
    await ok(h.call('POST', '/v1/savings', manager(), entry), 201);
    const again = await h.call('POST', '/v1/savings', accountant(), entry);
    expect(again.status).toBe(409);
    expect(again.body.message).toContain('already counted');
    const eff = { category: 'FUEL_EFFICIENCY', sourceId: truck, sourcePeriod: lastMonth, amount: 2500, occurredOn: today, basis: 'Better driving' };
    expect((await h.call('POST', '/v1/savings', manager(), eff)).status).toBe(400);
    const e = await ok(h.call('POST', '/v1/savings', manager(), { ...eff, amount: 2000 }), 201);
    expect(e.baselineId).toBeTruthy();
    const c = await ok(h.call('GET', `/v1/savings/candidates?from=${yearStart}&to=${today}`, manager()));
    expect(c.items).toHaveLength(0);
  });

  it('is validated, then verified by someone else', async () => {
    const list = await ok(h.call('GET', `/v1/savings?from=${yearStart}&to=${today}`, admin()));
    const [a, b] = list.items as any[];
    const va = await ok(h.call('POST', `/v1/savings/${a.id}/status`, admin(), { status: 'VALIDATED', version: a.version }));
    const self = await h.call('POST', `/v1/savings/${a.id}/status`, admin(), { status: 'VERIFIED', version: va.version });
    expect(self.status).toBe(403);
    const vb = await ok(h.call('POST', `/v1/savings/${b.id}/status`, manager(), { status: 'VALIDATED', version: b.version }));
    expect((await h.call('POST', `/v1/savings/${b.id}/status`, manager(), { status: 'VERIFIED', version: vb.version })).status).toBe(403);
    await ok(h.call('POST', `/v1/savings/${b.id}/status`, admin(), { status: 'VERIFIED', version: vb.version }));
    expect((await h.call('POST', `/v1/savings/${a.id}/status`, manager(), { status: 'REJECTED', version: va.version })).status).toBe(400);
    await ok(h.call('POST', `/v1/savings/${a.id}/status`, manager(), { status: 'REJECTED', note: 'Driver produced the receipt later', version: va.version }));
    const after = await ok(h.call('GET', `/v1/savings?from=${yearStart}&to=${today}`, admin()));
    expect(after.totals.verified + after.totals.rejected).toBe(5000);
  });

  it('cannot be deleted', async () => {
    await expect(h.asSuperuser(() => h.pg.query(`delete from savings_entry`))).rejects.toThrow(/cannot be deleted/);
  });

  it('is not for drivers or fleet owners', async () => {
    expect((await h.call('GET', '/v1/savings', driver())).status).toBe(403);
    expect((await h.call('GET', '/v1/roi/actuals', vendor())).status).toBe(403);
  });
});

describe('ROI scenarios', () => {
  it('start from the company’s own figures and are kept', async () => {
    const a = await ok(h.call('GET', '/v1/roi/actuals', manager()));
    expect(a.fleetSize).toBe(1);
    expect(a.monthlyFuelSpend).toBeGreaterThan(0);
    expect(a.baseline.kmPerLitre).toBe(7.5);
    const s = await ok(h.call('POST', '/v1/roi/scenarios', manager(), { name: 'Board review', inputs: { fleetSize: a.fleetSize, monthlyFuelSpend: a.monthlyFuelSpend, monthlyCostPerTruck: 600 } }), 201);
    expect(s.results).toHaveLength(3);
    expect(s.inputs.horizonMonths).toBe(24);
    const u = await ok(h.call('PUT', `/v1/roi/scenarios/${s.id}`, manager(), { name: 'Board review', inputs: { ...s.inputs, horizonMonths: 36 }, version: s.version }));
    expect(u.version).toBe(2);
    expect((await h.call('PUT', `/v1/roi/scenarios/${s.id}`, manager(), { name: 'Stale', inputs: s.inputs, version: s.version })).status).toBe(409);
    expect((await h.call('DELETE', `/v1/roi/scenarios/${s.id}`, manager())).status).toBe(204);
  });
});

describe('scorecards', () => {
  it('explain every factor for trucks and drivers', async () => {
    const t = await ok(h.call('GET', `/v1/reports/scorecards?kind=vehicle&from=${lastMonth}-01&to=${today}`, manager()));
    const card = t.items[0];
    expect(card.name).toBe('OD32A5555');
    expect(card.factors.find((f: any) => f.key === 'mileage')).toMatchObject({ value: '9 km/l against 8 expected', score: 100 });
    expect(card.factors.find((f: any) => f.key === 'margin').score).toBeNull();
    expect(card.score).not.toBeNull();
    const d = await ok(h.call('GET', `/v1/reports/scorecards?kind=driver&from=${lastMonth}-01&to=${today}`, manager()));
    expect(Array.isArray(d.items)).toBe(true);
    expect((await h.call('GET', '/v1/reports/scorecards', vendor())).status).toBe(403);
  });
});
