import { beforeAll, describe, expect, it } from 'vitest';
import { SIMULATED_MAPPING, type FieldMapping } from '@viking/domain';
import { openSecret } from '@viking/domain/envelope';
import { adapterFor, ProviderError, type ConnectionRecord, type FetchContext } from '../src/telematics/adapters.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let other: string;
let truck: string;
let hq: string;
const admin = () => user('t-admin', 'ops@brahmani.test', tenant);
const driver = () => user('t-driver', 'd-1.brahmani@drivers.viking.xolnet.in', tenant);
const stranger = () => user('t-other', 'ops@elsewhere.test', other);

const mapping = { identifierPath: 'reg', latPath: 'lat', lngPath: 'lng', timePath: 'at' };
const pull = { url: 'https://api.provider.example/v1/locations', authHeader: 'x-api-key' };

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
const lastEvent = (type: string) => h.published.filter((e) => e.type === type).at(-1)?.payload as Record<string, any> | undefined;

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Brahmani Carriers', slug: 'brahmani', admin: { email: 'ops@brahmani.test', fullName: 'Ops' } }), 201)).tenant.id;
  other = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Elsewhere', slug: 'elsewhere', admin: { email: 'ops@elsewhere.test', fullName: 'Ops' } }), 201)).tenant.id;
  await ok(h.call('GET', '/v1/me', stranger()));
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD09BR1001', vehicleType: '12 Wheeler' }), 201)).id;
  await ok(h.call('POST', '/v1/drivers', admin(), { fullName: 'Gopal', employeeCode: 'D-1' }), 201);
  await ok(h.call('GET', '/v1/me', driver()));
});

describe('the simulated provider as a connection', () => {
  it('needs no address, key or field mapping, and is published with its own mapping', async () => {
    const res = await ok(h.call('POST', '/v1/integrations', admin(), { name: 'Try-out positions', provider: 'SIMULATED', kind: 'SIMULATED' }), 201);
    expect(res.token).toBeNull();
    expect(res.integration.kind).toBe('SIMULATED');
    const sent = lastEvent('integration.upserted')!;
    expect(sent.provider).toBe('SIMULATED');
    expect(sent.mapping).toEqual({ ...SIMULATED_MAPPING });
    expect(sent.secretSealed).toBeNull();
    expect(sent.pullConfig).toBeNull();
  });

  it('refuses a provider that is not in the catalogue, and a real provider dressed as simulated', async () => {
    expect((await h.call('POST', '/v1/integrations', admin(), { name: 'Made up', provider: 'ACME_TRACK', kind: 'PUSH_WEBHOOK', mapping })).status).toBe(400);
    expect((await h.call('POST', '/v1/integrations', admin(), { name: 'Odd', provider: 'TATA_FLEET_EDGE', kind: 'SIMULATED' })).status).toBe(400);
    expect((await h.call('POST', '/v1/integrations', admin(), { name: 'Odd', provider: 'SIMULATED', kind: 'PUSH_WEBHOOK', mapping })).status).toBe(400);
  });
});

