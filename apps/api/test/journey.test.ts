import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let other: string;
let truck: string;
let driverId: string;
let tripId: string;
const admin = () => user('j-admin', 'ops@subarna.test', tenant);
const driver = () => user('j-driver', 'd-1.subarna@drivers.viking.xolnet.in', tenant);
const stranger = () => user('j-other', 'ops@nowhere.test', other);

const T0 = Date.now() - 6 * 3_600_000;
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
const move = async (status: string, minutes: number) => {
  const t = await ok(h.call('GET', `/v1/trips/${tripId}`, admin()));
  await ok(h.call('POST', `/v1/trips/${tripId}/status`, admin(), { status, version: t.version, happenedAt: at(minutes) }));
};

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Subarna Lines', slug: 'subarna', admin: { email: 'ops@subarna.test', fullName: 'Ops' } }), 201)).tenant.id;
  other = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Nowhere', slug: 'nowhere', admin: { email: 'ops@nowhere.test', fullName: 'Ops' } }), 201)).tenant.id;
  await ok(h.call('GET', '/v1/me', stranger()));
  const hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD11SL1001', vehicleType: '12 Wheeler' }), 201)).id;
  driverId = (await ok(h.call('POST', '/v1/drivers', admin(), { fullName: 'Hari', employeeCode: 'D-1' }), 201)).id;
  await ok(h.call('GET', '/v1/me', driver()));
  const trip = await ok(
    h.call('POST', '/v1/trips', admin(), {
      tripType: 'EMPTY_MOVEMENT',
      goodsSummary: 'Empty run',
      plannedStart: at(0),
      stops: [
        { kind: 'PICKUP', name: 'Cuttack', lat: 20.46, lng: 85.88 },
        { kind: 'DELIVERY', name: 'Paradip', lat: 20.31, lng: 86.6 },
      ],
    }),
    201,
  );
  tripId = trip.id;
});

