import { beforeAll, describe, expect, it } from 'vitest';
import { deviceLifecycle } from '@viking/domain';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let other: string;
let hq: string;
let ownerA: string;
let ownerB: string;
let own: string; // the company's own truck
let leased: string; // owner A's truck
const admin = () => user('d-admin', 'ops@devi.test', tenant);
const vendorA = () => user('d-vendor-a', 'a@owner.test', tenant);
const vendorB = () => user('d-vendor-b', 'b@owner.test', tenant);
const stranger = () => user('d-other', 'ops@far.test', other);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
const indexed = (vehicleId: string) => h.published.filter((e) => e.type === 'vehicle.indexed' && (e.payload as { vehicleId: string }).vehicleId === vehicleId).at(-1)?.payload as Record<string, any>;
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const heard = (vehicleId: string, deviceId: string, minutes: number) =>
  h.positions.set(tenant, [
    ...(h.positions.get(tenant) ?? []).filter((x) => x.vehicleId !== vehicleId),
    { vehicleId, lat: 20.3, lng: 85.8, accuracy: 8, speed: 0, heading: null, deviceTs: minutesAgo(minutes), receivedAt: minutesAgo(minutes), source: 'DEVICE', deviceId, ownerId: null },
  ]);

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Devi Transport', slug: 'devi', admin: { email: 'ops@devi.test', fullName: 'Ops' } }), 201)).tenant.id;
  other = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Far Away', slug: 'faraway', admin: { email: 'ops@far.test', fullName: 'Ops' } }), 201)).tenant.id;
  await ok(h.call('GET', '/v1/me', stranger()));
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  ownerA = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Owner A', phone: '9000000011' }), 201)).id;
  ownerB = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Owner B', phone: '9000000012' }), 201)).id;
  await ok(h.call('POST', `/v1/fleet-owners/${ownerA}/users`, admin(), { email: 'a@owner.test', fullName: 'Owner A' }), 201);
  await ok(h.call('POST', `/v1/fleet-owners/${ownerB}/users`, admin(), { email: 'b@owner.test', fullName: 'Owner B' }), 201);
  await ok(h.call('GET', '/v1/me', vendorA()));
  await ok(h.call('GET', '/v1/me', vendorB()));
});

describe('what is recorded about a truck', () => {
  it('keeps chassis number, engine number and year of manufacture, and lets them be corrected', async () => {
    const made = await ok(
      h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD07DV1001', vehicleType: '12 Wheeler', make: 'Tata', model: 'Signa 3525', chassisNo: 'MAT447215N7B01234', engineNo: 'ISBE5.9-88123', yearOfManufacture: 2023 }),
      201,
    );
    own = made.id;
    expect(made).toMatchObject({ chassisNo: 'MAT447215N7B01234', engineNo: 'ISBE5.9-88123', yearOfManufacture: 2023 });
    const changed = await ok(h.call('PATCH', `/v1/vehicles/${own}`, admin(), { yearOfManufacture: 2024, version: made.version }));
    expect(changed.yearOfManufacture).toBe(2024);
    expect((await h.call('PATCH', `/v1/vehicles/${own}`, admin(), { yearOfManufacture: 1899, version: changed.version })).status).toBe(400);
  });
});

