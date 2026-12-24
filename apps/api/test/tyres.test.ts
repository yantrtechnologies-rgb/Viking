import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let hq: string;
let truckNo = 0;
let serial = 0;
const admin = () => user('ty-admin', 'owner@kalinga.test', tenant);
const manager = () => user('ty-manager', 'ops@kalinga.test', tenant);
const accountant = () => user('ty-accounts', 'accounts@kalinga.test', tenant);
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}
async function truck(odometerKm = 0) {
  return (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: `OD05T${String(++truckNo).padStart(4, '0')}`, vehicleType: 'Truck', odometerKm }), 201)).id as string;
}
async function tyre(extra: Record<string, unknown> = {}) {
  return ok(h.call('POST', '/v1/tyres', manager(), { serialNo: `KT${String(++serial).padStart(5, '0')}`, brand: 'MRF', size: '10.00R20', purchasedOn: daysAgo(60), cost: 24000, expectedLifeKm: 60000, ...extra }), 201);
}
const get = (id: string) => ok(h.call('GET', `/v1/tyres/${id}`, manager()));
const odometer = async (id: string) => (await ok(h.call('GET', `/v1/vehicles/${id}`, admin()))).odometerKm as number;

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Kalinga Tyres Test', slug: 'kalinga-ty', admin: { email: 'owner@kalinga.test', fullName: 'Owner' } }), 201)).tenant.id;
  hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const role = (n: string) => roles.find((r) => r.name === n)!.id;
  await ok(h.call('POST', '/v1/users', admin(), { email: 'ops@kalinga.test', fullName: 'Ops', roleIds: [role('MANAGER')] }), 201);
  await ok(h.call('POST', '/v1/users', admin(), { email: 'accounts@kalinga.test', fullName: 'Accounts', roleIds: [role('ACCOUNTANT')] }), 201);
  for (const who of [manager(), accountant()]) await ok(h.call('GET', '/v1/me', who));
});

