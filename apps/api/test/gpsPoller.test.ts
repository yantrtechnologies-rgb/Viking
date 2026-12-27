import { beforeEach, describe, expect, it, vi } from 'vitest';

// The fetcher reads connections from, and writes results to, the tracking store. Here those
// calls are stand-ins, so what is tested is the fetcher's own judgement: which connections
// to call, what to store, and what to record when a provider fails.
const world = vi.hoisted(() => ({
  connections: [] as any[],
  vehicles: [{ registrationNo: 'OD02AB1234', vehicleId: 'v1' }] as Array<{ registrationNo: string; vehicleId: string }>,
  vehiclesFail: false,
  ingested: [] as any[],
  runs: [] as any[],
}));

vi.mock('../src/aws/integrationIngest.js', () => ({
  listIntegrations: async () => world.connections,
  listTenantVehicles: async () => {
    if (world.vehiclesFail) throw new Error('tracking store unavailable');
    return world.vehicles;
  },
  hasRecentRealPosition: async () => false,
  ingestPayload: async (i: any, payload: any, opts: any) => {
    world.ingested.push({ id: i.id, positions: payload.vehicles?.length ?? 0, dryRun: Boolean(opts?.dryRun), source: opts?.source });
    return { received: payload.vehicles?.length ?? 0, matched: 1, stored: opts?.dryRun ? 0 : 1, duplicates: 0, invalid: 0, unmatched: [] };
  },
  recordRun: async (id: string, run: any) => {
    world.runs.push({ id, ...run });
  },
}));
vi.mock('@aws-sdk/client-secrets-manager', () => ({
  SecretsManagerClient: class { send = async () => ({ SecretString: '{}' }); },
  GetSecretValueCommand: class { constructor(public input: unknown) {} },
}));

const { handler } = await import('../src/aws/gpsPoller.js');

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();
const simulated = (over: Record<string, unknown> = {}) => ({ id: 'c1', tenantId: 't1', fleetOwnerId: null, name: 'Try-out', provider: 'SIMULATED', kind: 'SIMULATED', mapping: {}, pullConfig: null, secretSealed: null, tokenHash: null, status: 'ACTIVE', lastRunAt: null, failures: 0, nextAttemptAt: null, ...over });

beforeEach(() => {
  world.connections = [];
  world.ingested = [];
  world.runs = [];
  world.vehiclesFail = false;
});

describe('the provider fetcher', () => {
  it('calls a connection that is due, stores what comes back and records the run', async () => {
    world.connections = [simulated()];
    expect(await handler()).toEqual({ polled: 1, skipped: 0 });
    expect(world.ingested).toEqual([{ id: 'c1', positions: 1, dryRun: false, source: 'SIMULATED' }]);
    expect(world.runs).toHaveLength(1);
    expect(world.runs[0]).toMatchObject({ id: 'c1', ok: true, stored: 1, test: false, dryRun: false });
  });

  it('leaves alone a connection that ran a moment ago, one that is waiting after a failure, and one that only receives', async () => {
    world.connections = [
      simulated({ id: 'just-ran', lastRunAt: ago(5) }),
      simulated({ id: 'backing-off', lastRunAt: ago(600), failures: 3, nextAttemptAt: new Date(Date.now() + 600_000).toISOString() }),
      simulated({ id: 'webhook', kind: 'PUSH_WEBHOOK', provider: 'VENDOR_PLATFORM_WEBHOOK' }),
    ];
    const out = await handler();
    expect(out.polled).toBe(0);
    expect(world.ingested).toEqual([]);
    expect(world.runs).toEqual([]);
  });

  it('does not call a paused connection, unless someone pressed Test now, and then stores nothing', async () => {
    world.connections = [simulated({ id: 'paused', status: 'PAUSED' })];
    expect((await handler()).polled).toBe(0);
    world.connections = [simulated({ id: 'paused', status: 'PAUSED', testRequestedAt: ago(10), testedAt: null })];
    expect((await handler()).polled).toBe(1);
    expect(world.ingested).toEqual([{ id: 'paused', positions: 1, dryRun: true, source: 'SIMULATED' }]);
    expect(world.runs[0]).toMatchObject({ ok: true, test: true, dryRun: true });
  });

  it('records a failure with when to try again, and carries on with the other connections', async () => {
    world.vehiclesFail = true;
    world.connections = [simulated({ id: 'a', failures: 2 }), simulated({ id: 'b' })];
    expect((await handler()).polled).toBe(2);
    expect(world.ingested).toEqual([]);
    expect(world.runs.map((r) => [r.id, r.ok])).toEqual(expect.arrayContaining([['a', false], ['b', false]]));
    const a = world.runs.find((r) => r.id === 'a');
    expect(a.error).toBe('tracking store unavailable');
    expect(a.plan.failures).toBe(3);
    expect(Date.parse(a.plan.nextAttemptAt)).toBeGreaterThan(Date.now());
    // The longer a connection has been failing, the longer the wait.
    const b = world.runs.find((r) => r.id === 'b');
    expect(Date.parse(a.plan.nextAttemptAt)).toBeGreaterThan(Date.parse(b.plan.nextAttemptAt));
  });
});
