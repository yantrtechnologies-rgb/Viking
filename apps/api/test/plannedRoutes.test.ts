import { beforeAll, describe, expect, it } from 'vitest';
import { runAlertCheck } from '../src/alerting.js';
import type { TrackingStore, TrailPoint, VehiclePosition } from '../src/context.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let truck: string;
let tripId: string;
let routeId: string;
const admin = () => user('pr-admin', 'owner@baitarani.test', tenant);
const manager = () => user('pr-manager', 'ops@baitarani.test', tenant);
const accounts = () => user('pr-accounts', 'accounts@baitarani.test', tenant);
const driver = () => user('pr-driver', 'driver@baitarani.test', tenant);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
async function move(id: string, status: string) {
  const t = (await h.call('GET', `/v1/trips/${id}`, admin())).body;
  return ok(h.call('POST', `/v1/trips/${id}/status`, driver(), { status, version: t.version }));
}

// A north-south road from Cuttack, about 11 km long, with many points as a planner returns.
const line: Array<[number, number]> = Array.from({ length: 201 }, (_, i) => [85.9, 20.4 + i * 0.0005]);
const body = {
  name: 'Cuttack to Jagatpur via NH16',
  from: { name: 'Cuttack', position: line[0] },
  to: { name: 'Jagatpur', position: line[200] },
  line,
  distanceKm: 11.1,
  durationMinutes: 22,
  roadLabel: 'NH16',
  corridorMetres: 1000,
};