describe('a trip\'s journey from GPS', () => {
  it('has nothing to show before a truck is assigned, or before it reaches the pickup', async () => {
    expect(await ok(h.call('GET', `/v1/trips/${tripId}/journey`, admin()))).toMatchObject({ started: false, reason: 'No truck is assigned yet' });
    const t = await ok(h.call('GET', `/v1/trips/${tripId}`, admin()));
    await ok(h.call('POST', `/v1/trips/${tripId}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: t.version }));
    expect(await ok(h.call('GET', `/v1/trips/${tripId}/journey`, admin()))).toMatchObject({ started: false, reason: 'The truck has not reached the pickup point yet' });
  });

  it('adds up what the truck did between reaching the pickup and unloading, and nothing outside it', async () => {
    // The booking and assignment happened this morning (a stage is never timed before the one before it).
    await h.asSuperuser(() => h.pg.query('update trip_status_history set created_at = $1 where trip_id = $2', [at(0), tripId]));
    await move('TRUCK_ARRIVED', 60);
    // One point a minute heading east; 0.01 degree of longitude here is about 1.04 km.
    const points = [
      // Before the trip started: must not count.
      { ts: at(30), lat: 20.46, lng: 85.5, speed: 50, accuracy: 10, source: 'DEVICE' as const },
      ...Array.from({ length: 21 }, (_, i) => ({ ts: at(60 + i), lat: 20.46, lng: 85.88 + i * 0.01, speed: 62, accuracy: 10, source: 'DEVICE' as const })),
    ];
    h.trails.set(`${tenant}/${truck}`, points);
    const j = await ok(h.call('GET', `/v1/trips/${tripId}/journey`, admin()));
    expect(j.started).toBe(true);
    expect(j.ongoing).toBe(true);
    expect(j.summary.pointsUsed).toBe(21);
    expect(j.summary.distanceKm).toBeGreaterThan(20);
    expect(j.summary.distanceKm).toBeLessThan(22);
    expect(j.summary.drivingMinutes).toBe(20);
    expect(j.summary.idleMinutes).toBeNull();
    expect(j.track).toHaveLength(21);
    expect(j.track[0]).toEqual({ ts: at(60), lat: 20.46, lng: 85.88, speed: 62 });
    // No planned route on this trip: nothing to compare, and no arrival estimate.
    expect(j.planned).toBeNull();
    expect(j.differenceKm).toBeNull();
    expect(j.eta).toBeNull();
  });

  it('leaves a record each time it is looked at', async () => {
    const audit = await ok(h.call('GET', '/v1/audit', admin()));
    const looks = audit.items.filter((a: { action: string; entityId: string }) => a.action === 'tracking.history_viewed' && a.entityId === tripId);
    expect(looks.length).toBeGreaterThanOrEqual(1);
  });

  it('is not shown to a driver, even on their own trip, or to another company', async () => {
    expect((await h.call('GET', `/v1/trips/${tripId}`, driver())).status).toBe(200);
    expect((await h.call('GET', `/v1/trips/${tripId}/journey`, driver())).status).toBe(403);
    expect((await h.call('GET', `/v1/trips/${tripId}/journey`, stranger())).status).toBe(404);
  });
});

describe('GPS check before billing', () => {
  it('sets the time at a marked place beside the waiting time the stages record', async () => {
    await move('LOADING', 70);
    await move('LOADED', 240);
    const g = await ok(h.call('POST', '/v1/geofences', admin(), { name: 'Cuttack yard', purpose: 'DEPOT', lat: 20.46, lng: 85.88, radiusMetres: 500, alertOnEnter: false, alertOnExit: false }), 201);
    // No marked place visited yet: GPS cannot say anything about the wait.
    const before = await ok(h.call('GET', `/v1/trips/${tripId}/gps-review`, admin()));
    expect(before.waiting).toHaveLength(1);
    expect(before.waiting[0]).toMatchObject({ place: 'LOADING', stageHours: 3, gpsHours: null, verdict: 'NO_GPS' });
    await h.asSuperuser(() =>
      h.pg.query('insert into geofence_visit (tenant_id, vehicle_id, geofence_id, trip_id, entered_at, left_at, minutes) values ($1, $2, $3, $4, $5, $6, 54)', [tenant, truck, g.id, tripId, at(66), at(120)]),
    );
    const r = await ok(h.call('GET', `/v1/trips/${tripId}/gps-review`, admin()));
    expect(r.waiting[0]).toMatchObject({ stageHours: 3, gpsHours: 0.9, differenceHours: -2.1, verdict: 'GPS_SHORTER', places: ['Cuttack yard'] });
    expect(r.visits).toHaveLength(1);
    // Nothing to compare the distance with: no priced distance, no planned route, and still on the road.
    expect(r.distance).toMatchObject({ billedKm: null, plannedKm: null, verdict: 'NOTHING_TO_COMPARE' });
    expect(r.distance.gpsKm).toBeGreaterThan(20);
  });

  it('is for the office only', async () => {
    expect((await h.call('GET', `/v1/trips/${tripId}/gps-review`, driver())).status).toBe(403);
    expect((await h.call('GET', `/v1/trips/${tripId}/gps-review`, stranger())).status).toBe(404);
  });
});

describe('GPS help on a trip', () => {
  let yardId: string;
  it('offers the next stage with the time the truck left the place, for a person to confirm', async () => {
    yardId = (await ok(h.call('GET', '/v1/geofences', admin()))).items[0].id;
    expect((await ok(h.call('GET', `/v1/trips/${tripId}/stage-suggestion`, admin()))).suggestion).toBeNull();
    await h.asSuperuser(() =>
      h.pg.query('insert into geofence_visit (tenant_id, vehicle_id, geofence_id, trip_id, entered_at, left_at, minutes) values ($1, $2, $3, $4, $5, $6, 25)', [tenant, truck, yardId, tripId, at(230), at(255)]),
    );
    const { suggestion } = await ok(h.call('GET', `/v1/trips/${tripId}/stage-suggestion`, admin()));
    expect(suggestion).toMatchObject({ status: 'IN_TRANSIT', at: at(255), place: 'Cuttack yard', what: 'LEFT' });
    expect((await h.call('GET', `/v1/trips/${tripId}/stage-suggestion`, driver())).status).toBe(403);
    // Confirming it is an ordinary stage change at that time.
    await ok(h.call('POST', `/v1/trips/${tripId}/status`, admin(), { status: suggestion.status, version: suggestion.version, happenedAt: suggestion.at }));
    expect((await ok(h.call('GET', `/v1/trips/${tripId}`, admin()))).status).toBe('IN_TRANSIT');
  });

  it('lets the office set, change and clear when a delivery is expected, until the trip finishes', async () => {
    const t = await ok(h.call('GET', `/v1/trips/${tripId}`, admin()));
    const drop = t.stops.find((s: any) => s.kind === 'DELIVERY');
    const pickup = t.stops.find((s: any) => s.kind === 'PICKUP');
    const saved = await ok(h.call('PUT', `/v1/trips/${tripId}/stops/${drop.id}/expected`, admin(), { plannedAt: at(600) }));
    expect(new Date(saved.plannedAt).toISOString()).toBe(at(600));
    expect((await h.call('PUT', `/v1/trips/${tripId}/stops/${pickup.id}/expected`, admin(), { plannedAt: at(600) })).status).toBe(400);
    expect((await h.call('PUT', `/v1/trips/${tripId}/stops/${drop.id}/expected`, driver(), { plannedAt: at(600) })).status).toBe(403);
    expect((await ok(h.call('PUT', `/v1/trips/${tripId}/stops/${drop.id}/expected`, admin(), { plannedAt: null }))).plannedAt).toBeNull();
  });

  it('keeps the GPS distance on the trip once it has unloaded', async () => {
    await move('ARRIVED', 300);
    await move('UNLOADING', 310);
    await move('UNLOADED', 330);
    const t = await ok(h.call('GET', `/v1/trips/${tripId}`, admin()));
    expect(t.gpsKm).toBeGreaterThan(20);
    expect(t.gpsKm).toBeLessThan(22);
    expect(t.gpsDrivingMinutes).toBe(20);
    const drop = t.stops.find((s: any) => s.kind === 'DELIVERY');
    expect((await h.call('PUT', `/v1/trips/${tripId}/stops/${drop.id}/expected`, admin(), { plannedAt: at(600) })).status).toBe(409);
  });
});
