import { beforeAll, describe, expect, it } from 'vitest';
import { fleetHeadroom, istMonthBounds } from '@viking/domain';
import { todayIst } from '../src/ledger.js';
import { PLAN_FEATURES } from '@viking/domain';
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
    starter = (await ok(h.call('POST', '/v1/platform/plans', platformAdmin, { name: 'Local Ten', fleetLimit: 10, monthlyPrice: 4999 }), 201)).id;
    growth = (await ok(h.call('POST', '/v1/platform/plans', platformAdmin, { name: 'Growth', fleetLimit: 50, monthlyPrice: 14999 }), 201)).id;
    expect((await h.call('POST', '/v1/platform/plans', platformAdmin, { name: 'local ten', fleetLimit: 5, monthlyPrice: 1 })).status).toBe(409);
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
    expect(u.items.find((i) => i.tenantId === a)).toMatchObject({ planName: 'Local Ten', monthlyPrice: 4999, activeVehicles: 3 });
    expect((await ok(h.call('GET', '/v1/platform/plans', platformAdmin))).items.filter((p: any) => !p.perTruck).map((p: any) => [p.name, p.companies])).toEqual([['Local Ten', 1], ['Growth', 0]]);
  });

  it('changing a plan changes the allowance of the companies on it', async () => {
    await ok(h.call('PUT', `/v1/platform/plans/${starter}`, platformAdmin, { name: 'Local Ten', fleetLimit: 15, monthlyPrice: 5999 }));
    expect((await usage()).items.find((i) => i.tenantId === a)).toMatchObject({ fleetLimit: 15, monthlyPrice: 5999 });
    await ok(h.call('PUT', `/v1/platform/plans/${growth}`, platformAdmin, { name: 'Growth', fleetLimit: 50, monthlyPrice: 14999, active: false }));
    expect((await h.call('PUT', `/v1/platform/tenants/${b}/plan`, platformAdmin, { planId: growth })).status).toBe(400);
    // Taking a company off its plan keeps the allowance it has.
    expect(await ok(h.call('PUT', `/v1/platform/tenants/${a}/plan`, platformAdmin, { planId: null }))).toMatchObject({ planId: null, fleetLimit: 15 });
  });
});

describe('what a plan includes', () => {
  const adminB = () => user('pl-b', 'owner@bargarh.test', b);
  const ruleBody = { name: 'Emergencies', kinds: ['SOS'], recipients: [{ name: 'Owner', phone: '9861000001', level: 1 }], escalateAfterMinutes: null, active: true };
  let basic: string;
  let truckB: string;

  it('a company with no plan, or on a plan that lists nothing, has every add-on', async () => {
    const hq = (await h.call('GET', '/v1/branches', adminB())).body.items[0].id;
    truckB = (await ok(h.call('POST', '/v1/vehicles', adminB(), { branchId: hq, registrationNo: 'OD17B0001', vehicleType: 'Truck' }), 201)).id;
    expect((await ok(h.call('GET', '/v1/me', adminB()))).features).toHaveLength(PLAN_FEATURES.length);
    expect((await h.call('GET', `/v1/vehicles/${truckB}/fuel-sensor`, adminB())).status).toBe(200);
    // A plan made without saying what it includes has everything.
    const all = await ok(h.call('POST', '/v1/platform/plans', platformAdmin, { name: 'Everything', fleetLimit: 20, monthlyPrice: 9999 }), 201);
    expect(all.features).toHaveLength(PLAN_FEATURES.length);
  });

  it('a plan without an add-on closes it on the server, and says why', async () => {
    const made = await ok(h.call('POST', '/v1/platform/plans', platformAdmin, { name: 'Basic', fleetLimit: 20, monthlyPrice: 1999, features: ['LOCATION_HISTORY'] }), 201);
    basic = made.id;
    expect((await h.call('POST', '/v1/platform/plans', platformAdmin, { name: 'Odd', fleetLimit: 5, monthlyPrice: 1, features: ['TELEPORT'] })).status).toBe(400);
    await ok(h.call('PUT', `/v1/platform/tenants/${b}/plan`, platformAdmin, { planId: basic }));
    expect((await ok(h.call('GET', '/v1/me', adminB()))).features).toEqual(['LOCATION_HISTORY']);

    const fuel = await h.call('GET', `/v1/vehicles/${truckB}/fuel-sensor`, adminB());
    expect(fuel.status).toBe(422);
    expect(fuel.body.message).toMatch(/does not include fuel from the tracker/);
    expect((await h.call('POST', '/v1/notification-rules', adminB(), ruleBody)).status).toBe(422);
    expect((await h.call('GET', '/v1/trips/00000000-0000-4000-8000-000000000000/gps-review', adminB())).status).toBe(422);
    // What the plan does include stays open, and so does everything that is not an add-on.
    expect((await h.call('GET', '/v1/geofence-visits', adminB())).status).toBe(200);
    expect((await h.call('GET', '/v1/alerts', adminB())).status).toBe(200);
    // The other company is untouched.
    expect((await h.call('GET', '/v1/geofence-visits', adminA())).status).toBe(200);
  });

  it('changing the plan changes what its companies have, at once', async () => {
    const p = (await ok(h.call('GET', '/v1/platform/plans', platformAdmin))).items.find((x: any) => x.id === basic);
    await ok(h.call('PUT', `/v1/platform/plans/${basic}`, platformAdmin, { name: p.name, fleetLimit: p.fleetLimit, monthlyPrice: p.monthlyPrice, features: ['FUEL_SENSOR', 'ALERT_MESSAGES'], active: true }));
    expect((await h.call('GET', `/v1/vehicles/${truckB}/fuel-sensor`, adminB())).status).toBe(200);
    expect((await h.call('POST', '/v1/notification-rules', adminB(), ruleBody)).status).toBe(201);
    expect((await h.call('GET', '/v1/geofence-visits', adminB())).status).toBe(422);
    // Off the plan again: everything, as before.
    await ok(h.call('PUT', `/v1/platform/tenants/${b}/plan`, platformAdmin, { planId: null }));
    expect((await h.call('GET', '/v1/geofence-visits', adminB())).status).toBe(200);
  });
});

