/**
 * Spec §10 acceptance items not covered elsewhere: live-map subscription rules, signed-link
 * expiry and scope, and no duplicate postings when a client retries at the same moment.
 */
import { S3Client } from '@aws-sdk/client-s3';
import { beforeAll, describe, expect, it } from 'vitest';
import { DOWNLOAD_LINK_SECONDS, UPLOAD_LINK_SECONDS, s3EvidenceStore } from '../src/aws/evidenceStore.js';
import { onceOnly } from '../src/http.js';
import { liveViewer, visibleTo } from '../src/live.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let other: string;
let ownerId: string;
let customerId: string;
const admin = () => user('p6-admin', 'owner@utkal.test', tenant);
const driver = () => user('p6-driver', 'driver@utkal.test', tenant);
const accounts = () => user('p6-accounts', 'accounts@utkal.test', tenant);
const vendor = () => user('p6-vendor', 'fleet@sahu.test', tenant);
const outsider = () => user('p6-outsider', 'owner@other.test', other);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Utkal Transport', slug: 'utkal', admin: { email: 'owner@utkal.test', fullName: 'Owner' } }), 201)).tenant.id;
  other = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Other Haulage', slug: 'other', admin: { email: 'owner@other.test', fullName: 'Other' } }), 201)).tenant.id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@utkal.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201);
  await ok(h.call('POST', '/v1/users', admin(), { email: 'accounts@utkal.test', fullName: 'Accounts', roleIds: [role('ACCOUNTANT')] }), 201);
  ownerId = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Sahu Carriers', ownerType: 'INDIVIDUAL', pan: 'ABCPS1234E', phone: '9437555555' }), 201)).id;
  await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/users`, admin(), { email: 'fleet@sahu.test', fullName: 'Sahu' }), 201);
  for (const who of [admin(), driver(), accounts(), vendor(), outsider()]) await ok(h.call('GET', '/v1/me', who));
  customerId = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Paradip Steel', paymentTermsDays: 30 }), 201)).id;
});

describe('live map subscriptions', () => {
  it('admits signed-in users of the company who may view vehicles', async () => {
    const a = await liveViewer(h.db, tenant, 'p6-admin');
    expect(a).toMatchObject({ fleetOwnerId: null });
    expect((await liveViewer(h.db, tenant, 'p6-vendor'))?.fleetOwnerId).toBe(ownerId);
  });

  it('refuses unknown users, users of another company and people without vehicle access', async () => {
    expect(await liveViewer(h.db, tenant, undefined)).toBeNull();
    expect(await liveViewer(h.db, tenant, 'nobody')).toBeNull();
    // A valid user of one company presenting another company's id in a forged token.
    expect(await liveViewer(h.db, tenant, 'p6-outsider')).toBeNull();
    expect(await liveViewer(h.db, other, 'p6-admin')).toBeNull();
    const perms = (await ok(h.call('GET', '/v1/me', accounts()))).permissions as string[];
    expect(await liveViewer(h.db, tenant, 'p6-accounts')).toEqual(perms.includes('vehicle:read') ? expect.anything() : null);
  });

  it('drops disabled users and suspended companies', async () => {
    const users = (await ok(h.call('GET', '/v1/users', admin()))).items as Array<{ id: string; email: string }>;
    const d = users.find((u) => u.email === 'driver@utkal.test')!;
    const before = await liveViewer(h.db, tenant, 'p6-driver');
    await ok(h.call('PATCH', `/v1/users/${d.id}/status`, admin(), { status: 'DISABLED' }), 204);
    expect(await liveViewer(h.db, tenant, 'p6-driver')).toBeNull();
    await ok(h.call('PATCH', `/v1/users/${d.id}/status`, admin(), { status: 'ACTIVE' }), 204);
    expect(await liveViewer(h.db, tenant, 'p6-driver')).toEqual(before);

    await ok(h.call('PATCH', `/v1/platform/tenants/${other}/status`, platformAdmin, { status: 'SUSPENDED' }));
    expect(await liveViewer(h.db, other, 'p6-outsider')).toBeNull();
    await ok(h.call('PATCH', `/v1/platform/tenants/${other}/status`, platformAdmin, { status: 'ACTIVE' }));
    expect(await liveViewer(h.db, other, 'p6-outsider')).not.toBeNull();
  });

  it('cuts screens that are already open when access is taken away', async () => {
    const users = (await ok(h.call('GET', '/v1/users', admin()))).items as Array<{ id: string; email: string }>;
    const d = users.find((u) => u.email === 'driver@utkal.test')!;
    const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
    h.droppedLive.length = 0;

    await ok(h.call('PATCH', `/v1/users/${d.id}/status`, admin(), { status: 'DISABLED' }), 204);
    expect(h.droppedLive).toEqual([{ tenantId: tenant, userId: d.id }]);
    await ok(h.call('PATCH', `/v1/users/${d.id}/status`, admin(), { status: 'ACTIVE' }), 204);
    expect(h.droppedLive).toHaveLength(1); // switching someone back on cuts nothing

    await ok(h.call('PUT', `/v1/users/${d.id}/roles`, admin(), { roleIds: [roles.find((r) => r.name === 'DRIVER')!.id] }), 204);
    expect(h.droppedLive[1]).toEqual({ tenantId: tenant, userId: d.id });

    await ok(h.call('PATCH', `/v1/platform/tenants/${other}/status`, platformAdmin, { status: 'SUSPENDED' }));
    expect(h.droppedLive[2]).toEqual({ tenantId: other, userId: undefined });
    await ok(h.call('PATCH', `/v1/platform/tenants/${other}/status`, platformAdmin, { status: 'ACTIVE' }));
    expect(h.droppedLive).toHaveLength(3);
  });

  it('sends fleet owners only their own trucks', () => {
    const states = [
      { vehicleId: 'own-1', ownerId },
      { vehicleId: 'company-1', ownerId: null },
      { vehicleId: 'someone-else', ownerId: 'f0000000-0000-4000-8000-000000000000' },
    ];
    expect(visibleTo({ fleetOwnerId: ownerId }, states).map((s) => s.vehicleId)).toEqual(['own-1']);
    expect(visibleTo({ fleetOwnerId: null }, states)).toHaveLength(3);
  });
});

describe('signed links for evidence files', () => {
  const s3 = new S3Client({ region: 'ap-south-1', credentials: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'test-only-not-a-real-key' } });
  const store = s3EvidenceStore('viking-evidence-test', s3);
  const key = `tenants/${'1'.repeat(8)}-0000-4000-8000-000000000000/trips/t1/pod/photo.jpg`;

  it('expire quickly: 15 minutes to upload, 5 to view', async () => {
    const up = new URL(await store.uploadUrl(key, 'image/jpeg', 120_000));
    const down = new URL(await store.downloadUrl(key));
    expect(Number(up.searchParams.get('X-Amz-Expires'))).toBe(UPLOAD_LINK_SECONDS);
    expect(Number(down.searchParams.get('X-Amz-Expires'))).toBe(DOWNLOAD_LINK_SECONDS);
    expect(UPLOAD_LINK_SECONDS).toBeLessThanOrEqual(900);
    expect(DOWNLOAD_LINK_SECONDS).toBeLessThanOrEqual(300);
  });

  it('name one file in one bucket, and bind uploads to the declared type and size', async () => {
    const up = new URL(await store.uploadUrl(key, 'image/jpeg', 120_000));
    expect(up.hostname).toBe('viking-evidence-test.s3.ap-south-1.amazonaws.com');
    expect(decodeURIComponent(up.pathname)).toBe(`/${key}`);
    const signed = up.searchParams.get('X-Amz-SignedHeaders')!.split(';');
    expect(signed).toEqual(expect.arrayContaining(['host', 'content-length', 'content-type']));
    expect(up.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('are only handed out for files of the caller\'s company and trips', async () => {
    const tripless = await h.call('GET', '/v1/evidence/00000000-0000-4000-8000-000000000000/url', admin());
    expect(tripless.status).toBe(404);
    // Keys are generated by the server under the company's own prefix (see cargo.ts); the
    // cross-company suite in security.test.ts checks another company's evidence ids get 404.
  });
});

describe('repeat submissions', () => {
  it('ten identical payments sent at once record one receipt', async () => {
    const body = { idempotencyKey: `burst-${Date.now()}`, customerId, receivedOn: new Date().toISOString().slice(0, 10), mode: 'NEFT', reference: 'UTR-BURST', amount: 15000, tdsAmount: 0 };
    const results = await Promise.all(Array.from({ length: 10 }, () => h.call('POST', '/v1/payments', { ...accounts(), mfa: true }, body)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 201]);
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    const all = (await ok(h.call('GET', `/v1/payments?customerId=${customerId}`, accounts()))).items as Array<{ reference: string }>;
    expect(all.filter((p) => p.reference === 'UTR-BURST')).toHaveLength(1);
  });

  it('a retry that loses the race to its twin gets the saved record, not an error', async () => {
    let calls = 0;
    const result = await onceOnly(async () => {
      calls++;
      if (calls === 1) throw Object.assign(new Error('duplicate key'), { cause: { code: '23505' } });
      return 'replayed';
    });
    expect(result).toBe('replayed');
    expect(calls).toBe(2);
    await expect(onceOnly(async () => Promise.reject(Object.assign(new Error('x'), { code: '23503' })))).rejects.toThrow('x');
  });
});
