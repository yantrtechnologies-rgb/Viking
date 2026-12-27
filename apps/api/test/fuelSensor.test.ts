import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { TrailPoint } from '../src/context.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let other: string;
let truck: string;
let plain: string;
const admin = () => user('fs-admin', 'ops@baitarani.test', tenant);
const driver = () => user('fs-driver', 'd-1.baitarani@drivers.viking.xolnet.in', tenant);
const stranger = () => user('fs-other', 'ops@elsewhere.test', other);

const T0 = Date.now() - 5 * 3_600_000;
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const rd = (min: number, litres: number, km: number, speed = 45): TrailPoint => ({ ts: at(min), lat: 20 + km / 111, lng: 85, speed, accuracy: 8, source: 'DEVICE', fuelLitres: litres });

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Baitarani Carriers', slug: 'baitarani', admin: { email: 'ops@baitarani.test', fullName: 'Ops' } }), 201)).tenant.id;
  other = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Elsewhere', slug: 'elsewhere', admin: { email: 'ops@elsewhere.test', fullName: 'Ops' } }), 201)).tenant.id;
  await ok(h.call('GET', '/v1/me', stranger()));
  const hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD09BC2001', vehicleType: '12 Wheeler', fuelTankLitres: 300, expectedKmpl: 4 }), 201)).id;
  plain = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD09BC2002', vehicleType: '12 Wheeler' }), 201)).id;
  await ok(h.call('POST', '/v1/drivers', admin(), { fullName: 'Hari', employeeCode: 'D-1' }), 201);
  await ok(h.call('GET', '/v1/me', driver()));
  // 60 km, a fill of 140 litres, a fall of 40 litres while parked, then 40 km more.
  h.trails.set(`${tenant}/${truck}`, [
    rd(0, 120, 0), rd(20, 115, 20), rd(40, 110, 40), rd(60, 105, 60),
    rd(62, 105, 60, 0), rd(66, 180, 60, 0), rd(70, 245, 60, 0), rd(72, 245, 60, 0),
    rd(120, 245, 60, 0), rd(125, 225, 60, 0), rd(130, 205, 60, 0), rd(135, 205, 60, 0),
    rd(160, 200, 80), rd(180, 195, 100),
  ]);
  h.trails.set(`${tenant}/${plain}`, [{ ts: at(0), lat: 20, lng: 85, speed: 40, accuracy: 8, source: 'DEVICE' }, { ts: at(30), lat: 20.2, lng: 85, speed: 40, accuracy: 8, source: 'DEVICE' }]);
});

describe('fuel from the tracker', () => {
  it('shows the tank level, the fill, the sudden drop and the mileage', async () => {
    const r = await ok(h.call('GET', `/v1/vehicles/${truck}/fuel-sensor?hours=24`, admin()));
    expect(r).toMatchObject({ hasData: true, unit: 'LITRES', startLevel: 120, endLevel: 195, usedLitres: 25, distanceFrom: 'GPS', expectedKmpl: 4 });
    expect(r.fills).toHaveLength(1);
    expect(r.fills[0]).toMatchObject({ from: 105, to: 245, amount: 140, entry: null });
    expect(r.drops).toHaveLength(1);
    expect(r.drops[0]).toMatchObject({ from: 245, to: 205, amount: 40 });
    expect(r.distanceKm).toBeGreaterThan(95);
    expect(r.distanceKm).toBeLessThan(105);
    expect(r.kmPerLitre).toBeGreaterThan(3.8);
    expect(r.series.length).toBeGreaterThan(5);
  });

  it('compares the fill with the fuel entry recorded for it', async () => {
    await ok(h.call('POST', '/v1/fuel', admin(), { idempotencyKey: randomUUID(), vehicleId: truck, litres: 170, pricePerLitre: 92, amount: 15640, filledAt: at(75), stationName: 'IOC Angul' }), 201);
    const r = await ok(h.call('GET', `/v1/vehicles/${truck}/fuel-sensor?hours=24`, admin()));
    expect(r.fills[0].entry).toMatchObject({ litres: 170, differenceLitres: 30, withinTolerance: false, stationName: 'IOC Angul' });
    expect(r.unmatchedEntries).toEqual([]);
  });

  it('says so when the tracker sends no fuel readings', async () => {
    const r = await ok(h.call('GET', `/v1/vehicles/${plain}/fuel-sensor`, admin()));
    expect(r).toMatchObject({ hasData: false, fills: [], drops: [], usedLitres: null });
  });

  it('is location history: not for drivers, not across companies, at most seven days, and on the record', async () => {
    expect((await h.call('GET', `/v1/vehicles/${truck}/fuel-sensor`, driver())).status).toBe(403);
    expect((await h.call('GET', `/v1/vehicles/${truck}/fuel-sensor`, stranger())).status).toBe(404);
    expect((await h.call('GET', `/v1/vehicles/${truck}/fuel-sensor?hours=500`, admin())).status).toBe(400);
    const audit = await h.asSuperuser(() => h.pg.query(`select count(*)::int as n from audit_log where action = 'tracking.history_viewed' and entity = 'vehicle' and entity_id = $1`, [truck]));
    expect((audit.rows[0] as { n: number }).n).toBeGreaterThanOrEqual(2);
  });
});
