import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let hq: string;
let truck: string;
const admin = () => user('ib-admin', 'owner@kalinga.test', tenant);
const accountant = () => user('ib-accounts', 'accounts@kalinga.test', tenant);
const driver = () => user('ib-driver', 'driver@kalinga.test', tenant);
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const inDays = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
const group = (inbox: any, key: string) => inbox.groups.find((g: any) => g.key === key);

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Kalinga Freight', slug: 'kalinga', admin: { email: 'owner@kalinga.test', fullName: 'Owner' } }), 201)).tenant.id;
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'accounts@kalinga.test', fullName: 'Accounts', roleIds: [role('ACCOUNTANT')] }), 201);
  await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@kalinga.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201);
  for (const who of [accountant(), driver()]) await ok(h.call('GET', '/v1/me', who));
  truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD02K4455', vehicleType: 'Truck' }), 201)).id;
});

describe('approvals inbox', () => {
  it('starts empty', async () => {
    const inbox = await ok(h.call('GET', '/v1/inbox', admin()));
    expect(inbox).toEqual({ total: 0, groups: [] });
  });

  it('lists costs to approve, but never your own', async () => {
    await ok(h.call('POST', '/v1/expenses', admin(), { idempotencyKey: randomUUID(), vehicleId: truck, category: 'REPAIR', amount: 3200, incurredAt: new Date().toISOString(), description: 'Radiator hose' }), 201);
    await ok(h.call('POST', '/v1/expenses', admin(), { idempotencyKey: randomUUID(), vehicleId: truck, category: 'PARKING', amount: 300, incurredAt: new Date().toISOString() }), 201);

    // The owner recorded both, so they are not asked to approve them.
    expect(group(await ok(h.call('GET', '/v1/inbox', admin())), 'costs')).toBeUndefined();

    const theirs = await ok(h.call('GET', '/v1/inbox', accountant()));
    const costs = group(theirs, 'costs');
    expect(costs.count).toBe(2);
    expect(costs.amount).toBe(3500);
    expect(costs.items[0].title).toBe('Repair, OD02K4455');
    expect(costs.items[0].detail).toBe('Radiator hose');

    // Once decided, it leaves the inbox.
    await ok(h.call('POST', `/v1/expenses/${costs.items[0].id}/decision`, accountant(), { decision: 'APPROVED', version: 1 }));
    expect(group(await ok(h.call('GET', '/v1/inbox', accountant())), 'costs').count).toBe(1);
  });

  it('warns about truck papers running out, only the latest of each kind', async () => {
    await ok(h.call('POST', `/v1/vehicles/${truck}/documents`, admin(), { docType: 'INSURANCE', validTo: inDays(5) }), 201);
    await ok(h.call('POST', `/v1/vehicles/${truck}/documents`, admin(), { docType: 'PUC', validTo: inDays(-2) }), 201);
    await ok(h.call('POST', `/v1/vehicles/${truck}/documents`, admin(), { docType: 'PUC', validTo: inDays(180) }), 201);
    await ok(h.call('POST', `/v1/vehicles/${truck}/documents`, admin(), { docType: 'FITNESS', validTo: inDays(90) }), 201);

    const fleet = group(await ok(h.call('GET', '/v1/inbox', admin())), 'fleet');
    expect(fleet.items.map((i: any) => i.title)).toEqual(['Insurance, OD02K4455']);
    expect(fleet.items[0].detail).toBe(`Runs out ${inDays(5)}`);
    // The accountant cannot change trucks, so is not asked to.
    expect(group(await ok(h.call('GET', '/v1/inbox', accountant())), 'fleet')).toBeUndefined();
  });

  it('shows drivers nothing, and needs a sign-in', async () => {
    expect(await ok(h.call('GET', '/v1/inbox', driver()))).toEqual({ total: 0, groups: [] });
    expect((await h.call('GET', '/v1/inbox', undefined as any)).status).toBe(401);
  });

  it('adds up the total across groups', async () => {
    const inbox = await ok(h.call('GET', '/v1/inbox', admin()));
    expect(inbox.total).toBe(inbox.groups.reduce((s: number, g: any) => s + g.count, 0));
  });
});
