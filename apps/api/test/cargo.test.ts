import { beforeAll, describe, expect, it } from 'vitest';
import { reconcile } from '@viking/domain';
import type { Claims } from '../src/context.js';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
let tripId: string;
let cementId: string;
let drumsId: string;
let ownerId: string;
let pickupStop: string;
let dropStop: string;
const admin = () => user('c-admin', 'ops@mahanadi.test', tenant);
const driver = () => user('c-driver', 'driver@mahanadi.test', tenant);
const vendor = () => user('c-vendor', 'owner@sahoo.test', tenant);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

async function move(status: string, who: Claims = driver()) {
  const t = await ok(h.call('GET', `/v1/trips/${tripId}`, admin()));
  return ok(h.call('POST', `/v1/trips/${tripId}/status`, who, { status, version: t.version }));
}

async function photo(who: Claims = driver()) {
  return (await ok(h.call('POST', `/v1/trips/${tripId}/evidence`, who, { kind: 'PHOTO', contentType: 'image/jpeg', sizeBytes: 240_000, lat: 20.3, lng: 85.8 }), 201)).evidenceId as string;
}

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Mahanadi Haulage', slug: 'mahanadi', admin: { email: 'ops@mahanadi.test', fullName: 'Ops' } }), 201)).tenant.id;
  const hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const customerId = (await ok(h.call('POST', '/v1/customers', admin(), { name: 'Odisha Cement Works' }), 201)).id;
  ownerId = (await ok(h.call('POST', '/v1/fleet-owners', admin(), { name: 'Sahoo Carriers', phone: '9437222222' }), 201)).id;
  const vehicleId = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: 'OD09C4444', vehicleType: 'Truck', ownership: 'LEASED', ownerId }), 201)).id;
  await ok(h.call('POST', `/v1/fleet-owners/${ownerId}/users`, admin(), { email: 'owner@sahoo.test', fullName: 'Sahoo' }), 201);
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: 'driver@mahanadi.test', fullName: 'Ramesh', roleIds: [roles.find((r) => r.name === 'DRIVER')!.id] }), 201)).id;
  for (const who of [driver(), vendor()]) await ok(h.call('GET', '/v1/me', who));
  const trip = await ok(
    h.call('POST', '/v1/trips', admin(), { customerId, stops: [{ kind: 'PICKUP', name: 'Bargarh plant' }, { kind: 'DELIVERY', name: 'Cuttack depot' }] }),
    201,
  );
  tripId = trip.id;
  const stops = (await ok(h.call('GET', `/v1/trips/${tripId}`, admin()))).stops as Array<{ id: string; kind: string }>;
  pickupStop = stops.find((s) => s.kind === 'PICKUP')!.id;
  dropStop = stops.find((s) => s.kind === 'DELIVERY')!.id;
  await ok(h.call('POST', `/v1/trips/${tripId}/assign`, admin(), { vehicleId, driverUserId: driverId, version: trip.version }));
});

describe('goods on a trip', () => {
  it('the office adds goods with HSN codes and declared values', async () => {
    const res = await ok(
      h.call('POST', `/v1/trips/${tripId}/items`, admin(), {
        items: [
          { description: 'Cement, 50 kg bags', hsnCode: '2523', uom: 'BAG', quantity: 100, declaredValue: 40000, weightKg: 5000, pickupStopId: pickupStop, stopId: dropStop },
          { description: 'Lubricant drums', hsnCode: '2710', uom: 'DRUM', quantity: 10, fragile: true, declaredValue: 25000, pickupStopId: pickupStop, stopId: dropStop },
        ],
      }),
      201,
    );
    [cementId, drumsId] = res.items.map((i: { id: string }) => i.id);
  });

  it('drivers cannot add goods; invalid HSN codes are refused', async () => {
    expect((await h.call('POST', `/v1/trips/${tripId}/items`, driver(), { items: [{ description: 'Extra', quantity: 1 }] })).status).toBe(403);
    expect((await h.call('POST', `/v1/trips/${tripId}/items`, admin(), { items: [{ description: 'Bad', quantity: 1, hsnCode: '12' }] })).status).toBe(400);
  });
});

describe('loading', () => {
  it('cannot be recorded before the truck arrives', async () => {
    const res = await h.call('POST', `/v1/trips/${tripId}/loading`, driver(), {
      idempotencyKey: 'load-too-early-1',
      driverAcknowledged: true,
      lines: [{ tripItemId: cementId, qtyGood: 100 }],
    });
    expect(res.status).toBe(409);
  });

  it('the driver records loading with photos, and a retry from a phone that went offline is recorded once', async () => {
    await move('TRUCK_ARRIVED');
    const pic = await photo();
    const body = {
      idempotencyKey: 'load-OD09C4444-0001',
      driverAcknowledged: true,
      lat: 21.33,
      lng: 83.62,
      evidenceIds: [pic],
      lines: [
        { tripItemId: cementId, qtyGood: 100 },
        { tripItemId: drumsId, qtyGood: 10, conditionNote: 'Sealed' },
      ],
    };
    const first = await ok(h.call('POST', `/v1/trips/${tripId}/loading`, driver(), body), 201);
    const retry = await ok(h.call('POST', `/v1/trips/${tripId}/loading`, driver(), body), 200);
    expect(retry.id).toBe(first.id);
    const cargo = await ok(h.call('GET', `/v1/trips/${tripId}/cargo`, admin()));
    expect(cargo.events).toHaveLength(1);
    expect(cargo.events[0].evidenceIds).toEqual([pic]);
  });

  it('the driver must confirm what was loaded', async () => {
    const res = await h.call('POST', `/v1/trips/${tripId}/loading`, driver(), { idempotencyKey: 'load-no-ack-1', lines: [{ tripItemId: cementId, qtyGood: 1 }] });
    expect(res.status).toBe(400);
  });
});