const base = Date.now() - 10 * 60_000;
const at = (min: number) => new Date(base + min * 60_000);
const eastOfRoad = (lat: number, km: number) => 85.9 + km / (111.32 * Math.cos((lat * Math.PI) / 180));
const point = (min: number, lat: number, km: number): TrailPoint => ({ ts: at(min).toISOString(), lat, lng: eastOfRoad(lat, km), speed: 40, accuracy: 8, source: 'DEVICE' });
const tracking: TrackingStore = {
  positions: async (t) => h.positions.get(t) ?? [],
  trail: async (t, v, from, to) => (h.trails.get(`${t}/${v}`) ?? []).filter((p) => p.ts >= from && p.ts <= to),
};
function report(points: TrailPoint[]) {
  const key = `${tenant}/${truck}`;
  h.trails.set(key, [...(h.trails.get(key) ?? []), ...points]);
  const last = points.at(-1)!;
  const pos: VehiclePosition = { vehicleId: truck, lat: last.lat, lng: last.lng, accuracy: 8, speed: 40, heading: null, deviceTs: last.ts, receivedAt: last.ts, source: 'DEVICE', deviceId: 'd1', ownerId: null };
  h.positions.set(tenant, [pos]);
}

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Baitarani Roadways', slug: 'baitarani', admin: { email: 'owner@baitarani.test', fullName: 'Owner' } }), 201)).tenant.id;
  const hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD04B7777', vehicleType: 'Truck' }), 201)).id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  const driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@baitarani.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@baitarani.test', fullName: 'Ops', roleIds: [role('MANAGER')] }), 201);
  await ok(h.call('POST', '/v1/users', admin(), { email: 'accounts@baitarani.test', fullName: 'Accounts', roleIds: [role('ACCOUNTANT')] }), 201);
  for (const who of [driver(), manager(), accounts()]) await ok(h.call('GET', '/v1/me', who));
  const customerId = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Jagatpur Mills' }), 201)).id;
  const trip = await ok(h.call('POST', '/v1/trips', admin(), { customerId, freightAmount: 9000, stops: [{ kind: 'PICKUP', name: 'Cuttack' }, { kind: 'DELIVERY', name: 'Jagatpur' }] }), 201);
  tripId = trip.id;
  await ok(h.call('POST', `/v1/trips/${tripId}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: trip.version }));
});

describe('place search and route planning', () => {
  it('finds places by name and offers routes, for office staff only', async () => {
    const found = await ok(h.call('POST', '/v1/geo/places/suggest', manager(), { text: 'Cutt' }));
    expect(found.items).toEqual([{ id: 'p-cuttack', title: 'Cuttack', address: 'Cuttack, Odisha' }]);
    expect((await ok(h.call('GET', '/v1/geo/places/p-cuttack', manager()))).position).toEqual([85.883, 20.4625]);
    expect((await h.call('GET', '/v1/geo/places/nowhere', manager())).status).toBe(404);
    const routes = await ok(h.call('POST', '/v1/geo/routes', manager(), { from: [85.883, 20.4625], to: [85.82, 20.29] }));
    expect(routes.items.map((r: any) => r.roadLabel)).toEqual(['NH16', 'SH12']);
    expect((await h.call('POST', '/v1/geo/routes', manager(), { from: [85.883, 20.4625] })).status).toBe(400);
    expect((await h.call('POST', '/v1/geo/places/suggest', driver(), { text: 'Cutt' })).status).toBe(403);
  });
});

describe('daily cap on paid lookups', () => {
  it('counts each lookup, refuses once the company reaches its cap, and leaves other companies alone', async () => {
    const used = async () => (await h.asSuperuser(() => h.pg.query<{ kind: string; count: number }>(`select kind, count from geo_usage where tenant_id = $1 order by kind`, [tenant]))).rows;
    // The earlier test made one suggestion, two place lookups (one not found) and one route search.
    expect(await used()).toEqual([{ kind: 'place', count: 2 }, { kind: 'routes', count: 1 }, { kind: 'suggest', count: 1 }]);
    expect(await ok(h.call('POST', '/v1/geo-quota', manager(), { kind: 'routes' }))).toEqual({ used: 2, limit: 500 });
    expect((await h.call('POST', '/v1/geo-quota', accounts(), { kind: 'routes' })).status).toBe(403);
    expect((await h.call('POST', '/v1/geo-quota', manager(), { kind: 'tiles' })).status).toBe(400);

    await h.asSuperuser(() => h.pg.query(`update geo_usage set count = 500 where tenant_id = $1 and kind = 'routes'`, [tenant]));
    const refused = await h.call('POST', '/v1/geo/routes', manager(), { from: [85.883, 20.4625], to: [85.82, 20.29] });
    expect(refused.status).toBe(422);
    expect(refused.body.message).toContain("used today's 500 route searches");
    expect((await h.call('POST', '/v1/geo-quota', manager(), { kind: 'routes' })).status).toBe(422);
    expect((await used()).find((r) => r.kind === 'routes')!.count).toBe(500);
    // Place search has its own count and still works.
    await ok(h.call('POST', '/v1/geo/places/suggest', manager(), { text: 'Cutt' }));
    await h.asSuperuser(() => h.pg.query(`update geo_usage set count = 2 where tenant_id = $1 and kind = 'routes'`, [tenant]));
  });
});

describe('planned routes', () => {
  it('managers save a chosen route, stored with only the points that matter', async () => {
    const r = await ok(h.call('POST', '/v1/planned-routes', manager(), body), 201);
    routeId = r.id;
    expect(r.line).toEqual([line[0], line[200]]);
    expect(r).toMatchObject({ name: body.name, distanceKm: 11.1, corridorMetres: 1000, from: { name: 'Cuttack' } });
    expect((await h.call('POST', '/v1/planned-routes', accounts(), body)).status).toBe(403);
    expect((await h.call('POST', '/v1/planned-routes', manager(), { ...body, line: [line[0]] })).status).toBe(400);
    expect((await ok(h.call('GET', '/v1/planned-routes?line=none', accounts()))).items[0].line).toBeUndefined();

    const renamed = await ok(h.call('PUT', `/v1/planned-routes/${routeId}`, manager(), { name: 'Cuttack to Jagatpur', corridorMetres: 2000, version: 1 }));
    expect(renamed).toMatchObject({ name: 'Cuttack to Jagatpur', corridorMetres: 2000, version: 2 });
    expect((await h.call('PUT', `/v1/planned-routes/${routeId}`, manager(), { name: 'Old', corridorMetres: 500, version: 1 })).status).toBe(409);
    await ok(h.call('PUT', `/v1/planned-routes/${routeId}`, manager(), { name: body.name, corridorMetres: 1000, version: 2 }));
  });

  it('is set on a trip by those who manage trips, and not once delivered', async () => {
    expect((await ok(h.call('GET', `/v1/trips/${tripId}/route`, admin()))).route).toBeNull();
    const set = await ok(h.call('POST', `/v1/trips/${tripId}/route`, manager(), { plannedRouteId: routeId }));
    expect(set.route.name).toBe(body.name);
    expect((await h.call('POST', `/v1/trips/${tripId}/route`, accounts(), { plannedRouteId: null })).status).toBe(403);
    expect((await h.call('POST', `/v1/trips/${tripId}/route`, manager(), { plannedRouteId: '00000000-0000-4000-8000-000000000000' })).status).toBe(400);

    // An archived route cannot be chosen, but stays on trips that already use it.
    const spare = await ok(h.call('POST', '/v1/planned-routes', manager(), { ...body, name: 'Spare route' }), 201);
    await ok(h.call('POST', `/v1/planned-routes/${spare.id}/active`, manager(), { active: false }));
    expect((await h.call('POST', `/v1/trips/${tripId}/route`, manager(), { plannedRouteId: spare.id })).status).toBe(400);
    expect((await ok(h.call('GET', '/v1/planned-routes', manager()))).items.map((r: any) => r.name)).toEqual([body.name]);
  });

  it('raises an alert when the truck goes off the route on the road', async () => {
    for (const s of ['TRUCK_ARRIVED', 'LOADING', 'LOADED', 'IN_TRANSIT']) await move(tripId, s);
    report([point(0, 20.41, 0.1), point(1, 20.42, 0.3)]);
    expect((await runAlertCheck({ db: h.db, tracking }, at(1))).alerts).toBe(0);
    report([point(2, 20.43, 1.8), point(3, 20.44, 2.2)]);
    expect((await runAlertCheck({ db: h.db, tracking }, at(3))).alerts).toBe(1);
    const alerts = await ok(h.call('GET', '/v1/alerts', manager()));
    const off = alerts.items.find((a: any) => a.kind === 'ROUTE_DEVIATION');
    expect(off.tripId).toBe(tripId);
    expect(off.details).toMatchObject({ route: body.name, offKm: 2.2 });
  });
});
