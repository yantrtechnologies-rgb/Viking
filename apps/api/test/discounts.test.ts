import { beforeAll, describe, expect, it } from 'vitest';
import { STANDARD_PLANS, discountRunning, discountSchema, priceQuote, volumePercent, type DiscountTerms } from '@viking/domain';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

const expert = { monthlyPrice: 3999, perTruck: true, annualPrice: 43989, onboardingFee: 29999, minTrucks: 5 };
const terms = (d: Partial<DiscountTerms>): DiscountTerms => ({ kind: 'PERCENT', percent: null, amountPerTruck: null, tiers: [], implementationPercent: null, months: null, ...d });

describe('working out a price', () => {
  it('with no discount is the list price times the trucks, plus implementation', () => {
    const q = priceQuote({ plan: expert, trucks: 30, billing: 'MONTHLY' });
    expect(q.perTruck).toEqual({ list: 3999, discount: 0, net: 3999 });
    expect(q.total).toEqual({ list: 119970, discount: 0, net: 119970 });
    expect(q.firstBill).toBe(119970 + 29999);
  });
  it('takes a percentage off each truck and off the total', () => {
    const q = priceQuote({ plan: expert, trucks: 30, billing: 'MONTHLY', discount: terms({ percent: 10 }) });
    expect(q.perTruck).toEqual({ list: 3999, discount: 399.9, net: 3599.1 });
    expect(q.total).toEqual({ list: 119970, discount: 11997, net: 107973 });
    expect(q.percentOff).toBe(10);
  });
  it('takes rupees off each truck, twelve times on a yearly bill, and never below nothing', () => {
    const d = terms({ kind: 'AMOUNT_PER_TRUCK', amountPerTruck: 200 });
    expect(priceQuote({ plan: expert, trucks: 10, billing: 'MONTHLY', discount: d }).perTruck.net).toBe(3799);
    expect(priceQuote({ plan: expert, trucks: 10, billing: 'YEARLY', discount: d }).perTruck).toEqual({ list: 43989, discount: 2400, net: 41589 });
    expect(priceQuote({ plan: expert, trucks: 10, billing: 'MONTHLY', discount: terms({ kind: 'AMOUNT_PER_TRUCK', amountPerTruck: 9999 }) }).perTruck.net).toBe(0);
  });
  it('gives the percentage of the highest step reached', () => {
    const tiers = [{ fromTrucks: 10, percent: 5 }, { fromTrucks: 50, percent: 12 }, { fromTrucks: 25, percent: 8 }];
    expect([1, 9, 10, 24, 25, 49, 50, 500].map((n) => volumePercent(tiers, n))).toEqual([0, 0, 5, 5, 8, 8, 12, 12]);
    const q = priceQuote({ plan: expert, trucks: 25, billing: 'MONTHLY', discount: terms({ kind: 'VOLUME', tiers }) });
    expect(q.perTruck.net).toBe(3679.08);
    expect(q.total.net).toBe(91977);
  });
  it('charges for the plan\'s fewest trucks when fewer are asked for', () => {
    const q = priceQuote({ plan: expert, trucks: 1, billing: 'MONTHLY', discount: terms({ percent: 10 }) });
    expect([q.trucks, q.billedTrucks]).toEqual([1, 5]);
    expect(q.perTruck.net).toBe(3599.1);
    expect(q.total.net).toBe(17995.5);
  });
  it('takes a percentage off implementation, and covers only its months of a yearly bill', () => {
    const q = priceQuote({ plan: expert, trucks: 10, billing: 'YEARLY', discount: terms({ percent: 20, implementationPercent: 50, months: 6 }) });
    expect(q.implementation).toEqual({ list: 29999, discount: 14999.5, net: 14999.5 });
    expect(q.perTruck.discount).toBe(4398.9); // 20% of 43,989 for half the year
    expect(q.discountMonths).toBe(6);
  });
  it('matches the brochure example: 30 trucks on Expert', () => {
    const p = STANDARD_PLANS[2];
    expect(priceQuote({ plan: { monthlyPrice: p.perTruckMonthly, perTruck: true, annualPrice: p.perTruckAnnual, onboardingFee: p.onboardingFee, minTrucks: p.minTrucks }, trucks: 30, billing: 'MONTHLY' }).total.net).toBe(119970);
  });
  it('knows when a discount of a few months has run out', () => {
    expect(discountRunning({ months: 3 }, '2026-09-01T00:00:00Z', new Date('2026-11-30T00:00:00Z'))).toBe(true);
    expect(discountRunning({ months: 3 }, '2026-09-01T00:00:00Z', new Date('2026-12-02T00:00:00Z'))).toBe(false);
    expect(discountRunning({ months: null }, '2020-01-01T00:00:00Z')).toBe(true);
  });
  it('refuses a discount that does not say how much', () => {
    expect(discountSchema.safeParse({ name: 'Odd', kind: 'PERCENT' }).success).toBe(false);
    expect(discountSchema.safeParse({ name: 'Odd', kind: 'VOLUME', tiers: [] }).success).toBe(false);
    expect(discountSchema.safeParse({ name: 'Odd', kind: 'VOLUME', tiers: [{ fromTrucks: 10, percent: 5 }, { fromTrucks: 10, percent: 8 }] }).success).toBe(false);
    expect(discountSchema.safeParse({ name: 'Big', kind: 'PERCENT', percent: 120 }).success).toBe(false);
  });
});

