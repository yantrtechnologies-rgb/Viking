import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let customer: string;
const admin = () => user('qt-admin', 'owner@rourkela.test', tenant);
const manager = () => user('qt-manager', 'ops@rourkela.test', tenant);
const accountant = () => user('qt-accounts', 'accounts@rourkela.test', tenant);
const driver = () => user('qt-driver', 'driver@rourkela.test', tenant);
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const inDays = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
const quote = (extra: Record<string, unknown> = {}) =>
  ok(h.call('POST', '/v1/quotations', manager(), { customerId: customer, origin: 'Rourkela', destination: 'Paradip', goodsSummary: 'Steel coils', amount: 60000, validUntil: inDays(7), ...extra }), 201);
const get = (id: string) => ok(h.call('GET', `/v1/quotations/${id}`, manager()));

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Rourkela Roadways', slug: 'rourkela-qt', admin: { email: 'owner@rourkela.test', fullName: 'Owner' } }), 201)).tenant.id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@rourkela.test', fullName: 'Ops', roleIds: [role('MANAGER')] }), 201);
  await ok(h.call('POST', '/v1/users', admin(), { email: 'accounts@rourkela.test', fullName: 'Accounts', roleIds: [role('ACCOUNTANT')] }), 201);
  await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@rourkela.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201);
  for (const who of [manager(), accountant(), driver()]) await ok(h.call('GET', '/v1/me', who));
  customer = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Rourkela Steel', creditLimit: 100000 }), 201)).id;
});

