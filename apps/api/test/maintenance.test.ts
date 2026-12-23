import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let hq: string;
let driverId: string;
let driver2Id: string;
let customer: string;
let truckNo = 0;
const admin = () => user('mt-admin', 'owner@utkal.test', tenant);
const manager = () => user('mt-manager', 'ops@utkal.test', tenant);
const accountant = () => user('mt-accounts', 'accounts@utkal.test', tenant);
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

async function truck(odometerKm = 0) {
  return (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: `OD05M${String(++truckNo).padStart(4, '0')}`, vehicleType: 'Truck', odometerKm }), 201)).id as string;
}
const vehicle = async (id: string) => (await ok(h.call('GET', `/v1/vehicles/${id}`, admin()))) as { status: string; odometerKm: number; version: number };

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Utkal Carriers', slug: 'utkal', admin: { email: 'owner@utkal.test', fullName: 'Owner' } }), 201)).tenant.id;
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@utkal.test', fullName: 'Driver', roleIds: [role('DRIVER')] }), 201)).id;
  driver2Id = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver2@utkal.test', fullName: 'Driver Two', roleIds: [role('DRIVER')] }), 201)).id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@utkal.test', fullName: 'Ops', roleIds: [role('MANAGER')] }), 201);
  await ok(h.call('POST', '/v1/users', admin(), { email: 'accounts@utkal.test', fullName: 'Accounts', roleIds: [role('ACCOUNTANT')] }), 201);
  for (const who of [manager(), accountant(), user('mt-driver', 'driver@utkal.test', tenant), user('mt-driver2', 'driver2@utkal.test', tenant)]) await ok(h.call('GET', '/v1/me', who));
  customer = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Paradip Port' }), 201)).id;
});

describe('service schedules', () => {
  it('shows what is overdue, due soon and not yet recorded, most urgent first', async () => {
    const t = await truck(119_200);
    await ok(h.call('PUT', `/v1/maintenance/vehicles/${t}/schedules`, manager(), { kind: 'GENERAL_SERVICE', everyKm: 20000, everyDays: 180, lastDoneOn: daysAgo(30), lastDoneKm: 100000 }));
    await ok(h.call('PUT', `/v1/maintenance/vehicles/${t}/schedules`, manager(), { kind: 'ENGINE_OIL', everyKm: 10000, lastDoneKm: 105000 }));
    await ok(h.call('PUT', `/v1/maintenance/vehicles/${t}/schedules`, manager(), { kind: 'BATTERY', everyDays: 365 }));
    const m = await ok(h.call('GET', `/v1/maintenance/vehicles/${t}`, admin()));
    expect(m.schedules.map((s: any) => [s.kind, s.due.state, s.due.kmLeft])).toEqual([
      ['ENGINE_OIL', 'OVERDUE', -4200],
      ['GENERAL_SERVICE', 'DUE_SOON', 800],
      ['BATTERY', 'UNKNOWN', null],
    ]);
    // Setting the same service again changes it rather than adding a second one.
    await ok(h.call('PUT', `/v1/maintenance/vehicles/${t}/schedules`, manager(), { kind: 'ENGINE_OIL', everyKm: 15000, lastDoneKm: 105000 }));
    const again = await ok(h.call('GET', `/v1/maintenance/vehicles/${t}`, admin()));
    expect(again.schedules).toHaveLength(3);
    expect(again.schedules.find((s: any) => s.kind === 'ENGINE_OIL').due.state).toBe('DUE_SOON');

    const board = await ok(h.call('GET', '/v1/maintenance/board', accountant()));
    const row = board.items.find((i: any) => i.id === t);
    expect(row.next.kind).toBe('GENERAL_SERVICE');
  });

  it('refuses a schedule without an interval or with a future date, and can remove one', async () => {
    const t = await truck();
    const bad = await h.call('PUT', `/v1/maintenance/vehicles/${t}/schedules`, manager(), { kind: 'TYRES' });
    expect(bad.status).toBe(400);
    const future = await h.call('PUT', `/v1/maintenance/vehicles/${t}/schedules`, manager(), { kind: 'TYRES', everyKm: 50000, lastDoneOn: '2999-01-01' });
    expect(future.status).toBe(400);
    const s = await ok(h.call('PUT', `/v1/maintenance/vehicles/${t}/schedules`, manager(), { kind: 'TYRES', everyKm: 50000, lastDoneKm: 0 }));
    expect((await h.call('DELETE', `/v1/maintenance/schedules/${s.id}`, manager())).status).toBe(204);
    expect((await ok(h.call('GET', `/v1/maintenance/vehicles/${t}`, admin()))).schedules).toEqual([]);
  });

  it('is changed only by those allowed to', async () => {
    const t = await truck();
    expect((await h.call('PUT', `/v1/maintenance/vehicles/${t}/schedules`, accountant(), { kind: 'TYRES', everyKm: 50000 })).status).toBe(403);
    expect((await h.call('POST', '/v1/maintenance/jobs', accountant(), { vehicleId: t, kind: 'TYRES', description: 'Puncture', openedOn: today() })).status).toBe(403);
  });
});