describe('the tracker inventory', () => {
  let device: string;
  it('records the tracker\'s own details and lists it against its truck', async () => {
    const reg = await ok(
      h.call('POST', `/v1/vehicles/${own}/devices`, admin(), {
        deviceId: '358899051112223',
        protocol: 'OSMAND_HTTP',
        manufacturer: 'Teltonika',
        model: 'FMB920',
        simProvider: 'Airtel',
        simIccid: '8991000912345678901',
        installedOn: '2026-12-01',
        reportingSeconds: 30,
      }),
      201,
    );
    device = reg.device.id;
    const list = await ok(h.call('GET', '/v1/devices', admin()));
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ deviceId: '358899051112223', manufacturer: 'Teltonika', model: 'FMB920', registrationNo: 'OD07DV1001', installedOn: '2026-12-01', reportingSeconds: 30 });
    expect(JSON.stringify(list)).not.toContain('tokenHash');
  });

  it('refuses a SIM number that is not one', async () => {
    expect((await h.call('PATCH', `/v1/devices/${device}`, admin(), { simIccid: '12345' })).status).toBe(400);
  });

  it('shows where each tracker is in its life', async () => {
    const life = async () => (await ok(h.call('GET', '/v1/devices', admin()))).items[0].lifecycle;
    expect(await life()).toBe('PENDING_ACTIVATION');
    heard(own, '358899051112223', 2);
    expect(await life()).toBe('ACTIVE');
    heard(own, '358899051112223', 20);
    expect(await life()).toBe('STALE');
    heard(own, '358899051112223', 120);
    expect(await life()).toBe('OFFLINE');
  });

  it('does not credit a tracker with a position that came from somewhere else', async () => {
    heard(own, 'phone:someone', 1);
    const item = (await ok(h.call('GET', '/v1/devices', admin()))).items[0];
    expect(item.lastSeenAt).toBeNull();
    expect(item.lifecycle).toBe('PENDING_ACTIVATION');
  });

  it('uses the company\'s own idea of quiet and offline', async () => {
    heard(own, '358899051112223', 20);
    await ok(h.call('PUT', '/v1/tracking/device-thresholds', admin(), { deviceStaleMinutes: 30, deviceOfflineMinutes: 240 }));
    const list = await ok(h.call('GET', '/v1/devices', admin()));
    expect(list.items[0].lifecycle).toBe('ACTIVE');
    expect(list.thresholds).toEqual({ deviceStaleMinutes: 30, deviceOfflineMinutes: 240 });
    expect((await h.call('PUT', '/v1/tracking/device-thresholds', admin(), { deviceStaleMinutes: 60, deviceOfflineMinutes: 30 })).status).toBe(400);
    // Alert thresholds set earlier are not disturbed by this.
    const alerts = await ok(h.call('GET', '/v1/alert-settings', admin()));
    expect(alerts.overspeedKmph ?? alerts.settings?.overspeedKmph).not.toBe(0);
  });

  it('changes details, and a retired tracker shows as retired', async () => {
    const changed = await ok(h.call('PATCH', `/v1/devices/${device}`, admin(), { firmware: '03.28.07', label: 'Under the dash', model: null }));
    expect(changed.device).toMatchObject({ firmware: '03.28.07', label: 'Under the dash', model: null, manufacturer: 'Teltonika' });
    expect((await h.call('POST', `/v1/devices/${device}/retire`, admin())).status).toBe(204);
    expect((await ok(h.call('GET', '/v1/devices', admin()))).items[0].lifecycle).toBe('DECOMMISSIONED');
  });

  it('is for the company\'s office only', async () => {
    expect((await h.call('GET', '/v1/devices', vendorA())).status).toBe(403);
    expect((await ok(h.call('GET', '/v1/devices', stranger()))).items).toEqual([]);
    expect((await h.call('PATCH', `/v1/devices/${device}`, stranger(), { firmware: 'x' })).status).toBe(404);
  });

  it('the lifecycle rule on its own', () => {
    const now = Date.UTC(2026, 11, 27, 6);
    const at = (m: number) => new Date(now - m * 60_000).toISOString();
    const t = { deviceStaleMinutes: 15, deviceOfflineMinutes: 60 };
    expect(deviceLifecycle({ status: 'ACTIVE', lastSeenAt: at(14) }, t, now)).toBe('ACTIVE');
    expect(deviceLifecycle({ status: 'ACTIVE', lastSeenAt: at(15) }, t, now)).toBe('STALE');
    expect(deviceLifecycle({ status: 'ACTIVE', lastSeenAt: at(60) }, t, now)).toBe('OFFLINE');
    expect(deviceLifecycle({ status: 'RETIRED', lastSeenAt: at(1) }, t, now)).toBe('DECOMMISSIONED');
  });
});

