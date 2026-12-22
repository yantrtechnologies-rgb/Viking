import { beforeAll, describe, expect, it } from 'vitest';
import { pickLane, placeKey, priceLane } from '@viking/domain';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let custA: string;
let custB: string;
let ownerId: string;
const admin = () => user('r-admin', 'ops@jagannath.test', tenant);
const manager = () => user('r-manager', 'manager@jagannath.test', tenant);
const vendor = () => user('r-vendor', 'owner@rout.test', tenant);

const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

const trip = (customerId: string, stops: Array<[string, string]>, extra: object = {}) =>
  ok(h.call('POST', '/v1/trips', admin(), { customerId, stops: stops.map(([kind, name]) => ({ kind, name })), ...extra }), 201);
const quote = (body: object) => ok(h.call('POST', '/v1/rates/quote', admin(), body));

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Jagannath Roadways', slug: 'jagannath', admin: { email: 'ops@jagannath.test', fullName: 'Ops' } }), 201)).tenant.id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'manager@jagannath.test', fullName: 'Manager', roleIds: [roles.find((r) => r.name === 'MANAGER')!.id] }), 201);
  ownerId = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Rout Trucks', phone: '9437777777' }), 201)).id;
  await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/users`, admin(), { email: 'owner@rout.test', fullName: 'Rout' }), 201);
  for (const who of [manager(), vendor()]) await ok(h.call('GET', '/v1/me', who));
  custA = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Odisha Alloys' }), 201)).id;
  custB = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Bengal Paper Mills' }), 201)).id;
});

describe('rate rules', () => {
  it('treats spellings of a place alike', () => {
    expect(placeKey(' KOLKATA. ')).toBe('kolkata');
    expect(placeKey('Bhubaneswar-Cuttack')).toBe('bhubaneswar cuttack');
  });

  it('prices per trip, per tonne and per km, with minimums and extra drops', () => {
    expect(priceLane({ basis: 'PER_TRIP', rate: 40000, minCharge: null, distanceKm: null, extraStopCharge: 1500 }, { deliveries: 3 })).toMatchObject({ amount: 43000 });
    expect(priceLane({ basis: 'PER_TONNE', rate: 2200, minCharge: null, distanceKm: null, extraStopCharge: null }, {})).toEqual({ missing: 'the weight of the goods' });
    expect(priceLane({ basis: 'PER_TONNE', rate: 2200.5, minCharge: null, distanceKm: null, extraStopCharge: null }, { weightKg: 18250 })).toMatchObject({ amount: 40159.13 });
    const minimum = priceLane({ basis: 'PER_TONNE', rate: 2200, minCharge: 30000, distanceKm: null, extraStopCharge: null }, { weightKg: 10000 });
    expect(minimum).toMatchObject({ amount: 30000 });
    expect((minimum as any).lines).toHaveLength(2);
    expect(priceLane({ basis: 'PER_KM', rate: 55, minCharge: null, distanceKm: 520, extraStopCharge: null }, {})).toMatchObject({ amount: 28600 });
  });

  it('prefers the customer’s own card, then the lane for the truck type', () => {
    const lanes = [
      { id: 'std-any', customerId: null, vehicleType: null, validFrom: '2026-04-01' },
      { id: 'std-14', customerId: null, vehicleType: '14 Wheeler', validFrom: '2026-04-01' },
      { id: 'a-any', customerId: 'a', vehicleType: null, validFrom: '2026-04-01' },
    ];
    expect(pickLane(lanes, { customerId: 'a', vehicleType: '14 wheeler' })!.id).toBe('a-any');
    expect(pickLane(lanes, { customerId: 'b', vehicleType: '14 wheeler' })!.id).toBe('std-14');
    expect(pickLane(lanes, { customerId: 'b' })!.id).toBe('std-any');
    expect(pickLane([lanes[1]!], { customerId: 'b' })).toBeNull();
  });
});

describe('rate cards', () => {
  let standard: any;
  let alloys: any;

  it('only the office manages rates; fleet owners cannot see them', async () => {
    standard = await ok(h.call('POST', '/v1/rate-cards', manager(), { name: 'Standard rates 2026', validFrom: '2026-04-01' }), 201);
    expect((await h.call('GET', '/v1/rate-cards', vendor())).status).toBe(403);
    expect((await h.call('GET', `/v1/rate-cards/${standard.id}`, vendor())).status).toBe(403);
  });

  it('adds lanes; refuses a second price for the same lane and truck type', async () => {
    await ok(h.call('POST', `/v1/rate-cards/${standard.id}/lanes`, manager(), {
      lanes: [
        { origin: 'Puri', destination: 'Kolkata', basis: 'PER_TRIP', rate: 40000, extraStopCharge: 1500 },
        { origin: 'Puri', destination: 'Kolkata', vehicleType: '14 Wheeler', basis: 'PER_TRIP', rate: 52000 },
      ],
    }), 201);
    const dup = await h.call('POST', `/v1/rate-cards/${standard.id}/lanes`, manager(), { lanes: [{ origin: 'PURI', destination: 'kolkata.', basis: 'PER_TRIP', rate: 41000 }] });
    expect(dup.status).toBe(409);
    const noKm = await h.call('POST', `/v1/rate-cards/${standard.id}/lanes`, manager(), { lanes: [{ origin: 'Cuttack', destination: 'Raipur', basis: 'PER_KM', rate: 55 }] });
    expect(noKm.status).toBe(400);
    alloys = await ok(h.call('POST', '/v1/rate-cards', admin(), { customerId: custA, name: 'Odisha Alloys contract', validFrom: '2026-04-01', validTo: '2027-03-31' }), 201);
    await ok(h.call('POST', `/v1/rate-cards/${alloys.id}/lanes`, admin(), {
      lanes: [
        { origin: 'Puri', destination: 'Kolkata', basis: 'PER_TONNE', rate: 2200, minCharge: 30000 },
        { origin: 'Bhubaneswar', destination: 'Raipur', basis: 'PER_KM', rate: 55, distanceKm: 520 },
      ],
    }), 201);
    const detail = await ok(h.call('GET', `/v1/rate-cards/${alloys.id}`, admin()));
    expect(detail.customerName).toBe('Odisha Alloys');
    expect(detail.lanes).toHaveLength(2);
  });

  it('quotes from the right card', async () => {
    expect(await quote({ customerId: custB, origin: 'puri', destination: 'Kolkata' })).toMatchObject({ found: true, quote: { amount: 40000 } });
    expect(await quote({ customerId: custB, origin: 'Puri', destination: 'Kolkata', vehicleType: '14 wheeler' })).toMatchObject({ quote: { amount: 52000 } });
    expect(await quote({ customerId: custA, origin: 'Puri', destination: 'Kolkata' })).toMatchObject({ found: true, missing: 'the weight of the goods' });
    expect(await quote({ customerId: custA, origin: 'Puri', destination: 'Kolkata', weightKg: 20000 })).toMatchObject({ quote: { amount: 44000 } });
    expect(await quote({ customerId: custB, origin: 'Bhubaneswar', destination: 'Raipur' })).toMatchObject({ found: false });
    expect(await quote({ customerId: custA, origin: 'Bhubaneswar', destination: 'Raipur', date: '2027-04-01' })).toMatchObject({ found: false });
  });

  it('prices a new trip from the rate card when no freight is entered', async () => {
    const t = await trip(custB, [['PICKUP', 'Puri'], ['DELIVERY', 'Howrah'], ['DELIVERY', 'KOLKATA']]);
    expect(t.freightAmount).toBe(41500);
    expect(t.freightSource).toBe('RATE_CARD');
    expect(t.freightDetail.cardName).toBe('Standard rates 2026');
    const manual = await trip(custB, [['PICKUP', 'Puri'], ['DELIVERY', 'Kolkata']], { freightAmount: 39000 });
    expect(manual.freightAmount).toBe(39000);
    expect(manual.freightSource).toBe('MANUAL');
  });

  it('re-prices a trip once its goods are weighed; fleet owners never see the workings', async () => {
    const t = await trip(custA, [['PICKUP', 'Puri'], ['DELIVERY', 'Kolkata']]);
    expect(t.freightAmount).toBeNull();
    const early = await h.call('POST', `/v1/trips/${t.id}/price`, admin(), { version: t.version });
    expect(early.status).toBe(400);
    expect(early.body.message).toMatch(/weight/);
    await ok(h.call('POST', `/v1/trips/${t.id}/items`, admin(), { items: [{ description: 'Ferro chrome', quantity: 25, uom: 'MT', weightKg: 25000 }] }), 201);
    const current = (await h.call('GET', `/v1/trips/${t.id}`, admin())).body;
    const priced = await ok(h.call('POST', `/v1/trips/${t.id}/price`, admin(), { version: current.version }));
    expect(priced.freightAmount).toBe(55000);
    expect(priced.freightDetail.lines[0].label).toMatch(/25 t at ₹2200/);
    expect((await h.call('POST', `/v1/trips/${t.id}/price`, vendor(), { version: priced.version })).status).toBe(403);
  });

  it('an archived card no longer prices trips', async () => {
    const card = (await ok(h.call('GET', `/v1/rate-cards/${standard.id}`, admin())));
    await ok(h.call('PATCH', `/v1/rate-cards/${standard.id}`, admin(), { status: 'ARCHIVED', version: card.version }));
    expect(await quote({ customerId: custB, origin: 'Puri', destination: 'Kolkata' })).toMatchObject({ found: false });
    const t = await trip(custB, [['PICKUP', 'Puri'], ['DELIVERY', 'Kolkata']]);
    expect(t.freightAmount).toBeNull();
  });
});

describe('importing lanes from a spreadsheet', () => {
  it('adds new lanes and changes the price of lanes already on the card, in one go', async () => {
    const card = await ok(h.call('POST', '/v1/rate-cards', manager(), { name: 'Imported rates', validFrom: '2026-04-01' }), 201);
    const url = `/v1/rate-cards/${card.id}/lanes/import`;
    expect(await ok(h.call('POST', url, manager(), {
      lanes: [
        { origin: 'Paradip', destination: 'Raipur', basis: 'PER_TONNE', rate: 1850 },
        { origin: 'Angul', destination: 'Haldia', basis: 'PER_KM', rate: 62, distanceKm: 410 },
      ],
    }), 201)).toEqual({ added: 2, updated: 0 });
    // The same file again with a new price, spelt differently, plus one new lane.
    expect(await ok(h.call('POST', url, manager(), {
      lanes: [
        { origin: 'PARADIP', destination: 'raipur.', basis: 'PER_TONNE', rate: 1900, minCharge: 40000 },
        { origin: 'Angul', destination: 'Haldia', vehicleType: '14 Wheeler', basis: 'PER_TRIP', rate: 30000 },
      ],
    }), 201)).toEqual({ added: 1, updated: 1 });
    const detail = await ok(h.call('GET', `/v1/rate-cards/${card.id}`, manager()));
    expect(detail.lanes).toHaveLength(3);
    expect(detail.lanes.find((l: any) => l.origin === 'PARADIP')).toMatchObject({ rate: 1900, minCharge: 40000 });
    // Nothing is saved when a row is wrong, or the same lane is listed twice.
    expect((await h.call('POST', url, manager(), { lanes: [{ origin: 'Puri', destination: 'Cuttack', basis: 'PER_TRIP', rate: 9000 }, { origin: 'Puri', destination: 'Raipur', basis: 'PER_KM', rate: 50 }] })).status).toBe(400);
    expect((await h.call('POST', url, manager(), { lanes: [{ origin: 'Puri', destination: 'Cuttack', basis: 'PER_TRIP', rate: 9000 }, { origin: 'puri', destination: 'CUTTACK', basis: 'PER_TRIP', rate: 9500 }] })).status).toBe(400);
    expect((await ok(h.call('GET', `/v1/rate-cards/${card.id}`, manager()))).lanes).toHaveLength(3);
    expect((await h.call('POST', url, vendor(), { lanes: [{ origin: 'Puri', destination: 'Cuttack', basis: 'PER_TRIP', rate: 1 }] })).status).toBe(403);
  });
});
