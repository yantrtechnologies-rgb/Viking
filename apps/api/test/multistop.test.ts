import { beforeAll, describe, expect, it } from 'vitest';
import { reconcileItem } from '@viking/domain';
import { createHarness, platformAdmin, user, type Harness } from './harness.js';

let h: Harness;
let tenant: string;
const admin = () => user('m-admin', 'ops@chilika.test', tenant);

async function ok(res: Promise<{ status: number; body: any }>, status = 200) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body;
}

let n = 0;
async function newTrip(stops: Array<{ kind: string; name: string }>) {
  const hq = (await h.call('GET', '/v1/branches', admin())).body.items[0].id;
  const customerId = (await ok(h.call('POST', '/v1/customers', admin(), { name: `Customer ${++n}` }), 201)).id;
  const vehicleId = (await ok(h.call('POST', '/v1/vehicles', admin(), { branchId: hq, registrationNo: `OD11M${String(1000 + n)}`, vehicleType: 'Truck' }), 201)).id;
  const roles = (await h.call('GET', '/v1/roles', admin())).body.items as Array<{ id: string; name: string }>;
  const driverId = (await ok(h.call('POST', '/v1/users', admin(), { email: `driver${n}@chilika.test`, fullName: `Driver ${n}`, roleIds: [roles.find((r) => r.name === 'DRIVER')!.id] }), 201)).id;
  const trip = await ok(h.call('POST', '/v1/trips', admin(), { customerId, stops }), 201);
  await ok(h.call('POST', `/v1/trips/${trip.id}/assign`, admin(), { vehicleId, driverUserId: driverId, version: trip.version }));
  const detail = await ok(h.call('GET', `/v1/trips/${trip.id}`, admin()));
  return { id: trip.id as string, stops: detail.stops as Array<{ id: string; kind: string; name: string }> };
}

async function moveTo(tripId: string, ...statuses: string[]) {
  for (const s of statuses) {
    const t = await ok(h.call('GET', `/v1/trips/${tripId}`, admin()));
    await ok(h.call('POST', `/v1/trips/${tripId}/status`, admin(), { status: s, version: t.version }));
  }
}

const load = (tripId: string, key: string, stopId: string, lines: Array<[string, number]>) =>
  h.call('POST', `/v1/trips/${tripId}/loading`, admin(), { idempotencyKey: key, stopId, driverAcknowledged: true, lines: lines.map(([tripItemId, qtyGood]) => ({ tripItemId, qtyGood })) });
const drop = (tripId: string, key: string, stopId: string, lines: Array<[string, number, number?]>) =>
  h.call('POST', `/v1/trips/${tripId}/unloading`, admin(), {
    idempotencyKey: key,
    stopId,
    recipientName: 'Receiver',
    lines: lines.map(([tripItemId, qtyGood, qtyDamaged = 0]) => ({ tripItemId, qtyGood, qtyDamaged })),
  });

beforeAll(async () => {
  h = await createHarness();
  tenant = (await ok(h.call('POST', '/v1/platform/tenants', platformAdmin, { name: 'Chilika Movers', slug: 'chilika', admin: { email: 'ops@chilika.test', fullName: 'Ops' } }), 201)).tenant.id;
});

describe('one loading, several deliveries', () => {
  it('splits a load across drops and only reports a shortage once the item is fully delivered', async () => {
    const t = await newTrip([
      { kind: 'PICKUP', name: 'Paradip' },
      { kind: 'DELIVERY', name: 'Cuttack' },
      { kind: 'DELIVERY', name: 'Bhubaneswar' },
    ]);
    const [pickup, cuttack, bbsr] = t.stops;
    // One item delivered in parts at two drops (no single delivery stop).
    const [fert] = (await ok(h.call('POST', `/v1/trips/${t.id}/items`, admin(), { items: [{ description: 'Fertiliser bags', uom: 'BAG', quantity: 200, pickupStopId: pickup!.id }] }), 201)).items;
    await moveTo(t.id, 'TRUCK_ARRIVED');
    await ok(load(t.id, 'L1-one-to-many', pickup!.id, [[fert.id, 200]]), 201);
    await moveTo(t.id, 'LOADING', 'LOADED', 'IN_TRANSIT');

    const first = await ok(drop(t.id, 'D1-cuttack', cuttack!.id, [[fert.id, 120]]), 201);
    expect(first.discrepancies).toEqual([]); // 80 still on the truck: not a shortage yet

    await moveTo(t.id, 'ARRIVED', 'UNLOADING');
    const second = await ok(drop(t.id, 'D2-bhubaneswar', bbsr!.id, [[fert.id, 78]]), 201);
    expect(second.discrepancies).toEqual([]); // still possible that the rest turns up

    await moveTo(t.id, 'UNLOADED'); // end of the trip: 2 bags unaccounted for
    const cargo = await ok(h.call('GET', `/v1/trips/${t.id}/cargo`, admin()));
    expect(cargo.discrepancies.map((d: { kind: string; quantity: number }) => [d.kind, d.quantity])).toEqual([['SHORTAGE', 2]]);
    expect(cargo.pods.map((p: { status: string }) => p.status).sort()).toEqual(['DISPUTED', 'PENDING']);
  });

  it('items with their own drop are closed off at that drop', async () => {
    const t = await newTrip([
      { kind: 'PICKUP', name: 'Angul' },
      { kind: 'DELIVERY', name: 'Dhenkanal' },
      { kind: 'DELIVERY', name: 'Jajpur' },
    ]);
    const [pickup, dhenkanal, jajpur] = t.stops;
    const items = (
      await ok(
        h.call('POST', `/v1/trips/${t.id}/items`, admin(), {
          items: [
            { description: 'Steel coils for Dhenkanal', quantity: 6, pickupStopId: pickup!.id, stopId: dhenkanal!.id },
            { description: 'Steel coils for Jajpur', quantity: 4, pickupStopId: pickup!.id, stopId: jajpur!.id },
          ],
        }),
        201,
      )
    ).items as Array<{ id: string }>;
    await moveTo(t.id, 'TRUCK_ARRIVED');
    await ok(load(t.id, 'L1-angul', pickup!.id, [[items[0]!.id, 6], [items[1]!.id, 4]]), 201);
    await moveTo(t.id, 'LOADING', 'LOADED', 'IN_TRANSIT');
    const d1 = await ok(drop(t.id, 'D1-dhenkanal', dhenkanal!.id, [[items[0]!.id, 5]]), 201);
    expect(d1.discrepancies.map((d: { kind: string; quantity: number }) => [d.kind, d.quantity])).toEqual([['SHORTAGE', 1]]);
  });
});

