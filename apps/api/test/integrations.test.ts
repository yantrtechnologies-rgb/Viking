import { beforeAll, describe, expect, it } from 'vitest';
import { applyMapping, integrationSchema } from '@viking/domain';
import { openSecret } from '@viking/domain/envelope';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let ownerA: string;
let ownerB: string;
const admin = () => user('i-admin', 'ops@konark.test', tenant);
const vendorA = () => user('i-vendor', 'owner@a.test', tenant);

// Shaped like a typical OEM / vendor location API response; field names are examples.
const tataLike = {
  status: 'ok',
  data: {
    vehicles: [
      { vehicleNumber: 'OD 02 TT 1001', location: { latitude: 20.29, longitude: 85.82 }, gpsTime: '2026-12-22T09:00:00Z', speedKmph: 46, ignition: 'ON' },
      { vehicleNumber: 'OD-02-TT-2002', location: { latitude: 21.49, longitude: 86.93 }, gpsTime: '2026-12-22T09:00:05Z', speedKmph: 0, ignition: 'OFF' },
      { vehicleNumber: 'MH12ZZ9999', location: { latitude: 19.07, longitude: 72.87 }, gpsTime: '2026-12-22T09:00:07Z' },
      { vehicleNumber: 'OD02TT3003', location: {}, gpsTime: '2026-12-22T09:00:09Z' },
    ],
  },
};
const tataMapping = {
  itemsPath: 'data.vehicles',
  identifierPath: 'vehicleNumber',
  identifierType: 'REGISTRATION' as const,
  latPath: 'location.latitude',
  lngPath: 'location.longitude',
  timePath: 'gpsTime',
  timeFormat: 'ISO' as const,
  speedPath: 'speedKmph',
  speedUnit: 'KMH' as const,
  ignitionPath: 'ignition',
};

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Konark Logistics', slug: 'konark', admin: { email: 'ops@konark.test', fullName: 'Ops' } }), 201)).tenant.id;
  const hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  ownerA = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Owner A', phone: '9000000001' }), 201)).id;
  ownerB = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Owner B', phone: '9000000002' }), 201)).id;
  await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD02TT1001', vehicleType: 'Tata Signa', ownership: 'LEASED', ownerId: ownerA, chassisNo: 'MAT123456789' }), 201);
  await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD02TT2002', vehicleType: 'Tata Prima', ownership: 'LEASED', ownerId: ownerB }), 201);
  await ok(h.call('POST', `/v1/fleet-owners/${ownerA}/users`, admin(), { email: 'owner@a.test', fullName: 'Owner A' }), 201);
  await ok(h.call('GET', '/v1/me', vendorA()));
});

describe('connecting a provider API (pull)', () => {
  it('seals the API key so only the poller can open it, and never returns it', async () => {
    const res = await ok(
      h.call('POST', '/v1/integrations', admin(), {
        name: 'Tata Fleet Edge',
        provider: 'TATA_FLEET_EDGE',
        kind: 'PULL_API',
        mapping: tataMapping,
        pull: { url: 'https://api.example-telematics.com/v1/locations', authHeader: 'x-api-key' },
        secret: 'super-secret-key-123',
      }),
      201,
    );
    expect(JSON.stringify(res)).not.toContain('super-secret-key-123');
    const ev = h.published.filter((e) => e.type === 'integration.upserted').at(-1)!;
    const payload = ev.payload as { secretSealed: string };
    expect(payload.secretSealed).not.toContain('super-secret');
    expect(openSecret(payload.secretSealed, h.sealPrivateKey)).toBe('super-secret-key-123');
    const list = await ok(h.call('GET', '/v1/integrations', admin()));
    expect(JSON.stringify(list)).not.toContain('secretSealed');
  });

  it('refuses plain http and private network addresses', () => {
    const base = { name: 'Vendor API', provider: 'VENDOR_PLATFORM_API', kind: 'PULL_API', mapping: tataMapping, secret: 'abcd' };
    expect(integrationSchema.safeParse({ ...base, pull: { url: 'http://api.example.com' } }).success).toBe(false);
    expect(integrationSchema.safeParse({ ...base, pull: { url: 'https://10.0.0.5/locations' } }).success).toBe(false);
    expect(integrationSchema.safeParse({ ...base, pull: { url: 'https://169.254.169.254/latest' } }).success).toBe(false);
    expect(integrationSchema.safeParse({ ...base, pull: { url: 'https://api.example.com/x' } }).success).toBe(true);
  });
});

