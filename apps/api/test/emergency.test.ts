import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let hq: string;
let driverId: string;
let customer: string;
let truckNo = 0;
const admin = () => user('em-admin', 'owner@balasore.test', tenant);
const driver = () => user('em-driver', 'driver@balasore.test', tenant);
const other = () => user('em-other', 'other@balasore.test', tenant);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
async function trip(assign = true) {
  const t = await ok(h.call('POST', '/v1/trips', admin(), { customerId: customer, freightAmount: 30000, stops: [{ kind: 'PICKUP', name: 'Balasore' }, { kind: 'DELIVERY', name: 'Kolkata' }] }), 201);
  if (assign) {
    const truck = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: `OD01E${String(++truckNo).padStart(4, '0')}`, vehicleType: 'Truck' }), 201)).id;
    await ok(h.call('POST', `/v1/trips/${t.id}/assign`, admin(), { vehicleId: truck, driverUserId: driverId, version: t.version }));
  }
  return t.id as string;
}

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Balasore Carriers', slug: 'balasore-em', admin: { email: 'owner@balasore.test', fullName: 'Owner' } }), 201)).tenant.id;
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@balasore.test', fullName: 'Gopal Driver', phone: '9437000001', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'other@balasore.test', fullName: 'Other Driver', roleIds: [role('DRIVER')] }), 201);
  for (const who of [driver(), other()]) await ok(h.call('GET', '/v1/me', who));
  customer = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Balasore Alloys' }), 201)).id;
});

describe('SOS and breakdown from the driver app', () => {
  it('reaches the office as an open alert with who, where and what', async () => {
    const t = await trip();
    const sos = await ok(h.call('POST', '/v1/emergency', driver(), { tripId: t, kind: 'SOS', lat: 21.49, lng: 86.93 }), 201);
    expect(sos).toEqual({ raised: true, title: 'SOS from Gopal Driver (9437000001)' });
    // Pressing again straight away is the same alarm.
    expect(await ok(h.call('POST', '/v1/emergency', driver(), { tripId: t, kind: 'SOS' }))).toMatchObject({ raised: false });
    const broke = await ok(h.call('POST', '/v1/emergency', driver(), { tripId: t, kind: 'BREAKDOWN', note: 'Rear tyre burst' }), 201);
    expect(broke.title).toBe('Breakdown reported by Gopal Driver (9437000001): Rear tyre burst');

    const open = await ok(h.call('GET', '/v1/alerts?status=OPEN&kind=SOS', admin()));
    expect(open.items).toHaveLength(1);
    expect(open.items[0]).toMatchObject({ kind: 'SOS', lat: 21.49, lng: 86.93, title: 'SOS from Gopal Driver (9437000001)' });
    const inbox = await ok(h.call('GET', '/v1/inbox', admin()));
    expect(inbox.groups.find((g: any) => g.key === 'alerts').items.map((i: any) => i.title.split(',')[0]).sort()).toEqual(['Breakdown', 'SOS']);
    await ok(h.call('POST', '/v1/alerts/acknowledge', admin(), { ids: [open.items[0].id], note: 'Called the driver, police informed' }));
    expect((await ok(h.call('GET', '/v1/alerts?status=OPEN&kind=SOS', admin()))).items).toHaveLength(0);
  });

  it('is only for the crew of a trip that is under way', async () => {
    // The driver is still on the first trip, which is the one under way.
    const t = (await ok(h.call('GET', '/v1/trips', driver()))).items[0].id as string;
    expect((await h.call('POST', '/v1/emergency', other(), { tripId: t, kind: 'SOS' })).status).toBe(404);
    expect((await h.call('POST', '/v1/emergency', driver(), { tripId: t, kind: 'FIRE' })).status).toBe(400);
    const unassigned = await trip(false);
    expect((await h.call('POST', '/v1/emergency', driver(), { tripId: unassigned, kind: 'SOS' })).status).toBe(404);
  });
});