describe('unloading, discrepancies and proof of delivery', () => {
  let podId: string;

  it('records the hand-over and opens cases for damage and shortage automatically', async () => {
    for (const s of ['LOADING', 'LOADED', 'IN_TRANSIT', 'ARRIVED']) await move(s);
    const res = await ok(
      h.call('POST', `/v1/trips/${tripId}/unloading`, driver(), {
        idempotencyKey: 'unload-OD09C4444-0001',
        stopId: dropStop,
        recipientName: 'Depot store keeper',
        evidenceIds: [await photo()],
        lines: [
          { tripItemId: cementId, qtyGood: 97, qtyDamaged: 2, conditionNote: 'Two bags torn' },
          { tripItemId: drumsId, qtyGood: 10 },
        ],
      }),
      201,
    );
    const found = res.discrepancies.map((d: { kind: string; quantity: number; valueEstimate: number }) => [d.kind, d.quantity, d.valueEstimate]);
    expect(found).toEqual(expect.arrayContaining([['DAMAGE', 2, 800], ['SHORTAGE', 1, 400]]));
    expect(found).toHaveLength(2);
    const cargo = await ok(h.call('GET', `/v1/trips/${tripId}/cargo`, admin()));
    expect(cargo.pods[0].status).toBe('DISPUTED');
    podId = cargo.pods[0].id;
  });

  it('delivery cannot be verified while cases are open', async () => {
    expect((await h.call('POST', `/v1/pods/${podId}/decision`, admin(), { decision: 'VERIFIED' })).status).toBe(409);
  });

  it('cases are investigated with notes and closed with a resolution', async () => {
    const cases = (await ok(h.call('GET', '/v1/discrepancies?status=OPEN', admin()))).items as Array<{ id: string; version: number; kind: string }>;
    expect(cases).toHaveLength(2);
    for (const cs of cases) {
      const inv = await ok(h.call('PATCH', `/v1/discrepancies/${cs.id}`, admin(), { status: 'INVESTIGATING', note: 'Checking loading photos', version: cs.version }));
      expect((await h.call('PATCH', `/v1/discrepancies/${cs.id}`, admin(), { status: 'RESOLVED', note: 'Done', version: inv.version })).status).toBe(400);
      await ok(h.call('PATCH', `/v1/discrepancies/${cs.id}`, admin(), { status: 'RESOLVED', note: 'Customer accepted credit', resolution: 'Charged to transit insurance', version: inv.version }));
    }
    const detail = await ok(h.call('GET', `/v1/discrepancies/${cases[0]!.id}`, admin()));
    expect(detail.notes.map((n: { statusTo: string }) => n.statusTo)).toEqual(['INVESTIGATING', 'RESOLVED']);
  });

  it('verifying the delivery moves the trip to proof of delivery verified', async () => {
    await move('UNLOADING');
    await move('UNLOADED');
    const res = await ok(h.call('POST', `/v1/pods/${podId}/decision`, admin(), { decision: 'VERIFIED', note: 'Photos and signature checked' }));
    expect(res.tripVerified).toBe(true);
    expect((await ok(h.call('GET', `/v1/trips/${tripId}`, admin()))).status).toBe('POD_VERIFIED');
  });

  it('drivers cannot verify deliveries', async () => {
    expect((await h.call('POST', `/v1/pods/${podId}/decision`, driver(), { decision: 'VERIFIED' })).status).toBe(403);
  });
});

describe('evidence and fleet owners', () => {
  it('photos are fetched through short-lived signed links only for people who can see the trip', async () => {
    const cargo = await ok(h.call('GET', `/v1/trips/${tripId}/cargo`, admin()));
    const res = await ok(h.call('GET', `/v1/evidence/${cargo.evidence[0].id}/url`, admin()));
    expect(res.url).toMatch(/signature=get/);
  });

  it('the fleet owner can see cargo on their truck but cannot record anything', async () => {
    const cargo = await ok(h.call('GET', `/v1/trips/${tripId}/cargo`, vendor()));
    expect(cargo.items).toHaveLength(2);
    expect((await h.call('POST', `/v1/trips/${tripId}/evidence`, vendor(), { kind: 'PHOTO', contentType: 'image/jpeg', sizeBytes: 1000 })).status).toBe(403);
  });

  it('the application can never alter or delete evidence records', async () => {
    await expect(h.pg.query(`update evidence_file set s3_key = 'x'`)).rejects.toThrow(/permission denied/);
    await expect(h.pg.query('delete from evidence_file')).rejects.toThrow(/permission denied/);
  });
});

describe('reconciliation rule', () => {
  it('covers every case', () => {
    expect(reconcile(100, { good: 100, damaged: 0, rejected: 0 })).toEqual([]);
    expect(reconcile(100, { good: 95, damaged: 0, rejected: 5 })).toEqual([{ kind: 'REJECTION', quantity: 5 }]);
    expect(reconcile(100, { good: 102, damaged: 0, rejected: 0 })).toEqual([{ kind: 'EXCESS', quantity: 2 }]);
    expect(reconcile(10.5, { good: 10, damaged: 0.25, rejected: 0 })).toEqual([
      { kind: 'DAMAGE', quantity: 0.25 },
      { kind: 'SHORTAGE', quantity: 0.25 },
    ]);
  });
});