describe('consent to share a truck\'s position', () => {
  it('the company\'s own truck needs nobody else\'s agreement', async () => {
    const c = await ok(h.call('GET', `/v1/vehicles/${own}/data-consent`, admin()));
    expect(c).toMatchObject({ needed: false, sharing: true, active: null });
    expect(indexed(own).consent).toBe(true);
    expect((await h.call('POST', `/v1/vehicles/${own}/data-consent`, admin(), { basis: 'Not needed at all' })).status).toBe(400);
  });

  it('a fleet owner\'s truck is not fed by a company connection until its owner agrees', async () => {
    leased = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD07DV2002', vehicleType: '10 Wheeler', ownership: 'LEASED', ownerId: ownerA }), 201)).id;
    expect(indexed(leased).consent).toBe(false);
    expect(await ok(h.call('GET', `/v1/vehicles/${leased}/data-consent`, admin()))).toMatchObject({ needed: true, sharing: false });
  });

  it('the company can record how the owner agreed, once', async () => {
    expect((await h.call('POST', `/v1/vehicles/${leased}/data-consent`, admin(), { basis: 'ok' })).status).toBe(400);
    const made = await ok(h.call('POST', `/v1/vehicles/${leased}/data-consent`, admin(), { basis: 'Clause 9 of the lease dated 1 April 2026' }), 201);
    expect(made.consent.givenByFleetOwner).toBe(false);
    expect(indexed(leased).consent).toBe(true);
    expect((await h.call('POST', `/v1/vehicles/${leased}/data-consent`, admin(), { basis: 'A second time over' })).status).toBe(409);
    const c = await ok(h.call('GET', `/v1/vehicles/${leased}/data-consent`, admin()));
    expect(c.sharing).toBe(true);
    expect(c.active.basis).toContain('Clause 9');
  });

  it('withdrawing stops it, and the history is kept', async () => {
    expect((await h.call('POST', `/v1/vehicles/${leased}/data-consent/withdraw`, vendorA(), { reason: 'Lease ended' })).status).toBe(204);
    expect(indexed(leased).consent).toBe(false);
    const c = await ok(h.call('GET', `/v1/vehicles/${leased}/data-consent`, admin()));
    expect(c.sharing).toBe(false);
    expect(c.history).toHaveLength(1);
    expect(c.history[0].withdrawnReason).toBe('Lease ended');
    expect((await h.call('POST', `/v1/vehicles/${leased}/data-consent/withdraw`, admin(), { reason: 'Again' })).status).toBe(404);
  });

  it('an action by a fleet owner keeps the audit record unbroken', async () => {
    const audit = await ok(h.call('GET', '/v1/audit', admin()));
    expect(audit.items.some((a: any) => a.action.startsWith('vehicle.data_consent') || a.action.includes('consent'))).toBe(true);
    expect(audit.chainIntact).toBe(true);
  });

  it('the owner can agree in their own login; another owner cannot', async () => {
    expect((await h.call('POST', `/v1/vehicles/${leased}/data-consent`, vendorB(), { basis: 'I am not the owner' })).status).toBe(404);
    const made = await ok(h.call('POST', `/v1/vehicles/${leased}/data-consent`, vendorA(), { basis: 'I agree to share this truck\u2019s position' }), 201);
    expect(made.consent.givenByFleetOwner).toBe(true);
    expect(indexed(leased).consent).toBe(true);
    expect((await h.call('GET', `/v1/vehicles/${leased}/data-consent`, vendorB())).status).toBe(404);
    expect((await h.call('GET', `/v1/vehicles/${leased}/data-consent`, stranger())).status).toBe(404);
  });

  it('does not carry over when the truck changes owner', async () => {
    const list = await ok(h.call('GET', '/v1/vehicles', admin()));
    const v = list.items.find((x: { id: string }) => x.id === leased);
    await ok(h.call('PATCH', `/v1/vehicles/${leased}`, admin(), { ownerId: ownerB, version: v.version }));
    expect(indexed(leased).consent).toBe(false);
    expect((await ok(h.call('GET', `/v1/vehicles/${leased}/data-consent`, admin()))).sharing).toBe(false);
  });
});

