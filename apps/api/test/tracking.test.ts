import { beforeAll, describe, expect, it } from 'vitest';
import { freshness, parseOsmAnd, parseTraccar, rejectReason } from '@viking/domain';
import { hashDeviceToken } from '../src/routes/tracking.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let other: string;
let ownTruck: string;
let leasedTruck: string;
let ownerId: string;
const admin = () => user('g-admin', 'ops@utkal.test', tenant);
const vendor = () => user('g-vendor', 'owner@jena.test', tenant);
const driver = () => user('g-driver', 'driver@utkal.test', tenant);
const otherAdmin = () => user('g-other', 'ops@else.test', other);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Utkal Freight', slug: 'utkal', admin: { email: 'ops@utkal.test', fullName: 'Ops Head' } }), 201)).tenant.id;
  other = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Else Co', slug: 'elseco', admin: { email: 'ops@else.test', fullName: 'Else Ops' } }), 201)).tenant.id;
  const hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  ownTruck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD07B1001', vehicleType: 'Truck' }), 201)).id;
  ownerId = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Jena Transport', phone: '9437111111' }), 201)).id;
  leasedTruck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD07B2002', vehicleType: 'Truck', ownership: 'LEASED', ownerId }), 201)).id;
  await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/users`, admin(), { email: 'owner@jena.test', fullName: 'Jena' }), 201);
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@utkal.test', fullName: 'Driver', roleIds: [roles.find((r) => r.name === 'DRIVER')!.id] }), 201);
  for (const who of [vendor(), driver(), otherAdmin()]) await ok(h.call('GET', '/v1/me', who));
});

describe('registering GPS trackers', () => {
  let token: string;
  let deviceRowId: string;

  it('registers a tracker and shows its token once', async () => {
    const res = await ok(h.call('POST', `/v1/vehicles/${leasedTruck}/devices`, admin(), { deviceId: '358899051234567', protocol: 'TRACCAR_FORWARD', label: 'Dashboard unit' }), 201);
    token = res.token;
    deviceRowId = res.device.id;
    expect(token.length).toBeGreaterThanOrEqual(30);
    expect(res.device.tokenHash).toBeUndefined();
    const list = await ok(h.call('GET', `/v1/vehicles/${leasedTruck}/devices`, admin()));
    expect(JSON.stringify(list)).not.toContain(token);
    expect(list.items[0].deviceId).toBe('358899051234567');
  });

  it('hands the ingestion side the token hash, never the token', () => {
    const ev = h.published.find((e) => e.type === 'device.registered');
    const payload = ev!.payload as { tokenHash: string; ownerId: string; vehicleId: string };
    expect(payload.tokenHash).toBe(hashDeviceToken(token));
    expect(JSON.stringify(payload)).not.toContain(token);
    expect(payload.ownerId).toBe(ownerId);
    expect(payload.vehicleId).toBe(leasedTruck);
  });

  it('a tracker can be active on only one truck, and a truck has one active tracker', async () => {
    expect((await h.call('POST', `/v1/vehicles/${ownTruck}/devices`, admin(), { deviceId: '358899051234567' })).status).toBe(409);
    expect((await h.call('POST', `/v1/vehicles/${leasedTruck}/devices`, admin(), { deviceId: '358899059999999' })).status).toBe(409);
    expect(
      (await h.call('POST', `/v1/vehicles/${ownTruck}/devices`, otherAdmin(), { deviceId: '358899050000001' })).status,
    ).toBe(404);
  });

  it('retiring frees the tracker to move to another truck', async () => {
    expect((await h.call('POST', `/v1/devices/${deviceRowId}/retire`, admin())).status).toBe(204);
    expect(h.published.some((e) => e.type === 'device.retired')).toBe(true);
    await ok(h.call('POST', `/v1/vehicles/${ownTruck}/devices`, admin(), { deviceId: '358899051234567' }), 201);
  });

  it('fleet owners can see the tracker on their truck but not register or retire', async () => {
    expect((await ok(h.call('GET', `/v1/vehicles/${leasedTruck}/devices`, vendor()))).items.length).toBe(1);
    expect((await h.call('GET', `/v1/vehicles/${ownTruck}/devices`, vendor())).status).toBe(404);
    expect((await h.call('POST', `/v1/vehicles/${leasedTruck}/devices`, vendor(), { deviceId: 'VENDOR001' })).status).toBe(403);
  });

  it('drivers cannot register trackers', async () => {
    expect((await h.call('POST', `/v1/vehicles/${ownTruck}/devices`, driver(), { deviceId: 'DRIVER001' })).status).toBe(403);
  });
});

describe('live positions', () => {
  beforeAll(() => {
    const now = new Date();
    const at = (secondsAgo: number) => new Date(now.getTime() - secondsAgo * 1000).toISOString();
    const pos = (vehicleId: string, secondsAgo: number, accuracy: number | null, ownerOf: string | null) => ({
      vehicleId,
      lat: 20.46,
      lng: 85.88,
      accuracy,
      speed: 42,
      heading: 90,
      deviceTs: at(secondsAgo),
      receivedAt: at(secondsAgo - 2),
      source: 'DEVICE' as const,
      deviceId: 'x',
      ownerId: ownerOf,
    });
    h.positions.set(tenant, [pos(ownTruck, 30, 8, null), pos(leasedTruck, 3600, 450, ownerId)]);
    h.positions.set(other, [pos('00000000-0000-4000-8000-000000000009', 10, 5, null)]);
    h.trails.set(`${tenant}/${leasedTruck}`, [
      { ts: at(1800), lat: 20.4, lng: 85.8, speed: 40, accuracy: 10, source: 'DEVICE' },
      { ts: at(900), lat: 20.45, lng: 85.85, speed: 38, accuracy: 10, source: 'DEVICE' },
    ]);
  });

  it('labels each position live, delayed or stale and flags rough fixes', async () => {
    const res = await ok(h.call('GET', '/v1/tracking/positions', admin()));
    const byId = Object.fromEntries(res.items.map((i: { vehicleId: string }) => [i.vehicleId, i]));
    expect(byId[ownTruck].freshness).toBe('live');
    expect(byId[ownTruck].registrationNo).toBe('OD07B1001');
    expect(byId[leasedTruck].freshness).toBe('stale');
    expect(byId[leasedTruck].lowAccuracy).toBe(true);
  });

  it("a fleet owner sees only their own truck's position", async () => {
    const res = await ok(h.call('GET', '/v1/tracking/positions', vendor()));
    expect(res.items.map((i: { vehicleId: string }) => i.vehicleId)).toEqual([leasedTruck]);
  });

  it('positions never cross companies', async () => {
    const res = await ok(h.call('GET', '/v1/tracking/positions', otherAdmin()));
    expect(res.items).toEqual([]);
  });

  it('returns the route trail for playback, within limits', async () => {
    const res = await ok(h.call('GET', `/v1/tracking/vehicles/${leasedTruck}/trail`, vendor()));
    expect(res.points).toHaveLength(2);
    expect((await h.call('GET', `/v1/tracking/vehicles/${ownTruck}/trail`, vendor())).status).toBe(404);
    const from = new Date(Date.now() - 3 * 86_400_000).toISOString();
    expect((await h.call('GET', `/v1/tracking/vehicles/${leasedTruck}/trail?from=${from}`, admin())).status).toBe(400);
  });
});

describe('device payload formats', () => {
  it('reads the OsmAnd protocol (speed in knots, epoch seconds)', () => {
    const { deviceId, point } = parseOsmAnd({ id: '358899051234567', lat: '20.2961', lon: '85.8245', timestamp: '1798000000', speed: '10', bearing: '45', accuracy: '6', batt: '87' });
    expect(deviceId).toBe('358899051234567');
    expect(point).toMatchObject({ ts: 1798000000000, lat: 20.2961, lng: 85.8245, heading: 45, accuracy: 6, battery: 87 });
    expect((point as { speed: number }).speed).toBeCloseTo(18.52, 1);
  });

  it('reads Traccar position forwarding', () => {
    const { deviceId, point } = parseTraccar({
      device: { uniqueId: 'GT06-0042' },
      position: { fixTime: '2026-12-22T10:00:00Z', latitude: 21.5, longitude: 86.9, speed: 20, course: 180, accuracy: 0, attributes: { ignition: true, batteryLevel: 64 } },
    });
    expect(deviceId).toBe('GT06-0042');
    expect(point).toMatchObject({ ts: '2026-12-22T10:00:00Z', lat: 21.5, lng: 86.9, heading: 180, ignition: true, battery: 64 });
    expect((point as { accuracy?: number }).accuracy).toBeUndefined();
  });

  it('rejects fixes from the future, ancient fixes and the 0,0 no-fix', () => {
    const now = Date.now();
    expect(rejectReason({ ts: now + 3600_000, lat: 20, lng: 85 }, now)).toMatch(/future/);
    expect(rejectReason({ ts: now - 30 * 86_400_000, lat: 20, lng: 85 }, now)).toMatch(/older/);
    expect(rejectReason({ ts: now, lat: 0, lng: 0 }, now)).toMatch(/no GPS fix/);
    expect(rejectReason({ ts: now - 60_000, lat: 20, lng: 85 }, now)).toBeNull();
  });

  it('classifies freshness', () => {
    const now = Date.now();
    expect(freshness(new Date(now - 60_000).toISOString(), now)).toBe('live');
    expect(freshness(new Date(now - 600_000).toISOString(), now)).toBe('delayed');
    expect(freshness(new Date(now - 3600_000).toISOString(), now)).toBe('stale');
  });
});