describe('workshop visits', () => {
  it('keeps the truck off trips while it is in, and closing restarts the service interval', async () => {
    const t = await truck(50_000);
    await ok(h.call('PUT', `/v1/maintenance/vehicles/${t}/schedules`, manager(), { kind: 'GENERAL_SERVICE', everyKm: 20000, lastDoneKm: 30000, lastDoneOn: daysAgo(200) }));
    const job = await ok(h.call('POST', '/v1/maintenance/jobs', manager(), { vehicleId: t, kind: 'GENERAL_SERVICE', description: '50,000 km service', workshop: 'Tata Motors, Cuttack', openedOn: daysAgo(2), odometerKm: 50_200 }), 201);
    expect(job.status).toBe('OPEN');
    expect(await vehicle(t)).toMatchObject({ status: 'UNDER_MAINTENANCE', odometerKm: 50_200 });

    const trip = await ok(h.call('POST', '/v1/trips', admin(), { customerId: customer, freightAmount: 20000, stops: [{ kind: 'PICKUP', name: 'Paradip' }, { kind: 'DELIVERY', name: 'Angul' }] }), 201);
    const refused = await h.call('POST', `/v1/trips/${trip.id}/assign`, admin(), { vehicleId: t, driverUserId: driverId, version: trip.version });
    expect(refused.status).toBe(409);

    const board = await ok(h.call('GET', '/v1/maintenance/board', admin()));
    expect(board.items.find((i: any) => i.id === t).openJobs).toHaveLength(1);
    expect(board.summary.inWorkshop).toBeGreaterThanOrEqual(1);

    // Coming back before going in, or with the odometer going backwards, is refused.
    expect((await h.call('POST', `/v1/maintenance/jobs/${job.id}/close`, manager(), { closedOn: daysAgo(5) })).status).toBe(400);
    expect((await h.call('POST', `/v1/maintenance/jobs/${job.id}/close`, manager(), { closedOn: today(), odometerKm: 40_000 })).status).toBe(400);

    const closed = await ok(h.call('POST', `/v1/maintenance/jobs/${job.id}/close`, manager(), { closedOn: today(), partsCost: 8450.5, labourCost: 2200, billNo: 'TM/1123', odometerKm: 50_210 }));
    expect(closed).toMatchObject({ status: 'CLOSED', totalCost: 10650.5, downtimeDays: 3 });
    expect(await vehicle(t)).toMatchObject({ status: 'AVAILABLE', odometerKm: 50_210 });

    const m = await ok(h.call('GET', `/v1/maintenance/vehicles/${t}`, admin()));
    expect(m.schedules[0]).toMatchObject({ lastDoneOn: today(), lastDoneKm: 50_210, due: { state: 'OK', dueKm: 70_210 } });
    expect(m.lastYear).toEqual({ cost: 10650.5, downtimeDays: 3, visits: 1 });

    // A closed visit is a record: it cannot be closed again, cancelled, or changed in the database.
    expect((await h.call('POST', `/v1/maintenance/jobs/${job.id}/cancel`, manager(), { reason: 'Entered twice' })).status).toBe(409);
    await expect(h.asSuperuser(() => h.pg.query(`update maintenance_job set parts_cost = 1 where id = $1`, [job.id]))).rejects.toThrow(/already closed/);
    await expect(h.asSuperuser(() => h.pg.query(`delete from maintenance_job where id = $1`, [job.id]))).rejects.toThrow(/cannot be deleted/);

    // Now the truck can be sent out.
    await ok(h.call('POST', `/v1/trips/${trip.id}/assign`, admin(), { vehicleId: t, driverUserId: driverId, version: trip.version }));
  });

  it('will not take a truck off the road in the middle of a trip, but records a job that keeps it running', async () => {
    const t = await truck();
    const trip = await ok(h.call('POST', '/v1/trips', admin(), { customerId: customer, freightAmount: 20000, stops: [{ kind: 'PICKUP', name: 'Paradip' }, { kind: 'DELIVERY', name: 'Angul' }] }), 201);
    await ok(h.call('POST', `/v1/trips/${trip.id}/assign`, admin(), { vehicleId: t, driverUserId: driver2Id, version: trip.version }));
    const refused = await h.call('POST', '/v1/maintenance/jobs', manager(), { vehicleId: t, kind: 'BRAKES', description: 'Brake shoes', openedOn: today() });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toMatch(/on a trip/);
    const onTheRoad = await ok(h.call('POST', '/v1/maintenance/jobs', manager(), { vehicleId: t, kind: 'ELECTRICAL', description: 'Tail lamp replaced at a dhaba', openedOn: today(), offRoad: false }), 201);
    expect(onTheRoad.downtimeDays).toBe(0);
    expect((await vehicle(t)).status).toBe('ASSIGNED');
  });

  it('puts the truck back only when its last off-road visit ends; a cancelled visit costs nothing', async () => {
    const t = await truck();
    const a = await ok(h.call('POST', '/v1/maintenance/jobs', manager(), { vehicleId: t, kind: 'CLUTCH', description: 'Clutch plate', openedOn: today() }), 201);
    const b = await ok(h.call('POST', '/v1/maintenance/jobs', manager(), { vehicleId: t, kind: 'BODY', description: 'Dent on the tailgate', openedOn: today() }), 201);
    await ok(h.call('POST', `/v1/maintenance/jobs/${a.id}/close`, manager(), { closedOn: today(), labourCost: 1500 }));
    expect((await vehicle(t)).status).toBe('UNDER_MAINTENANCE');
    expect((await h.call('POST', `/v1/maintenance/jobs/${b.id}/cancel`, manager(), { reason: 'no' })).status).toBe(400);
    const cancelled = await ok(h.call('POST', `/v1/maintenance/jobs/${b.id}/cancel`, manager(), { reason: 'Body shop could not take it this week' }));
    expect(cancelled).toMatchObject({ status: 'CANCELLED', downtimeDays: 0 });
    expect((await vehicle(t)).status).toBe('AVAILABLE');
    const m = await ok(h.call('GET', `/v1/maintenance/vehicles/${t}`, admin()));
    expect(m.lastYear).toEqual({ cost: 1500, downtimeDays: 1, visits: 1 });
    const open = await ok(h.call('GET', '/v1/maintenance/jobs?status=CANCELLED', admin()));
    expect(open.items.some((j: any) => j.id === b.id && j.registrationNo)).toBe(true);
  });

  it('counts the month\'s spend on the board', async () => {
    const board = await ok(h.call('GET', '/v1/maintenance/board', admin()));
    expect(board.summary.spentThisMonth).toBe(10650.5 + 1500);
  });
});
