import { beforeAll, describe, expect, it } from 'vitest';
import { claimsFromApiGateway } from '../src/aws/claims.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
const withMfa = <T extends object>(c: T) => ({ ...c, mfa: true });
const admin = (mfa = false) => ({ ...user('m-admin', 'owner@mahanadi.test', tenant), mfa });
const accountant = (mfa = false) => ({ ...user('m-accounts', 'accounts@mahanadi.test', tenant), mfa });
const manager = () => user('m-manager', 'ops@mahanadi.test', tenant);
const driver = () => user('m-driver', 'driver@mahanadi.test', tenant);

beforeAll(async () => {
  h = await createHarness({ enforceMfa: true });
  const r = await h.call('POST', '/v1/platform/tenants', withMfa(platformAdmin), { name: 'Mahanadi Movers', slug: 'mahanadi', admin: { email: 'owner@mahanadi.test', fullName: 'Owner' } });
  expect(r.status).toBe(201);
  tenant = r.body.tenant.id;
  const roles = (await h.call('GET', '/v1/roles', admin(true))).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((x) => x.name === n)!.id;
  for (const [email, name] of [['accounts@mahanadi.test', 'ACCOUNTANT'], ['ops@mahanadi.test', 'MANAGER'], ['driver@mahanadi.test', 'DRIVER']] as const) {
    expect((await h.call('POST', '/v1/users', admin(true), { email, fullName: name, roleIds: [role(name)] })).status).toBe(201);
  }
});

describe('two-step sign-in', () => {
  it('reads the claim the Cognito trigger adds to the token', () => {
    expect(claimsFromApiGateway({ sub: 's', mfa_totp: 'true' })?.mfa).toBe(true);
    expect(claimsFromApiGateway({ sub: 's', mfa_totp: 'false' })?.mfa).toBe(false);
    expect(claimsFromApiGateway({ sub: 's' })?.mfa).toBe(false);
  });

  it('admins and accountants without it can only see that they must set it up', async () => {
    for (const who of [admin(), accountant()]) {
      const me = await h.call('GET', '/v1/me', who);
      expect(me.status).toBe(200);
      expect(me.body.mfaRequired).toBe(true);
      const res = await h.call('GET', '/v1/invoices', who);
      expect(res.status).toBe(403);
      expect(res.body.error).toBe('MFA_REQUIRED');
    }
    expect((await h.call('POST', '/v1/payments', accountant(), {})).body.error).toBe('MFA_REQUIRED');
  });

  it('with it, they work as normal', async () => {
    expect((await h.call('GET', '/v1/me', accountant(true))).body.mfaRequired).toBe(false);
    expect((await h.call('GET', '/v1/invoices', accountant(true))).status).toBe(200);
  });

  it('managers and drivers are not asked for it', async () => {
    for (const who of [manager(), driver()]) {
      expect((await h.call('GET', '/v1/me', who)).body.mfaRequired).toBe(false);
    }
    expect((await h.call('GET', '/v1/trips', manager())).status).toBe(200);
  });

  it('the platform administrator needs it too', async () => {
    expect((await h.call('GET', '/v1/platform/tenants', platformAdmin)).body.error).toBe('MFA_REQUIRED');
    expect((await h.call('GET', '/v1/platform/tenants', withMfa(platformAdmin))).status).toBe(200);
  });
});