describe('connecting a webhook (push)', () => {
  it('shows the webhook token once and hands ingestion only its hash', async () => {
    const res = await ok(
      h.call('POST', '/v1/integrations', admin(), { name: 'AIS-140 gateway', provider: 'AIS140_VIA_GATEWAY', kind: 'PUSH_WEBHOOK', mapping: { ...tataMapping, identifierType: 'DEVICE_ID' } }),
      201,
    );
    expect(res.token.length).toBeGreaterThan(20);
    const payload = h.published.filter((e) => e.type === 'integration.upserted').at(-1)!.payload as { tokenHash: string };
    expect(JSON.stringify(payload)).not.toContain(res.token);
    expect(payload.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('fleet owners connect their own accounts', () => {
  it("a fleet owner's connection is always limited to their trucks", async () => {
    const res = await ok(
      h.call('POST', '/v1/integrations', vendorA(), { name: 'My Tata trucks', provider: 'TATA_FLEET_EDGE', kind: 'PUSH_WEBHOOK', mapping: tataMapping }),
      201,
    );
    expect(res.integration.fleetOwnerId).toBe(ownerA);
    expect(
      (await h.call('POST', '/v1/integrations', vendorA(), { name: 'Not mine', provider: 'X1', kind: 'PUSH_WEBHOOK', mapping: tataMapping, fleetOwnerId: ownerB })).status,
    ).toBe(403);
    const mine = await ok(h.call('GET', '/v1/integrations', vendorA()));
    expect(mine.items.map((i: { name: string }) => i.name)).toEqual(['My Tata trucks']);
  });

  it('the preview only matches the fleet owner’s own trucks', async () => {
    const res = await ok(h.call('POST', '/v1/integrations/preview', vendorA(), { mapping: tataMapping, sample: tataLike }));
    expect(res.matched).toBe(1);
    expect(res.positions.find((p: { identifier: string }) => p.identifier === 'OD02TT1001').matchedVehicle).toBe('OD02TT1001');
    expect(res.positions.find((p: { identifier: string }) => p.identifier === 'OD02TT2002').matchedVehicle).toBeNull();
  });
});

describe('previewing a mapping', () => {
  it('matches trucks by registration whatever the spacing, and reports what could not be read', async () => {
    const res = await ok(h.call('POST', '/v1/integrations/preview', admin(), { mapping: tataMapping, sample: tataLike }));
    expect(res.total).toBe(3);
    expect(res.matched).toBe(2);
    expect(res.positions.find((p: { identifier: string }) => p.identifier === 'MH12ZZ9999').matchedVehicle).toBeNull();
    expect(res.errors).toEqual([{ index: 3, reason: 'latitude or longitude missing' }]);
  });

  it('can match by chassis number instead', async () => {
    const sample = [{ vin: 'mat123456789', lat: 20.1, lon: 85.1, t: 1798000000 }];
    const res = await ok(
      h.call('POST', '/v1/integrations/preview', admin(), {
        mapping: { identifierPath: 'vin', identifierType: 'CHASSIS', latPath: 'lat', lngPath: 'lon', timePath: 't', timeFormat: 'EPOCH_SECONDS' },
        sample,
      }),
    );
    expect(res.positions[0].matchedVehicle).toBe('OD02TT1001');
  });

  it('every new truck is indexed so connections can find it', () => {
    const indexed = h.published.filter((e) => e.type === 'vehicle.indexed').map((e) => (e.payload as { registrationNo: string }).registrationNo);
    expect(indexed).toEqual(expect.arrayContaining(['OD02TT1001', 'OD02TT2002']));
  });
});

describe('the mapping engine', () => {
  it('converts units, times and ignition values', () => {
    const r = applyMapping(
      { gps: [{ id: 'X1', p: { la: '20.5', lo: '85.5' }, ts: 1798000000000, kn: 10, on: 1 }] },
      { itemsPath: 'gps', identifierPath: 'id', identifierType: 'DEVICE_ID', latPath: 'p.la', lngPath: 'p.lo', timePath: 'ts', timeFormat: 'EPOCH_MILLIS', speedPath: 'kn', speedUnit: 'KNOTS', ignitionPath: 'on' },
    );
    expect(r.positions[0]).toEqual({ identifier: 'X1', point: { ts: 1798000000000, lat: 20.5, lng: 85.5, speed: 18.52, heading: undefined, accuracy: undefined, ignition: true } });
  });

  it('accepts a single object as well as an array', () => {
    const r = applyMapping({ reg: 'od02tt1001', lat: 1, lng: 2, at: '2026-12-22T00:00:00Z' }, { itemsPath: '', identifierPath: 'reg', identifierType: 'REGISTRATION', latPath: 'lat', lngPath: 'lng', timePath: 'at', timeFormat: 'ISO', speedUnit: 'KMH' });
    expect(r.positions[0]!.identifier).toBe('OD02TT1001');
  });
});

describe('moving a connection to another address', () => {
  it('needs the provider key again, so the stored key is never sent to a new host', async () => {
    const item = (await ok(h.call('GET', '/v1/integrations', admin()))).items.find((i: any) => i.kind === 'PULL_API');
    const same = { url: 'https://api.example-telematics.com/v1/locations', authHeader: 'x-api-key' };
    // Renaming, with the address unchanged, needs no key.
    const renamed = await ok(h.call('PUT', `/v1/integrations/${item.id}`, admin(), { name: 'Tata Fleet Edge (main)', pull: same, version: item.version }));
    const moved = await h.call('PUT', `/v1/integrations/${item.id}`, admin(), { name: 'Tata Fleet Edge (main)', pull: { ...same, url: 'https://collector.example.org/keys' }, version: renamed.integration.version });
    expect(moved.status).toBe(400);
    expect(moved.body.message).toContain('key again');
    const header = await h.call('PUT', `/v1/integrations/${item.id}`, admin(), { name: 'Tata Fleet Edge (main)', pull: { ...same, authHeader: 'x-forwarded-key' }, version: renamed.integration.version });
    expect(header.status).toBe(400);
    // With the key typed again the move goes through.
    await ok(h.call('PUT', `/v1/integrations/${item.id}`, admin(), { name: 'Tata Fleet Edge (main)', pull: { ...same, url: 'https://api2.example-telematics.com/v1/locations' }, secret: 'a-new-key-456', version: renamed.integration.version }));
  });
});

describe('pausing', () => {
  it('pausing a connection is published to the ingestion side', async () => {
    const list = await ok(h.call('GET', '/v1/integrations', admin()));
    const id = list.items[0].id;
    expect((await h.call('PATCH', `/v1/integrations/${id}/status`, admin(), { status: 'PAUSED' })).status).toBe(204);
    const last = h.published.filter((e) => e.type === 'integration.upserted').at(-1)!.payload as { id: string; status: string };
    expect(last).toMatchObject({ id, status: 'PAUSED' });
  });
});