describe('quotations', () => {
  it('numbers each quotation and follows it from sent to accepted to a booked trip', async () => {
    const q = await quote();
    expect(q).toMatchObject({ status: 'DRAFT', amount: 60000, freightSource: 'MANUAL', expired: false });
    expect(q.quoteNo).toMatch(/^QTN-\d{4}-0001$/);
    expect((await quote()).quoteNo).toMatch(/-0002$/);

    // The accountant can look but not act; drivers see nothing.
    expect((await ok(h.call('GET', '/v1/quotations', accountant()))).items).toHaveLength(2);
    expect((await h.call('POST', `/v1/quotations/${q.id}/send`, accountant(), { version: q.version })).status).toBe(403);
    expect((await h.call('GET', '/v1/quotations', driver())).status).toBe(403);

    // It cannot become a trip until the customer has said yes.
    expect((await h.call('POST', `/v1/quotations/${q.id}/convert`, manager(), { version: q.version })).status).toBe(409);
    const sent = await ok(h.call('POST', `/v1/quotations/${q.id}/send`, manager(), { version: q.version }));
    expect(sent.status).toBe('SENT');
    expect((await h.call('POST', `/v1/quotations/${q.id}/accept`, manager(), { version: q.version })).status).toBe(409);
    const accepted = await ok(h.call('POST', `/v1/quotations/${q.id}/accept`, manager(), { version: sent.version }));
    const booked = await ok(h.call('POST', `/v1/quotations/${q.id}/convert`, manager(), { version: accepted.version }), 201);
    expect(booked.quotation).toMatchObject({ status: 'CONVERTED', tripId: booked.trip.id });
    expect(booked.trip.tripNo).toMatch(/^TRP-\d{4}-0001$/);

    const trip = await ok(h.call('GET', `/v1/trips/${booked.trip.id}`, manager()));
    expect(trip).toMatchObject({ status: 'BOOKED', freightAmount: 60000, goodsSummary: 'Steel coils' });
    expect(trip.stops.map((s: any) => [s.kind, s.name])).toEqual([['PICKUP', 'Rourkela'], ['DELIVERY', 'Paradip']]);
    expect(trip.notes).toContain(q.quoteNo);
    // Only once.
    expect((await h.call('POST', `/v1/quotations/${q.id}/convert`, manager(), { version: booked.quotation.version })).status).toBe(409);
    expect((await h.call('PUT', `/v1/quotations/${q.id}`, manager(), { origin: 'Rourkela', destination: 'Paradip', amount: 1, validUntil: inDays(7), version: booked.quotation.version })).status).toBe(409);
    // The next trip booked the usual way carries on from the same numbering.
    const next = await ok(h.call('POST', '/v1/trips', manager(), { customerId: customer, freightAmount: 1000, stops: [{ kind: 'PICKUP', name: 'Angul' }, { kind: 'DELIVERY', name: 'Barbil' }] }), 201);
    expect(next.tripNo).toMatch(/-0002$/);
  });

  it('warns when a job would take the customer over their credit limit', async () => {
    // One trip of 60,000 and one of 1,000 are already in hand against a limit of 1,00,000.
    expect(await ok(h.call('GET', `/v1/customers/${customer}/credit`, accountant()))).toMatchObject({ creditLimit: 100000, outstanding: 0, unbilled: 61000, exposure: 61000, available: 39000 });
    const big = await quote({ amount: 50000 });
    expect((await get(big.id)).overCredit).toEqual({ over: true, by: 11000 });
    const small = await quote({ amount: 39000 });
    expect((await get(small.id)).overCredit).toEqual({ over: false, by: 0 });
    // It is a warning, not a block.
    const accepted = await ok(h.call('POST', `/v1/quotations/${big.id}/accept`, manager(), { version: big.version }));
    const booked = await ok(h.call('POST', `/v1/quotations/${big.id}/convert`, manager(), { version: accepted.version }), 201);
    expect(booked.overCredit).toEqual({ over: true, by: 11000 });
    expect((await h.call('GET', `/v1/customers/${customer}/credit`, driver())).status).toBe(403);
  });

  it('takes the price from the rate card, and says so when there is none', async () => {
    const none = await h.call('POST', '/v1/quotations', manager(), { customerId: customer, origin: 'Rourkela', destination: 'Vizag', validUntil: inDays(7) });
    expect(none.status).toBe(400);
    expect(none.body.message).toContain('Enter the price yourself');
    const card = await ok(h.call('POST', '/v1/rate-cards', admin(), { customerId: customer, name: 'Rourkela Steel 2026', validFrom: '2026-01-01' }), 201);
    await ok(h.call('POST', `/v1/rate-cards/${card.id}/lanes`, admin(), { lanes: [{ origin: 'Rourkela', destination: 'Vizag', basis: 'PER_TRIP', rate: 72000 }] }), 201);
    const q = await ok(h.call('POST', '/v1/quotations', manager(), { customerId: customer, origin: 'rourkela ', destination: 'Vizag', validUntil: inDays(7) }), 201);
    expect(q).toMatchObject({ amount: 72000, freightSource: 'RATE_CARD' });
    // Typing another price replaces the rate-card price.
    const edited = await ok(h.call('PUT', `/v1/quotations/${q.id}`, manager(), { origin: q.origin, destination: q.destination, amount: 70000, validUntil: inDays(10), version: q.version }));
    expect(edited).toMatchObject({ amount: 70000, freightSource: 'MANUAL', rateLaneId: null });
  });

  it('keeps declined and out-of-date quotations from going further', async () => {
    const q = await quote();
    expect((await h.call('POST', `/v1/quotations/${q.id}/decline`, manager(), { reason: '', version: q.version })).status).toBe(400);
    const declined = await ok(h.call('POST', `/v1/quotations/${q.id}/decline`, manager(), { reason: 'Gave the job to another carrier', version: q.version }));
    expect(declined).toMatchObject({ status: 'DECLINED', declineReason: 'Gave the job to another carrier' });
    expect((await h.call('POST', `/v1/quotations/${q.id}/accept`, manager(), { version: declined.version })).status).toBe(409);

    expect((await h.call('POST', '/v1/quotations', manager(), { customerId: customer, origin: 'A1', destination: 'B1', amount: 1, validUntil: inDays(-1) })).status).toBe(400);
    const old = await quote();
    await h.asSuperuser(() => h.pg.query(`update quotation set valid_until = current_date - 3 where id = $1`, [old.id]));
    expect((await get(old.id)).expired).toBe(true);
    const late = await h.call('POST', `/v1/quotations/${old.id}/accept`, manager(), { version: old.version });
    expect(late.status).toBe(409);
    expect(late.body.message).toContain('Extend the date first');
    const extended = await ok(h.call('PUT', `/v1/quotations/${old.id}`, manager(), { origin: old.origin, destination: old.destination, goodsSummary: 'Steel coils', amount: old.amount, validUntil: inDays(5), version: old.version }));
    expect(await ok(h.call('POST', `/v1/quotations/${old.id}/accept`, manager(), { version: extended.version }))).toMatchObject({ status: 'ACCEPTED', expired: false });
    expect((await h.call('GET', '/v1/quotations?status=LOST', manager())).status).toBe(400);
  });
});
