import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
const admin = () => user('inv-admin', 'owner@kalinga.test', tenant);
const ops = () => user('inv-ops', 'ops@kalinga.test', tenant);

beforeAll(async () => {
  h = await createHarness();
  const r = await h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Kalinga Freight', slug: 'kalinga', admin: { email: 'owner@kalinga.test', fullName: 'Owner' } });
  expect(r.status).toBe(201);
  tenant = r.body.tenant.id;
});

const resends = () => h.published.filter((e) => e.type === 'user.reinvited');

describe('resending invitations', () => {
  it('the platform resends to company admins who have not signed in, and to nobody once they have', async () => {
    const r = await h.call('POST', `/v1/platform/tenants/${tenant}/resend-invitations`, platformAdmin);
    expect(r.status).toBe(200);
    expect(r.body.sent).toEqual(['owner@kalinga.test']);
    expect(resends().at(-1)?.payload).toMatchObject({ email: 'owner@kalinga.test', tenantId: tenant });

    await h.call('GET', '/v1/me', admin()); // first sign-in
    const again = await h.call('POST', `/v1/platform/tenants/${tenant}/resend-invitations`, platformAdmin);
    expect(again.body.sent).toEqual([]);
    expect((await h.call('POST', '/v1/platform/tenants/00000000-0000-4000-8000-000000000000/resend-invitations', platformAdmin)).status).toBe(404);
    expect((await h.call('POST', `/v1/platform/tenants/${tenant}/resend-invitations`, admin())).status).toBe(403);
  });

  it('a company admin resends to someone who has not signed in yet', async () => {
    const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
    const invited = await h.call('POST', '/v1/users', admin(), { email: 'ops@kalinga.test', fullName: 'Ops', roleIds: [roles.find((x) => x.name === 'MANAGER')!.id] });
    expect(invited.status).toBe(201);
    const before = resends().length;
    expect((await h.call('POST', `/v1/users/${invited.body.id}/invite`, admin())).status).toBe(202);
    expect(resends()).toHaveLength(before + 1);
    expect(resends().at(-1)?.payload).toMatchObject({ email: 'ops@kalinga.test' });

    await h.call('GET', '/v1/me', ops());
    const late = await h.call('POST', `/v1/users/${invited.body.id}/invite`, admin());
    expect(late.status).toBe(409);
    expect((await h.call('POST', `/v1/users/${invited.body.id}/invite`, ops())).status).toBe(403);
  });
});