describe('discounts in the platform', () => {
  let h: Harness;
  let tenant: string;
  const admin = () => user('dc-admin', 'owner@discount.test', tenant);
  const ok = async (res: Promise<{ status: number; body: any }>, status = 200) => {
    const r = await res;
    expect(r.status, JSON.stringify(r.body)).toBe(status);
    return r.body;
  };
  beforeAll(async () => {
    h = await createHarness();
    tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Discount Carriers', slug: 'discountco', admin: { email: 'owner@discount.test', fullName: 'Owner' } }), 201)).tenant.id;
    await ok(h.call('GET', '/v1/me', admin()));
  });

  it('belong to the platform owner only', async () => {
    expect((await h.call('GET', '/v1/platform/discounts', admin())).status).toBe(403);
    expect((await h.call('POST', '/v1/platform/discounts', admin(), { name: 'Mine', kind: 'PERCENT', percent: 99 })).status).toBe(403);
    expect((await h.call('PUT', `/v1/platform/tenants/${tenant}/discount`, admin(), { discountId: null })).status).toBe(403);
  });

  it('can be made, changed, given to a company, and show in what the company pays', async () => {
    const ten = await ok(h.call('POST', '/v1/platform/discounts', platformAdmin, { name: 'Launch offer', kind: 'PERCENT', percent: 10 }), 201);
    expect((await h.call('POST', '/v1/platform/discounts', platformAdmin, { name: 'launch offer', kind: 'PERCENT', percent: 5 })).status).toBe(409);
    const plans = (await ok(h.call('GET', '/v1/platform/plans', platformAdmin))).items;
    await ok(h.call('PUT', `/v1/platform/tenants/${tenant}/plan`, platformAdmin, { planId: plans.find((p: any) => p.name === 'Expert').id, trucks: 30 }));
    await ok(h.call('PUT', `/v1/platform/tenants/${tenant}/discount`, platformAdmin, { discountId: ten.id }));
    const row = async () => (await ok(h.call('GET', '/v1/platform/usage', platformAdmin))).items.find((i: any) => i.tenantId === tenant);
    expect(await row()).toMatchObject({ discountName: 'Launch offer', listPrice: 119970, monthlyPrice: 107973, discountEnded: false });
    await ok(h.call('PUT', `/v1/platform/discounts/${ten.id}`, platformAdmin, { name: 'Launch offer', kind: 'VOLUME', tiers: [{ fromTrucks: 20, percent: 15 }] }));
    expect((await row()).monthlyPrice).toBe(101974.5);
    expect((await ok(h.call('GET', '/v1/platform/discounts', platformAdmin))).items[0]).toMatchObject({ name: 'Launch offer', companies: 1 });
    // A company that pays once a year is shown the year's price, with the discount taken off.
    expect(await row()).toMatchObject({ billing: 'MONTHLY', yearlyPrice: null });
    await ok(h.call('PUT', `/v1/platform/tenants/${tenant}/billing`, platformAdmin, { billing: 'YEARLY' }));
    expect(await row()).toMatchObject({ billing: 'YEARLY', yearlyListPrice: 43989 * 30, yearlyPrice: 43989 * 30 * 0.85 });
    expect((await h.call('PUT', `/v1/platform/tenants/${tenant}/billing`, platformAdmin, { billing: 'WEEKLY' })).status).toBe(400);
    await ok(h.call('PUT', `/v1/platform/tenants/${tenant}/discount`, platformAdmin, { discountId: null }));
    expect(await row()).toMatchObject({ discountName: null, monthlyPrice: 119970 });
  });

  it('cannot be given once it is no longer offered', async () => {
    const old = await ok(h.call('POST', '/v1/platform/discounts', platformAdmin, { name: 'Old offer', kind: 'AMOUNT_PER_TRUCK', amountPerTruck: 100, active: false }), 201);
    expect((await h.call('PUT', `/v1/platform/tenants/${tenant}/discount`, platformAdmin, { discountId: old.id })).status).toBe(400);
  });
});
