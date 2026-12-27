import { beforeEach, describe, expect, it, vi } from 'vitest';

// The writer talks to DynamoDB. Here a stand-in keeps the two tables in memory and applies the
// same conditions the real tables are asked to apply, so the writer's own rules can be tested.
const store = vi.hoisted(() => ({ telemetry: new Map<string, Record<string, unknown>>(), state: new Map<string, Record<string, unknown>>(), failNext: false }));

vi.mock('@aws-sdk/lib-dynamodb', async () => {
  const { ConditionalCheckFailedException } = await import('@aws-sdk/client-dynamodb');
  class PutCommand { constructor(public input: any) {} }
  class UpdateCommand { constructor(public input: any) {} }
  const refuse = () => new ConditionalCheckFailedException({ message: 'The conditional request failed', $metadata: {} });
  const send = async (cmd: any) => {
    if (store.failNext) {
      store.failNext = false;
      throw new Error('ProvisionedThroughputExceededException');
    }
    if (cmd instanceof PutCommand) {
      const key = `${cmd.input.Item.pk}|${cmd.input.Item.sk}`;
      if (store.telemetry.has(key)) throw refuse();
      store.telemetry.set(key, cmd.input.Item);
      return {};
    }
    const key = JSON.stringify(cmd.input.Key);
    const v = cmd.input.ExpressionAttributeValues;
    const old = store.state.get(key);
    if (old && !(String(old.deviceTs) < v[':ts'])) throw refuse();
    const next: Record<string, unknown> = { ...(old ?? {}), lat: v[':lat'], lng: v[':lng'], speed: v[':spd'], deviceTs: v[':ts'], source: v[':src'], deviceId: v[':dev'] };
    for (const k of Object.keys(v)) if (k.startsWith(':x_')) next[k.slice(3)] = v[k];
    if (Object.keys(v).some((k) => k.startsWith(':x_'))) next.telemetryTs = v[':ts'];
    store.state.set(key, next);
    return {};
  };
  return { DynamoDBDocumentClient: { from: () => ({ send }) }, PutCommand, UpdateCommand };
});

const { storePoints } = await import('../src/aws/telemetryWriter.js');

const truck = { tenantId: 't1', vehicleId: 'v1', ownerId: null, deviceId: 'IMEI-1', source: 'DEVICE' as const };
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const latest = () => [...store.state.values()][0]!;

beforeEach(() => {
  store.telemetry.clear();
  store.state.clear();
  store.failNext = false;
});

describe('storing positions', () => {
  it('keeps each position once, however often it is sent', async () => {
    const points = [{ ts: at(3), lat: 20.1, lng: 85.1 }, { ts: at(2), lat: 20.2, lng: 85.2 }];
    expect(await storePoints(truck, points)).toMatchObject({ stored: 2, duplicates: 0, rejected: [] });
    expect(await storePoints(truck, points)).toMatchObject({ stored: 0, duplicates: 2 });
    expect(store.telemetry.size).toBe(2);
  });

  it('refuses positions with no fix, in the future or too old, and says why', async () => {
    const r = await storePoints(truck, [
      { ts: at(1), lat: 0, lng: 0 },
      { ts: new Date(Date.now() + 3_600_000).toISOString(), lat: 20, lng: 85 },
      { ts: at(60 * 24 * 30), lat: 20, lng: 85 },
      { ts: at(1), lat: 20, lng: 85, valid: false },
      { ts: at(1), lat: 20.5, lng: 85.5 },
    ]);
    expect(r.stored).toBe(1);
    expect(r.rejected.map((x) => x.reason)).toEqual(['no GPS fix (0,0)', 'time is in the future', 'older than the back-fill window', 'the tracker reported no valid GPS fix']);
  });

  it('moves the latest position forward to the newest point in a batch', async () => {
    await storePoints(truck, [{ ts: at(5), lat: 20.1, lng: 85.1, speed: 30 }, { ts: at(1), lat: 20.3, lng: 85.3, speed: 55 }, { ts: at(3), lat: 20.2, lng: 85.2, speed: 40 }]);
    expect(latest()).toMatchObject({ lat: 20.3, lng: 85.3, speed: 55, source: 'DEVICE', deviceId: 'IMEI-1' });
  });

  it('a tracker catching up on old positions fills the trail without moving the truck back', async () => {
    await storePoints(truck, [{ ts: at(1), lat: 20.9, lng: 85.9 }]);
    const r = await storePoints(truck, [{ ts: at(40), lat: 20.1, lng: 85.1 }, { ts: at(30), lat: 20.2, lng: 85.2 }]);
    expect(r.stored).toBe(2);
    expect(store.telemetry.size).toBe(3);
    expect(latest()).toMatchObject({ lat: 20.9, lng: 85.9 });
  });

  it('keeps the last known odometer and fuel when a later position does not carry them', async () => {
    await storePoints(truck, [{ ts: at(5), lat: 20.1, lng: 85.1, odometerKm: 120_500, fuelLevelPct: 62, ignition: true }]);
    await storePoints(truck, [{ ts: at(2), lat: 20.2, lng: 85.2 }]);
    expect(latest()).toMatchObject({ lat: 20.2, odometerKm: 120_500, fuelLevelPct: 62, ignition: true });
    // What a position does not carry is not written as zero or null on the trail either.
    const second = [...store.telemetry.values()].find((p) => p.lat === 20.2)!;
    expect(second.odometerKm).toBeUndefined();
    expect(second.fuelLevelPct).toBeUndefined();
  });

  it('lets a real storage failure surface, so the sender tries again', async () => {
    store.failNext = true;
    await expect(storePoints(truck, [{ ts: at(1), lat: 20.1, lng: 85.1 }])).rejects.toThrow(/Throughput/);
  });
});