describe('changing, testing and removing a connection', () => {
  let id: string;
  let version: number;

  it('a new key replaces the old one and is never shown or written to the audit trail', async () => {
    const made = await ok(
      h.call('POST', '/v1/integrations', admin(), { name: 'Fleetx', provider: 'FLEETX', kind: 'PULL_API', mapping, pull, secret: 'first-key-1111' }),
      201,
    );
    id = made.integration.id;
    version = made.integration.version;
    const before = lastEvent('integration.upserted')!.secretSealed as string;
    expect(openSecret(before, h.sealPrivateKey)).toBe('first-key-1111');

    const changed = await ok(
      h.call('PUT', `/v1/integrations/${id}`, admin(), { name: 'Fleetx (new key)', mapping, pull: { ...pull, everySeconds: 300 }, secret: 'second-key-2222', version }),
    );
    expect(changed.integration.name).toBe('Fleetx (new key)');
    expect(changed.integration.pullConfig.everySeconds).toBe(300);
    expect(JSON.stringify(changed)).not.toContain('second-key');
    const after = lastEvent('integration.upserted')!;
    expect(openSecret(after.secretSealed, h.sealPrivateKey)).toBe('second-key-2222');

    const audit = await ok(h.call('GET', '/v1/audit', admin()));
    const entry = audit.items.find((a: { action: string }) => a.action === 'integration.updated');
    expect(entry).toBeTruthy();
    expect(JSON.stringify(audit)).not.toContain('second-key');
    expect(JSON.stringify(entry)).toContain('keyReplaced');
  });

  it('keeps the old key when none is given, and refuses a stale copy', async () => {
    const stale = await h.call('PUT', `/v1/integrations/${id}`, admin(), { name: 'Stale', mapping, pull, version });
    expect(stale.status).toBe(409);
    await ok(h.call('PUT', `/v1/integrations/${id}`, admin(), { name: 'Fleetx', mapping, pull, version: version + 1 }));
    expect(openSecret(lastEvent('integration.upserted')!.secretSealed, h.sealPrivateKey)).toBe('second-key-2222');
  });

  it('"Test now" is passed to the fetcher; a connection that only receives cannot be tested that way', async () => {
    await ok(h.call('POST', `/v1/integrations/${id}/test`, admin()), 202);
    expect(h.testRequests).toContain(id);
    const hook = await ok(h.call('POST', '/v1/integrations', admin(), { name: 'Vendor push', provider: 'VENDOR_PLATFORM_WEBHOOK', kind: 'PUSH_WEBHOOK', mapping }), 201);
    expect((await h.call('POST', `/v1/integrations/${hook.integration.id}/test`, admin())).status).toBe(400);
  });

  it('shows the sync log to the company that owns the connection only', async () => {
    const log = await ok(h.call('GET', `/v1/integrations/${id}/sync-log`, admin()));
    expect(log.items[0].received).toBe(2);
    expect((await h.call('GET', `/v1/integrations/${id}/sync-log`, stranger())).status).toBe(404);
    expect((await h.call('POST', `/v1/integrations/${id}/test`, stranger())).status).toBe(404);
    expect((await h.call('PUT', `/v1/integrations/${id}`, stranger(), { name: 'Theirs now', mapping, pull, version: 1 })).status).toBe(404);
    expect((await h.call('DELETE', `/v1/integrations/${id}`, stranger())).status).toBe(404);
  });

  it('says which trucks a connection is feeding and how often it has run', async () => {
    const name = (await ok(h.call('GET', '/v1/integrations', admin()))).items.find((i: any) => i.id === id).name;
    const pos = (deviceId: string) => ({ vehicleId: truck, lat: 20.5, lng: 85.8, accuracy: 8, speed: 0, heading: null, deviceTs: new Date().toISOString(), receivedAt: new Date().toISOString(), source: 'DEVICE' as const, deviceId, ownerId: null });
    // The truck's latest position came from the driver's phone: the connection is not feeding it.
    h.positions.set(tenant, [pos('phone:someone')]);
    expect((await ok(h.call('GET', `/v1/integrations/${id}/usage`, admin()))).trucks).toEqual([]);
    h.positions.set(tenant, [pos(`integration:${name}`)]);
    const u = await ok(h.call('GET', `/v1/integrations/${id}/usage`, admin()));
    expect(u.trucks).toHaveLength(1);
    expect(u.trucks[0].vehicleId).toBe(truck);
    expect(u.runsAreCalls).toBe(true);
    expect(u.last14Days).toEqual(expect.objectContaining({ runs: expect.any(Number), failed: expect.any(Number), stored: expect.any(Number) }));
    expect((await h.call('GET', `/v1/integrations/${id}/usage`, stranger())).status).toBe(404);
    h.positions.delete(tenant);
  });

  it('disconnecting removes it and tells the ingest side to stop', async () => {
    expect((await h.call('DELETE', `/v1/integrations/${id}`, admin())).status).toBe(204);
    expect(lastEvent('integration.deleted')).toMatchObject({ id, tenantId: tenant });
    const list = await ok(h.call('GET', '/v1/integrations', admin()));
    expect(list.items.some((i: { id: string }) => i.id === id)).toBe(false);
    expect((await h.call('DELETE', `/v1/integrations/${id}`, admin())).status).toBe(404);
  });
});