describe('several loadings, one delivery', () => {
  it('collects goods from two pickups and reconciles them at one drop', async () => {
    const t = await newTrip([
      { kind: 'PICKUP', name: 'Rayagada' },
      { kind: 'PICKUP', name: 'Koraput' },
      { kind: 'DELIVERY', name: 'Visakhapatnam port' },
    ]);
    const [p1, p2, port] = t.stops;
    const items = (
      await ok(
        h.call('POST', `/v1/trips/${t.id}/items`, admin(), {
          items: [
            { description: 'Bauxite bags', quantity: 50, pickupStopId: p1!.id, stopId: port!.id },
            { description: 'Coffee sacks', quantity: 30, pickupStopId: p2!.id, stopId: port!.id },
          ],
        }),
        201,
      )
    ).items as Array<{ id: string }>;
    await moveTo(t.id, 'TRUCK_ARRIVED');
    await ok(load(t.id, 'L1-rayagada', p1!.id, [[items[0]!.id, 50]]), 201);
    // Coffee belongs to the second pickup, not the first.
    expect((await load(t.id, 'L-wrong-stop', p1!.id, [[items[1]!.id, 30]])).status).toBe(400);
    await moveTo(t.id, 'LOADING', 'LOADED', 'IN_TRANSIT');
    await ok(load(t.id, 'L2-koraput', p2!.id, [[items[1]!.id, 30]]), 201); // second pickup while on the road
    await moveTo(t.id, 'ARRIVED');
    const d = await ok(drop(t.id, 'D1-vizag-port', port!.id, [[items[0]!.id, 50], [items[1]!.id, 29, 1]]), 201);
    expect(d.discrepancies.map((x: { kind: string; quantity: number }) => [x.kind, x.quantity])).toEqual([['DAMAGE', 1]]);
  });

  it('refuses stops of the wrong kind', async () => {
    const t = await newTrip([
      { kind: 'PICKUP', name: 'Stop A' },
      { kind: 'DELIVERY', name: 'Stop B' },
    ]);
    const res = await h.call('POST', `/v1/trips/${t.id}/items`, admin(), { items: [{ description: 'Boxes', quantity: 1, pickupStopId: t.stops[1]!.id }] });
    expect(res.status).toBe(400);
  });
});

describe('cumulative reconciliation rule', () => {
  const none = { SHORTAGE: 0, EXCESS: 0 };
  it('waits for the last delivery before calling a shortage', () => {
    expect(reconcileItem({ loaded: 100, deliveredSoFar: [{ good: 60, damaged: 0, rejected: 0 }], deliveryComplete: false, alreadyReported: none })).toEqual([]);
    expect(reconcileItem({ loaded: 100, deliveredSoFar: [{ good: 60, damaged: 0, rejected: 0 }, { good: 38, damaged: 0, rejected: 0 }], deliveryComplete: true, alreadyReported: none })).toEqual([{ kind: 'SHORTAGE', quantity: 2 }]);
  });
  it('reports excess as soon as it appears, and never twice', () => {
    const first = reconcileItem({ loaded: 10, deliveredSoFar: [{ good: 12, damaged: 0, rejected: 0 }], deliveryComplete: false, alreadyReported: none });
    expect(first).toEqual([{ kind: 'EXCESS', quantity: 2 }]);
    expect(reconcileItem({ loaded: 10, deliveredSoFar: [{ good: 12, damaged: 0, rejected: 0 }], deliveryComplete: true, alreadyReported: { SHORTAGE: 0, EXCESS: 2 } })).toEqual([]);
  });
});