describe('changing a record leaves what was not mentioned alone', () => {
  it('a truck keeps its odometer and its owner when only its status changes', async () => {
    const made = await ok(
      h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD07DV3003', vehicleType: 'Trailer', ownership: 'LEASED', ownerId: ownerA, odometerKm: 84210 }),
      201,
    );
    const changed = await ok(h.call('PATCH', `/v1/vehicles/${made.id}`, admin(), { status: 'UNDER_MAINTENANCE', version: made.version }));
    expect(changed).toMatchObject({ status: 'UNDER_MAINTENANCE', odometerKm: 84210, ownership: 'LEASED', ownerId: ownerA });
  });

  it('a fleet owner keeps its type, and a customer its payment terms', async () => {
    const firm = await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Kalinga Carriers', phone: '9000000013', ownerType: 'FIRM' }), 201);
    const owner = await ok(h.call('PATCH', `/v1/fleet-owners/${firm.id}`, admin(), { phone: '9000000014', version: firm.version }));
    expect(owner.ownerType).toBe('FIRM');

    const cust = await ok(h.call('POST', '/v1/customers', admin(), { name: 'Utkal Alumina', billingAddress: 'Rayagada, Odisha', paymentTermsDays: 45 }), 201);
    const after = await ok(h.call('PATCH', `/v1/customers/${cust.id}`, admin(), { name: 'Utkal Alumina International', version: cust.version }));
    expect(after.paymentTermsDays).toBe(45);
  });
});

describe('what the fleet is doing right now', () => {
  it('counts trucks as moving, idling, parked, offline or with no position', async () => {
    const list = (await ok(h.call('GET', '/v1/vehicles', admin()))).items as Array<{ id: string; registrationNo: string; status: string }>;
    const active = list.filter((v) => v.status !== 'INACTIVE');
    expect(active.length).toBeGreaterThanOrEqual(3);
    const [a, b, c] = active as [(typeof active)[number], (typeof active)[number], (typeof active)[number]];
    const pos = (vehicleId: string, minutes: number, speed: number, ignition: boolean | null, telemetry?: object) => ({
      vehicleId, lat: 20.3, lng: 85.8, accuracy: 8, speed, heading: 90, deviceTs: minutesAgo(minutes), receivedAt: minutesAgo(minutes), source: 'DEVICE' as const, deviceId: 'x', ownerId: null, ignition,
      ...(telemetry ? { telemetry: telemetry as never } : {}),
    });
    await ok(h.call('PUT', '/v1/tracking/device-thresholds', admin(), { deviceStaleMinutes: 15, deviceOfflineMinutes: 60 }));
    h.positions.set(tenant, [
      pos(a.id, 1, 48, true, { odometerKm: 182400.5, fuelLevelPct: 62, fuelLitres: null, engineRpm: null, engineTempC: null, batteryVolts: 27.6, engineHours: null, faultCodes: null, at: minutesAgo(1) }),
      pos(b.id, 2, 0, true),
      pos(c.id, 200, 0, false),
    ]);
    const res = await ok(h.call('GET', '/v1/tracking/positions', admin()));
    const of = (id: string) => res.items.find((i: { vehicleId: string }) => i.vehicleId === id);
    expect(of(a.id).motion).toBe('MOVING');
    expect(of(b.id).motion).toBe('IDLING');
    expect(of(c.id).motion).toBe('OFFLINE');
    expect(res.summary).toMatchObject({ MOVING: 1, IDLING: 1, PARKED: 0, OFFLINE: 1, NO_POSITION: active.length - 3, total: active.length, offlineMinutes: 60 });
    // Telemetry is passed through as supplied: missing stays null, never zero.
    expect(of(a.id).telemetry).toMatchObject({ odometerKm: 182400.5, fuelLevelPct: 62, fuelLitres: null, batteryVolts: 27.6 });
    expect(of(b.id).telemetry).toBeUndefined();
  });

  it('another company sees none of it', async () => {
    const res = await ok(h.call('GET', '/v1/tracking/positions', stranger()));
    expect(res.items).toEqual([]);
    expect(res.summary.total).toBe(0);
  });
});