describe('provider adapters', () => {
  const record = (over: Partial<ConnectionRecord> = {}): ConnectionRecord => ({
    id: 'c1',
    tenantId: 't1',
    fleetOwnerId: null,
    name: 'Provider',
    provider: 'VENDOR_PLATFORM_API',
    kind: 'PULL_API',
    mapping: mapping as FieldMapping,
    pullConfig: { url: pull.url, method: 'GET', authHeader: 'x-api-key', authPrefix: '' },
    secretSealed: 'sealed',
    tokenHash: null,
    status: 'ACTIVE',
    ...over,
  });
  const ctx = (answer: () => Response | Promise<Response>, over: Partial<FetchContext> = {}): FetchContext => ({
    secret: 'the-key',
    nowMs: Date.UTC(2026, 11, 27, 6, 0, 0),
    vehicles: async () => [],
    hasRecentRealPosition: async () => false,
    fetch: (async () => answer()) as typeof fetch,
    ...over,
  });
  const failure = async (answer: () => Response | Promise<Response>) => {
    try {
      await adapterFor(record()).fetchLatest!(record(), ctx(answer));
    } catch (e) {
      return e as ProviderError;
    }
    throw new Error('expected a failure');
  };

  it('each provider gets the adapter its catalogue entry names', () => {
    expect(adapterFor({ provider: 'TATA_FLEET_EDGE', kind: 'PULL_API' }).key).toBe('GENERIC_API');
    expect(adapterFor({ provider: 'AIS140_VIA_GATEWAY', kind: 'PUSH_WEBHOOK' }).key).toBe('GENERIC_WEBHOOK');
    expect(adapterFor({ provider: 'SIMULATED', kind: 'SIMULATED' }).key).toBe('SIMULATED');
    // Connections made before the catalogue: by how they receive data.
    expect(adapterFor({ provider: 'SOMETHING_OLD', kind: 'PULL_API' }).key).toBe('GENERIC_API');
    expect(adapterFor({ kind: 'PUSH_WEBHOOK' }).key).toBe('GENERIC_WEBHOOK');
  });

  it('an adapter says what it cannot do instead of pretending', () => {
    const api = adapterFor({ provider: 'TATA_FLEET_EDGE', kind: 'PULL_API' });
    expect(api.operations).toMatchObject({ fetchLatest: true, fetchHistory: false, refreshCredentials: false, listVehicles: false });
    expect(adapterFor({ kind: 'PUSH_WEBHOOK' }).fetchLatest).toBeUndefined();
  });

  it('sends the key in the header the company named, and hands back the answer with its mapping', async () => {
    let seen: Record<string, string> = {};
    const fetcher = (async (_url: string, init: RequestInit) => {
      seen = init.headers as Record<string, string>;
      return new Response(JSON.stringify([{ reg: 'OD09BR1001', lat: 20.3, lng: 85.8, at: '2026-12-27T06:00:00Z' }]));
    }) as unknown as typeof fetch;
    const batch = await adapterFor(record()).fetchLatest!(record(), ctx(() => new Response('[]'), { fetch: fetcher }));
    expect(seen['x-api-key']).toBe('the-key');
    expect(batch.source).toBe('DEVICE');
    expect((batch.payload as unknown[]).length).toBe(1);
  });

  it('tells a refused key, a rate limit and an outage apart', async () => {
    expect(await failure(() => new Response('no', { status: 401 }))).toMatchObject({ kind: 'AUTH_FAILED' });
    expect(await failure(() => new Response('slow down', { status: 429, headers: { 'retry-after': '120' } }))).toMatchObject({ kind: 'RATE_LIMITED', retryAfter: 120 });
    expect(await failure(() => new Response('oops', { status: 503 }))).toMatchObject({ kind: 'FAILING' });
    expect(await failure(() => new Response('<html>'))).toMatchObject({ kind: 'FAILING' });
    expect(
      await failure(() => {
        throw new TypeError('fetch failed');
      }),
    ).toMatchObject({ kind: 'FAILING' });
  });

  it('never puts the key in an error message', async () => {
    const e = await failure(() => new Response('bad key the-key', { status: 403 }));
    expect(e.message).not.toContain('the-key');
  });

  it('the simulated provider invents positions only for trucks with no real tracker reporting', async () => {
    const sim = record({ provider: 'SIMULATED', kind: 'SIMULATED', pullConfig: null, secretSealed: null });
    const batch = await adapterFor(sim).fetchLatest!(
      sim,
      ctx(() => new Response('[]'), {
        vehicles: async () => [
          { registrationNo: 'OD09BR1001', vehicleId: 'v1' },
          { registrationNo: 'OD09BR2002', vehicleId: 'v2' },
        ],
        hasRecentRealPosition: async (id) => id === 'v2',
      }),
    );
    expect(batch.source).toBe('SIMULATED');
    const made = (batch.payload as { vehicles: Array<{ registrationNo: string }> }).vehicles;
    expect(made.map((v) => v.registrationNo)).toEqual(['OD09BR1001']);
  });
});

describe('location history', () => {
  it('needs its own right: a driver who can see vehicles cannot see where a truck has been', async () => {
    expect((await h.call('GET', '/v1/vehicles', driver())).status).toBe(200);
    expect((await h.call('GET', `/v1/tracking/vehicles/${truck}/trail`, driver())).status).toBe(403);
  });

  it('every look is written to the audit trail', async () => {
    await ok(h.call('GET', `/v1/tracking/vehicles/${truck}/trail`, admin()));
    const audit = await ok(h.call('GET', '/v1/audit', admin()));
    const seen = audit.items.find((a: { action: string; entityId: string }) => a.action === 'tracking.history_viewed' && a.entityId === truck);
    expect(seen).toBeTruthy();
  });

  it('another company cannot ask for it', async () => {
    expect((await h.call('GET', `/v1/tracking/vehicles/${truck}/trail`, stranger())).status).toBe(404);
  });
});

describe('the plan limit on trucks', () => {
  it('applies when an inactive truck is brought back, not only when one is added', async () => {
    const list = await ok(h.call('GET', '/v1/vehicles', admin()));
    const first = list.items.find((v: { id: string }) => v.id === truck);
    await ok(h.call('PATCH', `/v1/vehicles/${truck}`, admin(), { status: 'INACTIVE', version: first.version }));
    await h.asSuperuser(() => h.pg.query('update tenant set fleet_limit = 1 where id = $1', [tenant]));
    await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD09BR2002', vehicleType: '10 Wheeler' }), 201);

    const back = await h.call('PATCH', `/v1/vehicles/${truck}`, admin(), { status: 'AVAILABLE', version: first.version + 1 });
    expect(back.status, JSON.stringify(back.body)).toBe(422);
    expect(back.body.error).toBe('LIMIT_REACHED');

    await h.asSuperuser(() => h.pg.query('update tenant set fleet_limit = 2 where id = $1', [tenant]));
    await ok(h.call('PATCH', `/v1/vehicles/${truck}`, admin(), { status: 'AVAILABLE', version: first.version + 1 }));
  });
});
