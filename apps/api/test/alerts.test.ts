import { beforeAll, describe, expect, it } from 'vitest';
import { runAlertCheck } from '../src/alerting.js';
import type { TrackingStore, TrailPoint, VehiclePosition } from '../src/context.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let truck: string;
let idle: string;
let tripId: string;
let depotId: string;
const admin = () => user('al-admin', 'owner@mahanadi-al.test', tenant);
const manager = () => user('al-manager', 'ops@mahanadi-al.test', tenant);
const accounts = () => user('al-accounts', 'accounts@mahanadi-al.test', tenant);
const driver = () => user('al-driver', 'driver@mahanadi-al.test', tenant);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

const base = Date.UTC(2026, 11, 22, 4, 0);
const at = (min: number) => new Date(base + min * 60_000);
const point = (min: number, lat: number, lng: number, speed: number): TrailPoint => ({ ts: at(min).toISOString(), lat, lng, speed, accuracy: 8, source: 'DEVICE' });
const tracking: TrackingStore = {
  positions: async (t) => h.positions.get(t) ?? [],
  trail: async (t, v, from, to) => (h.trails.get(`${t}/${v}`) ?? []).filter((p) => p.ts >= from && p.ts <= to),
};
function report(vehicleId: string, points: TrailPoint[]) {
  const key = `${tenant}/${vehicleId}`;
  h.trails.set(key, [...(h.trails.get(key) ?? []), ...points]);
  const last = points.at(-1)!;
  const others = (h.positions.get(tenant) ?? []).filter((p) => p.vehicleId !== vehicleId);
  const pos: VehiclePosition = { vehicleId, lat: last.lat, lng: last.lng, accuracy: 8, speed: last.speed, heading: null, deviceTs: last.ts, receivedAt: last.ts, source: 'DEVICE', deviceId: 'd1', ownerId: null };
  h.positions.set(tenant, [...others, pos]);
}
const check = (min: number) => runAlertCheck({ db: h.db, tracking }, at(min));

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Mahanadi Haulers', slug: 'mahanadi-al', admin: { email: 'owner@mahanadi-al.test', fullName: 'Owner' } }), 201)).tenant.id;
  const hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD05A1111', vehicleType: 'Truck' }), 201)).id;
  idle = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD05A2222', vehicleType: 'Truck' }), 201)).id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  const driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@mahanadi-al.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@mahanadi-al.test', fullName: 'Ops', roleIds: [role('MANAGER')] }), 201);
  await ok(h.call('POST', '/v1/users', admin(), { email: 'accounts@mahanadi-al.test', fullName: 'Accounts', roleIds: [role('ACCOUNTANT')] }), 201);
  for (const who of [driver(), manager(), accounts()]) await ok(h.call('GET', '/v1/me', who));
  const customerId = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Hirakud Cement' }), 201)).id;
  const trip = await ok(h.call('POST', '/v1/trips', admin(), { customerId, freightAmount: 40000, stops: [{ kind: 'PICKUP', name: 'Cuttack' }, { kind: 'DELIVERY', name: 'Sambalpur' }] }), 201);
  tripId = trip.id;
  await ok(h.call('POST', `/v1/trips/${tripId}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: trip.version }));
  const t = (await h.call('GET', `/v1/trips/${tripId}`, admin())).body;
  await ok(h.call('POST', `/v1/trips/${tripId}/status`, admin(), { status: 'TRUCK_ARRIVED', version: t.version }));
});

describe('geofences', () => {
  it('managers draw geofences; drivers and accountants cannot', async () => {
    const body = { name: 'Cuttack depot', purpose: 'DEPOT', lat: 20.4625, lng: 85.883, radiusMetres: 300, alertOnEnter: true, alertOnExit: true };
    const g = await ok(h.call('POST', '/v1/geofences', manager(), body), 201);
    depotId = g.id;
    expect((await h.call('POST', '/v1/geofences', driver(), body)).status).toBe(403);
    expect((await h.call('POST', '/v1/geofences', accounts(), body)).status).toBe(403);
    expect((await h.call('POST', '/v1/geofences', manager(), { ...body, radiusMetres: 10 })).status).toBe(400);
    expect((await ok(h.call('GET', '/v1/geofences', driver()))).items).toHaveLength(1);

    const moved = await ok(h.call('PUT', `/v1/geofences/${depotId}`, manager(), { ...body, radiusMetres: 400, version: g.version }));
    expect(moved.radiusMetres).toBe(400);
    expect((await h.call('PUT', `/v1/geofences/${depotId}`, manager(), { ...body, version: g.version })).status).toBe(409);

    const nogo = await ok(h.call('POST', '/v1/geofences', admin(), { name: 'Mine road', purpose: 'NO_GO', lat: 20.6, lng: 85.95, radiusMetres: 500, alertOnEnter: false, alertOnExit: false }), 201);
    await ok(h.call('POST', `/v1/geofences/${nogo.id}/active`, admin(), { active: false }));
    expect((await ok(h.call('GET', '/v1/geofences', manager()))).items.map((x: any) => x.name)).toEqual(['Cuttack depot']);
    expect((await ok(h.call('GET', '/v1/geofences?include=archived', manager()))).items).toHaveLength(2);
  });

  it('a place can be drawn as a boundary; its middle and reach are worked out from the corners', async () => {
    const shape = [[85.0, 20.0], [85.01, 20.0], [85.01, 20.01], [85.0, 20.01]];
    const body = { name: 'Paradip yard', purpose: 'CUSTOMER_SITE', lat: 0, lng: 0, radiusMetres: 50, shape, alertOnEnter: false, alertOnExit: false };
    const g = await ok(h.call('POST', '/v1/geofences', manager(), body), 201);
    expect(g.shape).toEqual(shape);
    expect(g.lat).toBeCloseTo(20.005, 4);
    expect(g.lng).toBeCloseTo(85.005, 4);
    expect(g.radiusMetres).toBeGreaterThan(700);
    expect((await h.call('POST', '/v1/geofences', manager(), { ...body, shape: [[85.0, 20.0], [85.01, 20.0]] })).status).toBe(400);
    expect((await h.call('POST', '/v1/geofences', manager(), { ...body, shape: [[60, 10], [90, 10], [90, 30]] })).status).toBe(400);
    // Back to a circle.
    const round = await ok(h.call('PUT', `/v1/geofences/${g.id}`, manager(), { ...body, lat: 20.005, lng: 85.005, radiusMetres: 600, shape: null, version: g.version }));
    expect(round).toMatchObject({ shape: null, radiusMetres: 600 });
    await ok(h.call('POST', `/v1/geofences/${g.id}/active`, manager(), { active: false }));
  });
});

describe('the minute checker', () => {
  it('raises arrival, speeding and departure alerts, linked to the trip, once each', async () => {
    report(truck, [point(0, 20.49, 85.883, 40), point(1, 20.4627, 85.8831, 10), point(2, 20.4627, 85.8831, 0)]);
    report(idle, [point(0, 21.0, 86.0, 0)]);
    const first = await check(3);
    expect(first).toMatchObject({ tenants: expect.any(Number), alerts: 1 });

    report(truck, [point(5, 20.475, 85.883, 50), point(6, 20.5, 85.883, 95), point(7, 20.52, 85.883, 97)]);
    expect((await check(8)).alerts).toBe(2);
    expect((await check(9)).alerts).toBe(0); // nothing new: nothing raised twice

    const inbox = await ok(h.call('GET', '/v1/alerts', manager()));
    expect(inbox.open).toBe(3);
    expect(inbox.items.map((a: any) => [a.kind, a.registrationNo, a.tripNo !== null])).toEqual([
      ['OVERSPEED', 'OD05A1111', true],
      ['GEOFENCE_EXIT', 'OD05A1111', true],
      ['GEOFENCE_ENTER', 'OD05A1111', true],
    ]);
    expect(inbox.items[0].title).toBe('Speeding: 95 km/h (limit 80)');
    expect(inbox.items[2]).toMatchObject({ title: 'Arrived at Cuttack depot', geofenceName: 'Cuttack depot', tripId });
    expect(inbox.items.map((a: any) => a.severity)).toEqual(['WARNING', 'INFO', 'INFO']);
    expect((await ok(h.call('GET', '/v1/alerts?severity=WARNING', manager()))).items.map((a: any) => a.kind)).toEqual(['OVERSPEED']);
  });

  it('keeps a record of the visit, with how long the truck stayed', async () => {
    const visits = (await ok(h.call('GET', `/v1/geofence-visits?geofenceId=${depotId}`, manager()))).items;
    expect(visits).toHaveLength(1);
    expect(visits[0]).toMatchObject({ registrationNo: 'OD05A1111', geofenceName: 'Cuttack depot', tripId, minutes: 4 });
    expect(new Date(visits[0].enteredAt).toISOString()).toBe(at(1).toISOString());
    expect(new Date(visits[0].leftAt).toISOString()).toBe(at(5).toISOString());
    expect((await ok(h.call('GET', `/v1/geofence-visits?tripId=${tripId}`, admin()))).items).toHaveLength(1);
    // Where a truck has been is location history: not for the driver or the accountant.
    expect((await h.call('GET', '/v1/geofence-visits', driver())).status).toBe(403);
    expect((await h.call('GET', '/v1/geofence-visits', accounts())).status).toBe(403);
  });

  it('follows the company\'s settings', async () => {
    expect(await ok(h.call('GET', '/v1/alert-settings', manager()))).toEqual({ overspeedKmph: 80, stoppageMinutes: 30, noSignalMinutes: 60, idlingMinutes: 15, delayMinutes: 60, unplannedMovement: false, fuelDropAlert: true, powerCutAlert: true });
    expect((await h.call('PUT', '/v1/alert-settings', accounts(), { overspeedKmph: 60, stoppageMinutes: null, noSignalMinutes: null })).status).toBe(403);
    await ok(h.call('PUT', '/v1/alert-settings', manager(), { overspeedKmph: null, stoppageMinutes: 20, noSignalMinutes: null }));
    report(truck, [point(12, 20.6, 85.9, 30), point(13, 20.61, 85.9, 120), point(14, 20.62, 85.9, 50)]);
    expect((await check(15)).alerts).toBe(0);
    report(truck, [point(16, 20.63, 85.9, 0), point(40, 20.63, 85.9, 0)]);
    expect((await check(41)).alerts).toBe(1);
    const stop = (await ok(h.call('GET', '/v1/alerts?kind=STOPPAGE', manager()))).items[0];
    expect(stop.title).toBe('Stopped for 24 minutes away from known places');
  });

  it('managers acknowledge alerts; acknowledged ones are final', async () => {
    const open = (await ok(h.call('GET', '/v1/alerts', manager()))).items as Array<{ id: string }>;
    expect((await h.call('POST', '/v1/alerts/acknowledge', driver(), { ids: [open[0]!.id] })).status).toBe(403);
    expect((await h.call('GET', '/v1/alerts', accounts())).status).toBe(403);
    expect((await ok(h.call('POST', '/v1/alerts/acknowledge', manager(), { ids: open.map((a) => a.id), note: 'Called the driver' }))).acknowledged).toBe(open.length);
    expect((await ok(h.call('POST', '/v1/alerts/acknowledge', manager(), { ids: [open[0]!.id] }))).acknowledged).toBe(0);
    const done = await ok(h.call('GET', '/v1/alerts?status=ACKNOWLEDGED', manager()));
    expect(done.open).toBe(0);
    expect(done.items[0]).toMatchObject({ status: 'ACKNOWLEDGED', note: 'Called the driver' });
    await expect(
      h.pg.transaction(async (tx) => {
        await tx.query(`select set_config('app.tenant_id', $1, true)`, [tenant]);
        await tx.query(`update alert set status = 'OPEN', acknowledged_at = null where id = $1`, [open[0]!.id]);
      }),
    ).rejects.toThrow(/already been acknowledged/);
  });
});

describe('engine idling', () => {
  it('alerts once when a truck stands with its engine on, and only when ignition is reported', async () => {
    // Saving the other settings without the idling box keeps it at the default.
    expect((await ok(h.call('GET', '/v1/alert-settings', manager()))).idlingMinutes).toBe(15);
    const on = (min: number): TrailPoint => ({ ...point(min, 21.0, 86.0, 0), ignition: true });
    report(idle, [on(50), on(60), on(70)]);
    await check(71);
    const idling = (await ok(h.call('GET', '/v1/alerts?kind=IDLING', manager()))).items;
    expect(idling).toHaveLength(1);
    expect(idling[0]).toMatchObject({ registrationNo: 'OD05A2222', title: 'Engine running while standing for 20 minutes', severity: 'INFO' });

    // Still idling: no second alert. Engine off, then on again: a new spell.
    report(idle, [on(80)]);
    await check(81);
    report(idle, [{ ...point(82, 21.0, 86.0, 0), ignition: false }, on(83), on(100)]);
    await check(101);
    expect((await ok(h.call('GET', '/v1/alerts?kind=IDLING', manager()))).items).toHaveLength(2);

    // Switched off by the company.
    await ok(h.call('PUT', '/v1/alert-settings', manager(), { overspeedKmph: null, stoppageMinutes: null, noSignalMinutes: null, idlingMinutes: null }));
    report(idle, [{ ...point(102, 21.0, 86.0, 0), ignition: false }, on(103), on(140)]);
    await check(141);
    expect((await ok(h.call('GET', '/v1/alerts?kind=IDLING', manager()))).items).toHaveLength(2);
  });
});

describe('late delivery, movement without a trip and a truck\u2019s own speed limit', () => {
  it('flags a trip that is past its expected delivery time, once', async () => {
    await ok(h.call('PUT', '/v1/alert-settings', manager(), { overspeedKmph: null, stoppageMinutes: null, noSignalMinutes: null, idlingMinutes: null, delayMinutes: 30, unplannedMovement: true }));
    await h.asSuperuser(() => h.pg.query(`update trip_stop set planned_at = $1 where trip_id = $2 and kind = 'DELIVERY'`, [at(150).toISOString(), tripId]));
    await check(170); // 20 minutes past: within the allowance
    expect((await ok(h.call('GET', '/v1/alerts?kind=DELAYED', manager()))).items).toHaveLength(0);
    await check(200);
    await check(201);
    const late = (await ok(h.call('GET', '/v1/alerts?kind=DELAYED', manager()))).items;
    expect(late).toHaveLength(1);
    expect(late[0]).toMatchObject({ registrationNo: 'OD05A1111', tripId, severity: 'WARNING' });
    expect(late[0].title).toMatch(/^Late for delivery at Sambalpur: expected 22 Dec/);
    expect(new Date(late[0].occurredAt).toISOString()).toBe(at(180).toISOString());
  });

  it('flags a truck driven without a trip, but not the one on a trip', async () => {
    report(idle, [point(201, 21.0, 86.0, 30), point(203, 21.01, 86.0, 32), point(207, 21.03, 86.0, 30)]);
    report(truck, [point(201, 20.7, 85.9, 30), point(203, 20.71, 85.9, 32), point(207, 20.73, 85.9, 30)]);
    await check(208);
    const moved = (await ok(h.call('GET', '/v1/alerts?kind=UNPLANNED_MOVEMENT', manager()))).items;
    expect(moved.map((a: any) => a.registrationNo)).toEqual(['OD05A2222']);
    expect(moved[0].title).toBe('Being driven without a trip (30 km/h)');
    // Still driving: no second alert.
    report(idle, [point(209, 21.04, 86.0, 30)]);
    await check(210);
    expect((await ok(h.call('GET', '/v1/alerts?kind=UNPLANNED_MOVEMENT', manager()))).items).toHaveLength(1);
  });

  it('uses the truck\u2019s own speed limit in place of the company\u2019s', async () => {
    const v = await ok(h.call('GET', `/v1/vehicles/${idle}`, admin()));
    const set = await ok(h.call('PATCH', `/v1/vehicles/${idle}`, admin(), { speedLimitKmph: 40, version: v.version }));
    expect(set.speedLimitKmph).toBe(40);
    expect((await h.call('PATCH', `/v1/vehicles/${idle}`, admin(), { speedLimitKmph: 10, version: set.version })).status).toBe(400);
    // The company has speeding switched off; this truck is still held to 40.
    report(idle, [point(211, 21.05, 86.0, 52)]);
    report(truck, [point(211, 20.75, 85.9, 120)]);
    await check(212);
    const fast = (await ok(h.call('GET', '/v1/alerts?kind=OVERSPEED&status=ALL', manager()))).items;
    expect(fast[0]).toMatchObject({ registrationNo: 'OD05A2222', title: 'Speeding: 52 km/h (limit 40)' });
    expect(fast.filter((a: any) => a.registrationNo === 'OD05A1111' && a.title.includes('120'))).toHaveLength(0);
    // Clearing it goes back to the company's setting.
    const cleared = await ok(h.call('PATCH', `/v1/vehicles/${idle}`, admin(), { speedLimitKmph: null, version: set.version }));
    expect(cleared.speedLimitKmph).toBeNull();
  });
});

describe('fuel drop and power cut', () => {
  it('raises one alert for a sudden fall in the tank while standing, and one when the tracker loses power', async () => {
    const fuel = (min: number, litres: number, volts = 25): TrailPoint => ({ ...point(min, 21.05, 86.0, 0), fuelLitres: litres, batteryVolts: volts });
    report(idle, [fuel(300, 200), fuel(305, 200), fuel(310, 170), fuel(315, 150), fuel(320, 150)]);
    await check(321);
    const drops = (await ok(h.call('GET', '/v1/alerts?kind=FUEL_DROP', manager()))).items;
    expect(drops).toHaveLength(1);
    expect(drops[0]).toMatchObject({ registrationNo: 'OD05A2222', severity: 'WARNING', title: 'Fuel level fell by 50 litres in 10 minutes while standing' });
    // The same fall is still inside the half hour on the next runs: no second alert.
    report(idle, [fuel(325, 150)]);
    await check(326);
    report(idle, [fuel(330, 149, 0.6)]);
    await check(331);
    expect((await ok(h.call('GET', '/v1/alerts?kind=FUEL_DROP', manager()))).items).toHaveLength(1);
    const power = (await ok(h.call('GET', '/v1/alerts?kind=POWER_CUT', manager()))).items;
    expect(power).toHaveLength(1);
    expect(power[0].title).toBe('Tracker lost its power feed (0.6 V)');
    // Both can be switched off.
    await ok(h.call('PUT', '/v1/alert-settings', manager(), { overspeedKmph: null, stoppageMinutes: null, noSignalMinutes: null, fuelDropAlert: false, powerCutAlert: false }));
    report(idle, [fuel(340, 149, 25), fuel(345, 100, 25), fuel(350, 100, 0.2)]);
    await check(351);
    expect((await ok(h.call('GET', '/v1/alerts?kind=FUEL_DROP', manager()))).items).toHaveLength(1);
    expect((await ok(h.call('GET', '/v1/alerts?kind=POWER_CUT', manager()))).items).toHaveLength(1);
  });
});