describe('trackers in stock', () => {
  it('a tracker can be recorded before it is fitted, then fitted to a truck, when it gets its token', async () => {
    const hqId = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
    const truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hqId, registrationNo: 'OD07ST0001', vehicleType: 'Truck' }), 201)).id;
    const stocked = (await ok(h.call('POST', '/v1/devices', admin(), { deviceId: 'STOCK-0001', protocol: 'OSMAND_HTTP', manufacturer: 'Teltonika', model: 'FMB920' }), 201)).device;
    expect(stocked).toMatchObject({ status: 'IN_STOCK', vehicleId: null, manufacturer: 'Teltonika' });
    expect(stocked.tokenHash).toBeUndefined();
    expect((await h.call('POST', '/v1/devices', admin(), { deviceId: 'STOCK-0001', protocol: 'OSMAND_HTTP' })).status).toBe(409);

    const listed = (await ok(h.call('GET', '/v1/devices', admin()))).items.find((d: any) => d.deviceId === 'STOCK-0001');
    expect(listed).toMatchObject({ lifecycle: 'IN_STOCK', registrationNo: null, lastSeenAt: null });
    // Nothing is told to the tracking side until it is fitted.
    expect(h.published.filter((e) => e.type === 'device.registered' && (e.payload as any).deviceId === 'STOCK-0001')).toHaveLength(0);

    const fitted = await ok(h.call('POST', `/v1/devices/${stocked.id}/fit`, admin(), { vehicleId: truck }), 201);
    expect(fitted.device).toMatchObject({ status: 'ACTIVE', vehicleId: truck });
    expect(fitted.token).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(h.published.filter((e) => e.type === 'device.registered' && (e.payload as any).deviceId === 'STOCK-0001')).toHaveLength(1);
    // Fitted once: not again, and a truck takes one working tracker.
    expect((await h.call('POST', `/v1/devices/${stocked.id}/fit`, admin(), { vehicleId: truck })).status).toBe(409);
    const spare = (await ok(h.call('POST', '/v1/devices', admin(), { deviceId: 'STOCK-0002', protocol: 'VIKING_JSON' }), 201)).device;
    expect((await h.call('POST', `/v1/devices/${spare.id}/fit`, admin(), { vehicleId: truck })).status).toBe(409);
    // A spare can be removed from stock; the tracking side never knew about it.
    expect((await h.call('POST', `/v1/devices/${spare.id}/retire`, admin())).status).toBe(204);
    expect(h.published.filter((e) => e.type === 'device.retired' && (e.payload as any).deviceId === 'STOCK-0002')).toHaveLength(0);
    expect((await ok(h.call('GET', '/v1/devices', admin()))).items.find((d: any) => d.deviceId === 'STOCK-0002').lifecycle).toBe('DECOMMISSIONED');
  });

  it('a fitted tracker follows the truck to its new owner', async () => {
    const truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD07MV0001', vehicleType: 'Truck', ownership: 'LEASED', ownerId: ownerA }), 201));
    const stocked = (await ok(h.call('POST', '/v1/devices', admin(), { deviceId: 'MOVE-0001', protocol: 'OSMAND_HTTP' }), 201)).device;
    await ok(h.call('POST', `/v1/devices/${stocked.id}/fit`, admin(), { vehicleId: truck.id }), 201);
    const told = () => h.published.filter((e) => e.type === 'device.registered' && (e.payload as any).deviceId === 'MOVE-0001').map((e) => (e.payload as any).ownerId);
    expect(told()).toEqual([ownerA]);
    await ok(h.call('PATCH', `/v1/vehicles/${truck.id}`, admin(), { ownerId: ownerB, version: truck.version }));
    // The tracking side is told again, with the new owner: the old one stops receiving the truck.
    expect(told()).toEqual([ownerA, ownerB]);
  });
});
