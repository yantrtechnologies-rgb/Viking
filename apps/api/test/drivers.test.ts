import { beforeAll, describe, expect, it } from 'vitest';
import { isWeakPin, MFA_PERMISSIONS } from '@viking/domain';
import { verifyPin } from '../src/pin.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
const admin = () => user('drv-admin', 'owner@utkal.test', tenant);
const LOGIN = 'd-0042.utkal-roadways@drivers.viking.xolnet.in';
const driver = () => user('drv-ramesh', LOGIN, tenant);

beforeAll(async () => {
  h = await createHarness();
  const r = await h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Utkal Roadways', slug: 'utkal-roadways', admin: { email: 'owner@utkal.test', fullName: 'Owner' } });
  expect(r.status).toBe(201);
  tenant = r.body.tenant.id;
});

describe('driver logins', () => {
  let driverId: string;

  it('the office adds a driver and sees the PIN once; only its hash is stored', async () => {
    const r = await h.call('POST', '/v1/drivers', admin(), { fullName: 'Ramesh Sahu', employeeCode: 'D-0042', phone: '9437012345' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ fullName: 'Ramesh Sahu', employeeCode: 'D-0042', companyCode: 'utkal-roadways' });
    expect(r.body.pin).toMatch(/^[0-9]{6}$/);
    expect(isWeakPin(r.body.pin)).toBe(false);
    driverId = r.body.id;

    const stored = h.pins.get(LOGIN)!;
    expect(stored).toMatch(/^scrypt\$/);
    expect(stored).not.toContain(r.body.pin);
    expect(await verifyPin(r.body.pin, stored)).toBe(true);
    expect(await verifyPin('000000', stored)).toBe(false);

    const ev = h.published.filter((e) => e.type === 'driver.created').at(-1);
    expect(ev?.payload).toEqual({ userId: driverId, email: LOGIN, fullName: 'Ramesh Sahu', tenantId: tenant });
    expect(JSON.stringify(h.published)).not.toContain(r.body.pin);

    const list = await h.call('GET', '/v1/drivers', admin());
    expect(list.body.items).toEqual([expect.objectContaining({ id: driverId, employeeCode: 'D-0042', role: 'DRIVER', status: 'INVITED' })]);
  });

  it('refuses a second driver with the same Employee ID, in any letter case', async () => {
    const r = await h.call('POST', '/v1/drivers', admin(), { fullName: 'Someone Else', employeeCode: 'd-0042' });
    expect(r.status).toBe(409);
  });

  it('the driver signs in, sees their profile without an email, and cannot manage people', async () => {
    const me = await h.call('GET', '/v1/me', driver());
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ fullName: 'Ramesh Sahu', employeeCode: 'D-0042', companyCode: 'utkal-roadways', email: null, mfaRequired: false });
    expect(me.body.permissions).toContain('trip:progress');
    expect((await h.call('POST', '/v1/drivers', driver(), { fullName: 'X', employeeCode: 'D-9' })).status).toBe(403);
    expect((await h.call('POST', `/v1/drivers/${driverId}/pin`, driver())).status).toBe(403);
  });

  it('a new PIN replaces the old one; drivers are not sent email invitations', async () => {
    const old = h.pins.get(LOGIN);
    const r = await h.call('POST', `/v1/drivers/${driverId}/pin`, admin());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ employeeCode: 'D-0042', companyCode: 'utkal-roadways' });
    expect(h.pins.get(LOGIN)).not.toBe(old);
    expect(await verifyPin(r.body.pin, h.pins.get(LOGIN)!)).toBe(true);

    expect((await h.call('POST', `/v1/users/${driverId}/invite`, admin())).status).toBe(409);
    const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
    const viaEmail = await h.call('POST', '/v1/users', admin(), { email: 'x.utkal-roadways@drivers.viking.xolnet.in', fullName: 'X', roleIds: [roles.find((x) => x.name === 'DRIVER')!.id] });
    expect(viaEmail.status).toBe(400);
  });

  it('a switched-off driver gets no new PIN', async () => {
    expect((await h.call('PATCH', `/v1/users/${driverId}/status`, admin(), { status: 'DISABLED' })).status).toBe(204);
    expect((await h.call('POST', `/v1/drivers/${driverId}/pin`, admin())).status).toBe(409);
    expect((await h.call('GET', '/v1/me', driver())).status).toBe(403);
  });

  it('refuses PIN logins for a role that handles money or users', async () => {
    const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string; permissions: string[] }>;
    const helper = roles.find((x) => x.name === 'HELPER')!;
    expect((await h.call('PUT', `/v1/roles/${helper.id}/permissions`, admin(), { permissions: [...helper.permissions, MFA_PERMISSIONS[0]] })).status).toBe(204);
    const r = await h.call('POST', '/v1/drivers', admin(), { fullName: 'Helper One', employeeCode: 'H-1', crewRole: 'HELPER' });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/two-step sign-in/);
  });
});

describe('roles for PIN logins', () => {
  it('a driver cannot be given a role that handles money or users', async () => {
    const r = await h.call('POST', '/v1/drivers', admin(), { fullName: 'Suresh Nayak', employeeCode: 'D-0050' });
    expect(r.status).toBe(201);
    const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
    const byName = (n: string) => roles.find((x) => x.name === n)!.id;
    expect((await h.call('PUT', `/v1/users/${r.body.id}/roles`, admin(), { roleIds: [byName('COMPANY_ADMIN')] })).status).toBe(400);
    expect((await h.call('PUT', `/v1/users/${r.body.id}/roles`, admin(), { roleIds: [byName('DRIVER')] })).status).toBe(204);
  });
});