describe('tyres', () => {
  it('records a tyre once per serial number, and only for people who run maintenance', async () => {
    const t = await tyre({ serialNo: ' kt first 1 ' });
    expect(t).toMatchObject({ serialNo: 'KTFIRST1', status: 'IN_STOCK', totalCost: 24000, lifeKm: 0, wear: 'OK', costPerKm: null });
    const dupe = await h.call('POST', '/v1/tyres', manager(), { serialNo: 'ktfirst1', brand: 'MRF', size: '10.00R20', purchasedOn: daysAgo(1), cost: 1, expectedLifeKm: 60000 });
    expect(dupe.status).toBe(409);
    expect((await h.call('POST', '/v1/tyres', accountant(), { serialNo: 'KTX', brand: 'MRF', size: '10.00R20', purchasedOn: daysAgo(1), cost: 1, expectedLifeKm: 60000 })).status).toBe(403);
    expect((await h.call('POST', '/v1/tyres', manager(), { serialNo: 'KTFUT', brand: 'MRF', size: '10.00R20', purchasedOn: '2099-01-01', cost: 1, expectedLifeKm: 60000 })).status).toBe(400);
    expect((await get(t.id)).events.map((e: any) => e.kind)).toEqual(['PURCHASED']);
  });

  it('follows a tyre on a truck: it runs with the odometer, one tyre per wheel', async () => {
    const v = await truck(100_000);
    const a = await tyre();
    const b = await tyre();
    const fitted = await ok(h.call('POST', `/v1/tyres/${a.id}/fit`, manager(), { vehicleId: v, position: '1L', on: daysAgo(30) }));
    expect(fitted).toMatchObject({ status: 'FITTED', positionLabel: 'Front left', fittedKm: 100_000, lifeKm: 0 });

    const clash = await h.call('POST', `/v1/tyres/${b.id}/fit`, manager(), { vehicleId: v, position: '1L', on: daysAgo(29) });
    expect(clash.status).toBe(409);
    expect(clash.body.message).toContain(a.serialNo);
    expect((await h.call('POST', `/v1/tyres/${a.id}/fit`, manager(), { vehicleId: v, position: '1R', on: daysAgo(29) })).status).toBe(409);
    expect((await h.call('POST', `/v1/tyres/${b.id}/fit`, manager(), { vehicleId: v, position: '1R', on: daysAgo(90) })).status).toBe(400);
    // A later reading at fitting brings the truck's odometer up to date.
    await ok(h.call('POST', `/v1/tyres/${b.id}/fit`, manager(), { vehicleId: v, position: '1R', on: daysAgo(20), odometerKm: 104_000 }));
    expect(await odometer(v)).toBe(104_000);
    expect(await get(a.id)).toMatchObject({ lifeKm: 4_000, totalKm: 4_000, costPerKm: 6 });

    const onTruck = await ok(h.call('GET', `/v1/tyres?vehicleId=${v}`, manager()));
    expect(onTruck.items.map((t: any) => t.position).sort()).toEqual(['1L', '1R']);
  });

  it('adds up distance at removal, and refuses an odometer that goes back', async () => {
    const v = await truck(50_000);
    const t = await tyre();
    await ok(h.call('POST', `/v1/tyres/${t.id}/fit`, manager(), { vehicleId: v, position: '2LO', on: daysAgo(40) }));
    expect((await h.call('POST', `/v1/tyres/${t.id}/remove`, manager(), { on: daysAgo(10), odometerKm: 49_000, reason: 'ROTATION', to: 'STOCK' })).status).toBe(400);
    expect((await h.call('POST', `/v1/tyres/${t.id}/remove`, manager(), { on: daysAgo(50), odometerKm: 60_000, reason: 'ROTATION', to: 'STOCK' })).status).toBe(400);
    const off = await ok(h.call('POST', `/v1/tyres/${t.id}/remove`, manager(), { on: daysAgo(10), odometerKm: 62_000, reason: 'ROTATION', to: 'STOCK' }));
    expect(off).toMatchObject({ status: 'IN_STOCK', vehicleId: null, position: null, lifeKm: 12_000, totalKm: 12_000, costPerKm: 2 });
    expect(await odometer(v)).toBe(62_000);
    expect((await h.call('POST', `/v1/tyres/${t.id}/remove`, manager(), { on: daysAgo(9), reason: 'WORN', to: 'STOCK' })).status).toBe(409);

    // Fitted again elsewhere, it keeps what it ran before.
    const v2 = await truck(10_000);
    await ok(h.call('POST', `/v1/tyres/${t.id}/fit`, manager(), { vehicleId: v2, position: 'SPARE', on: daysAgo(5) }));
    await ok(h.call('PATCH', `/v1/vehicles/${v2}`, admin(), { odometerKm: 13_000, version: (await ok(h.call('GET', `/v1/vehicles/${v2}`, admin()))).version }));
    expect(await get(t.id)).toMatchObject({ lifeKm: 15_000, totalKm: 15_000 });
    const history = (await get(t.id)).events.map((e: any) => e.kind);
    expect(history).toEqual(['FITTED', 'REMOVED', 'FITTED', 'PURCHASED']);
  });

  it('flags worn and low-tread tyres and lists them first', async () => {
    const v = await truck(0);
    const worn = await tyre({ expectedLifeKm: 5000 });
    const low = await tyre();
    const fine = await tyre();
    await ok(h.call('POST', `/v1/tyres/${worn.id}/fit`, manager(), { vehicleId: v, position: '3LO', on: daysAgo(20), odometerKm: 0 }));
    await ok(h.call('POST', `/v1/tyres/${low.id}/fit`, manager(), { vehicleId: v, position: '3LI', on: daysAgo(20), odometerKm: 0 }));
    await ok(h.call('POST', `/v1/tyres/${fine.id}/fit`, manager(), { vehicleId: v, position: '3RI', on: daysAgo(20), odometerKm: 6_000 }));
    const checked = await ok(h.call('POST', `/v1/tyres/${low.id}/inspect`, manager(), { on: daysAgo(2), treadMm: 2.5, pressurePsi: 110 }));
    expect(checked).toMatchObject({ treadMm: 2.5, wear: 'LOW_TREAD' });
    // An older reading entered late is kept in the history but does not replace the latest one.
    expect(await ok(h.call('POST', `/v1/tyres/${low.id}/inspect`, manager(), { on: daysAgo(10), treadMm: 6 }))).toMatchObject({ treadMm: 2.5 });
    const list = await ok(h.call('GET', `/v1/tyres?vehicleId=${v}`, manager()));
    expect(list.items.map((t: any) => t.wear)).toEqual(['LOW_TREAD', 'WORN_OUT', 'OK']);
    expect(list.summary.needAttention).toBeGreaterThanOrEqual(2);
    expect((await h.call('GET', '/v1/tyres?status=NOPE', manager())).status).toBe(400);
    // They wait in the inbox of whoever looks after maintenance, the most urgent first.
    const inTray = (await ok(h.call('GET', '/v1/inbox', manager()))).groups.find((g: any) => g.key === 'tyres');
    expect(inTray.items.slice(0, 2).map((i: any) => i.title.split(',')[0])).toEqual(['Low tread', 'Past its expected life']);
    expect(inTray.items[0].detail).toBe(`Tyre ${low.serialNo}: tread 2.5 mm`);
    expect((await ok(h.call('GET', '/v1/inbox', accountant()))).groups.find((g: any) => g.key === 'tyres')).toBeUndefined();
  });

  it('retreads start a new life and add to the cost; a scrapped tyre is closed for good', async () => {
    const v = await truck(0);
    const t = await tyre({ cost: 20000, expectedLifeKm: 50000 });
    await ok(h.call('POST', `/v1/tyres/${t.id}/fit`, manager(), { vehicleId: v, position: '1L', on: daysAgo(50), odometerKm: 0 }));
    expect((await h.call('POST', `/v1/tyres/${t.id}/send-for-retread`, manager(), { on: daysAgo(9) })).status).toBe(409);
    expect((await h.call('POST', `/v1/tyres/${t.id}/scrap`, manager(), { on: daysAgo(9), reason: 'Sidewall cut' })).status).toBe(409);
    const away = await ok(h.call('POST', `/v1/tyres/${t.id}/remove`, manager(), { on: daysAgo(10), odometerKm: 50_000, reason: 'WORN', to: 'RETREAD' }));
    expect(away).toMatchObject({ status: 'AT_RETREAD', lifeKm: 50_000, wear: 'WORN_OUT' });
    expect((await h.call('POST', `/v1/tyres/${t.id}/fit`, manager(), { vehicleId: v, position: '1L', on: daysAgo(9) })).status).toBe(409);
    const back = await ok(h.call('POST', `/v1/tyres/${t.id}/retread-done`, manager(), { on: daysAgo(3), cost: 5000, expectedLifeKm: 30000 }));
    expect(back).toMatchObject({ status: 'IN_STOCK', retreadCount: 1, totalCost: 25000, lifeKm: 0, totalKm: 50_000, kmLeft: 30_000, wear: 'OK', costPerKm: 0.5 });

    const gone = await ok(h.call('POST', `/v1/tyres/${t.id}/scrap`, manager(), { on: daysAgo(1), reason: 'Sidewall cut in the yard' }));
    expect(gone).toMatchObject({ status: 'SCRAPPED', scrapReason: 'Sidewall cut in the yard' });
    for (const [path, body] of [
      ['fit', { vehicleId: v, position: '1L', on: today() }],
      ['inspect', { on: today(), treadMm: 5 }],
      ['scrap', { on: today(), reason: 'Again' }],
    ] as const) {
      expect((await h.call('POST', `/v1/tyres/${t.id}/${path}`, manager(), body)).status, path).toBe(409);
    }
    // The database itself refuses changes to a scrapped tyre, deletions, and edits to history.
    await expect(h.asSuperuser(() => h.pg.query(`update tyre set brand = 'X' where id = $1`, [t.id]))).rejects.toThrow(/scrapped/);
    await expect(h.asSuperuser(() => h.pg.query(`delete from tyre where id = $1`, [t.id]))).rejects.toThrow(/cannot be deleted/);
    const removedStraightToScrap = await tyre();
    await ok(h.call('POST', `/v1/tyres/${removedStraightToScrap.id}/fit`, manager(), { vehicleId: v, position: '1R', on: daysAgo(5) }));
    expect(await ok(h.call('POST', `/v1/tyres/${removedStraightToScrap.id}/remove`, manager(), { on: daysAgo(1), reason: 'DAMAGE', to: 'SCRAP', note: 'Burst on NH16' }))).toMatchObject({ status: 'SCRAPPED', scrapReason: 'Burst on NH16' });
  });

  it('compares brands by cost per km', async () => {
    const v = await truck(0);
    const cheap = await tyre({ brand: 'Apollo', cost: 10000 });
    await ok(h.call('POST', `/v1/tyres/${cheap.id}/fit`, manager(), { vehicleId: v, position: '2LO', on: daysAgo(30), odometerKm: 0 }));
    await ok(h.call('POST', `/v1/tyres/${cheap.id}/remove`, manager(), { on: daysAgo(1), odometerKm: 40_000, reason: 'ROTATION', to: 'STOCK' }));
    const { brands, summary } = await ok(h.call('GET', '/v1/tyres', manager()));
    expect(brands[0]).toMatchObject({ brand: 'Apollo', tyres: 1, totalKm: 40_000, costPerKm: 0.25 });
    expect(brands.find((b: any) => b.brand === 'MRF').tyres).toBeGreaterThan(5);
    expect(summary.scrapped).toBe(2);
  });
});