describe('platform health', () => {
  it('is for the platform admin only, and shows counts per company without their records', async () => {
    expect((await h.call('GET', '/v1/platform/health', adminA())).status).toBe(403);
    const r = await ok(h.call('GET', '/v1/platform/health', platformAdmin));
    expect(r.database.ok).toBe(true);
    expect(r.outbox).toHaveProperty('waiting');
    const co = r.companies.find((x: any) => x.tenantId === a);
    expect(co).toMatchObject({ name: 'Sambalpur Lines', activeVehicles: 3, trucksWithPosition: 0, trucksReporting: 0, lastPositionMinutesAgo: null, emergenciesWaiting: 0 });
    expect(Object.keys(co).sort()).toEqual(['activeVehicles', 'emergenciesWaiting', 'lastPositionMinutesAgo', 'messagesLast24h', 'name', 'oldestEmergencyMinutes', 'openAlerts', 'tenantId', 'trucksReporting', 'trucksWithPosition']);
    expect(Array.isArray(r.attention)).toBe(true);
  });

  it('counts trucks that reported in the last hour', async () => {
    const trucks = (await ok(h.call('GET', '/v1/vehicles', adminA()))).items;
    const pos = (id: string, minutesAgo: number) => ({ vehicleId: id, lat: 21.4, lng: 83.9, accuracy: 8, speed: 0, heading: null, deviceTs: new Date(Date.now() - minutesAgo * 60_000).toISOString(), receivedAt: new Date().toISOString(), source: 'DEVICE' as const, deviceId: 'd', ownerId: null });
    h.positions.set(a, [pos(trucks[0].id, 5), pos(trucks[1].id, 300)]);
    const r = await ok(h.call('GET', '/v1/platform/health', platformAdmin));
    expect(r.companies.find((x: any) => x.tenantId === a)).toMatchObject({ trucksWithPosition: 2, trucksReporting: 1, lastPositionMinutesAgo: 5 });
    expect(r.tracking).toMatchObject({ trucksReporting: 1, lastPositionMinutesAgo: 5 });
  });
});

describe('plan limits', () => {
  const adminB = () => user('pl-b', 'owner@bargarh.test', b);
  const place = (name: string) => ({ name, purpose: 'DEPOT', lat: 21.3, lng: 83.6, radiusMetres: 300, alertOnEnter: false, alertOnExit: false });
  it('a plan can cap marked places and how far back location history goes', async () => {
    const tight = await ok(h.call('POST', '/v1/platform/plans', platformAdmin, { name: 'Tight', fleetLimit: 20, monthlyPrice: 999, historyDays: 7, geofenceLimit: 1 }), 201);
    expect(tight).toMatchObject({ historyDays: 7, geofenceLimit: 1 });
    expect((await h.call('POST', '/v1/platform/plans', platformAdmin, { name: 'Bad', fleetLimit: 5, monthlyPrice: 1, historyDays: 3 })).status).toBe(400);
    await ok(h.call('PUT', `/v1/platform/tenants/${b}/plan`, platformAdmin, { planId: tight.id }));

    const first = await ok(h.call('POST', '/v1/geofences', adminB(), place('Bargarh yard')), 201);
    const second = await h.call('POST', '/v1/geofences', adminB(), place('Bargarh mill'));
    expect(second.status).toBe(422);
    expect(second.body.message).toMatch(/allows 1 marked places/);
    // Archiving one makes room; restoring it when full is refused.
    await ok(h.call('POST', `/v1/geofences/${first.id}/active`, adminB(), { active: false }));
    await ok(h.call('POST', '/v1/geofences', adminB(), place('Bargarh mill')), 201);
    expect((await h.call('POST', `/v1/geofences/${first.id}/active`, adminB(), { active: true })).status).toBe(422);

    const truck = (await ok(h.call('GET', '/v1/vehicles', adminB()))).items[0].id;
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    expect((await h.call('GET', `/v1/tracking/vehicles/${truck}/trail?from=${encodeURIComponent(ago(3))}&to=${encodeURIComponent(ago(2.5))}`, adminB())).status).toBe(200);
    const old = await h.call('GET', `/v1/tracking/vehicles/${truck}/trail?from=${encodeURIComponent(ago(10))}&to=${encodeURIComponent(ago(9.5))}`, adminB());
    expect(old.status).toBe(422);
    expect(old.body.message).toMatch(/keeps 7 days/);
    // Off the plan: no cap again.
    await ok(h.call('PUT', `/v1/platform/tenants/${b}/plan`, platformAdmin, { planId: null }));
    await ok(h.call('POST', `/v1/geofences/${first.id}/active`, adminB(), { active: true }));
    expect((await h.call('GET', `/v1/tracking/vehicles/${truck}/trail?from=${encodeURIComponent(ago(10))}&to=${encodeURIComponent(ago(9.5))}`, adminB())).status).toBe(200);
  });
});
