/**
 * Provider adapters. Every telematics source goes through one of these, so adding a provider
 * means adding an adapter here and an entry in the catalogue (domain/telematics.ts), not
 * touching the fetcher, the ingest or the screens.
 *
 * An adapter only declares the operations it really performs. A provider whose own API has not
 * been documented to us yet runs on the generic adapters; nothing here guesses at endpoints.
 */
import {
  classifyHttpFailure,
  providerEntry,
  retryAfterSeconds,
  simulatedPosition,
  SIMULATED_MAPPING,
  type ConnectionState,
  type FieldMapping,
} from '@viking/domain';

export interface ConnectionRecord {
  id: string;
  tenantId: string;
  fleetOwnerId: string | null;
  name: string;
  provider?: string;
  kind: 'PUSH_WEBHOOK' | 'PULL_API' | 'SIMULATED';
  mapping: FieldMapping;
  pullConfig: { url: string; method: 'GET' | 'POST'; authHeader: string; authPrefix: string; body?: string; everySeconds?: number } | null;
  secretSealed: string | null;
  tokenHash: string | null;
  status: 'ACTIVE' | 'PAUSED';
}

/** A provider said no, or could not be reached. Carries what that means for the connection. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly kind: Exclude<ConnectionState, 'OK'>,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

export interface FetchContext {
  /** The opened API key, for adapters that need one. Never logged. */
  secret?: string;
  nowMs: number;
  /** The company's trucks, for adapters that produce data per truck. */
  vehicles(): Promise<Array<{ registrationNo: string; vehicleId: string }>>;
  /** True when a real tracker or phone reported for this truck recently. */
  hasRecentRealPosition(vehicleId: string): Promise<boolean>;
  fetch: typeof fetch;
}

export interface Batch {
  payload: unknown;
  mapping: FieldMapping;
  /** How the positions are labelled once stored. */
  source: 'DEVICE' | 'SIMULATED';
}

export interface TelematicsAdapter {
  key: 'GENERIC_API' | 'GENERIC_WEBHOOK' | 'SIMULATED';
  /** What this adapter can do; anything false is reported as unavailable, never faked. */
  operations: {
    fetchLatest: boolean;
    testConnection: boolean;
    receiveWebhook: boolean;
    listVehicles: boolean;
    fetchHistory: boolean;
    refreshCredentials: boolean;
  };
  /** Asks the provider for current positions. */
  fetchLatest?(c: ConnectionRecord, ctx: FetchContext): Promise<Batch>;
  /** Turns a pushed body into a batch. The sender has already been verified. */
  receiveWebhook?(c: ConnectionRecord, payload: unknown): Batch;
}

const MAX_RESPONSE_BYTES = 5_000_000;

/**
 * Reads a response body, stopping as soon as it passes the limit. The whole answer is never
 * held in memory first: one provider's oversized answer must not take down the poller that
 * every company shares. Returns null when the answer is too large.
 */
export async function readLimited(res: Response, maxBytes: number): Promise<string | null> {
  const declared = Number(res.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const genericApi: TelematicsAdapter = {
  key: 'GENERIC_API',
  operations: { fetchLatest: true, testConnection: true, receiveWebhook: false, listVehicles: false, fetchHistory: false, refreshCredentials: false },
  async fetchLatest(c, ctx) {
    const cfg = c.pullConfig;
    if (!cfg || !ctx.secret) throw new ProviderError('This connection has no address or key', 'FAILING');
    let res: Response;
    try {
      res = await ctx.fetch(cfg.url, {
        method: cfg.method,
        headers: {
          [cfg.authHeader]: `${cfg.authPrefix ?? ''}${ctx.secret}`,
          accept: 'application/json',
          ...(cfg.body ? { 'content-type': 'application/json' } : {}),
        },
        body: cfg.method === 'POST' ? cfg.body : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      throw new ProviderError(name === 'TimeoutError' ? 'The provider did not answer within 10 seconds' : 'The provider could not be reached', 'FAILING');
    }
    if (!res.ok) {
      const kind = classifyHttpFailure(res.status);
      const message =
        kind === 'AUTH_FAILED'
          ? `The provider refused the key (HTTP ${res.status})`
          : kind === 'RATE_LIMITED'
            ? 'The provider says Viking is asking too often (HTTP 429)'
            : `The provider answered HTTP ${res.status}`;
      throw new ProviderError(message, kind, retryAfterSeconds(res.headers.get('retry-after'), ctx.nowMs));
    }
    const text = await readLimited(res, MAX_RESPONSE_BYTES);
    if (text === null) throw new ProviderError('The provider\u2019s answer is larger than 5 MB', 'FAILING');
    try {
      return { payload: JSON.parse(text), mapping: c.mapping, source: 'DEVICE' };
    } catch {
      throw new ProviderError('The provider\u2019s answer is not JSON', 'FAILING');
    }
  },
};

const genericWebhook: TelematicsAdapter = {
  key: 'GENERIC_WEBHOOK',
  operations: { fetchLatest: false, testConnection: false, receiveWebhook: true, listVehicles: false, fetchHistory: false, refreshCredentials: false },
  receiveWebhook: (c, payload) => ({ payload, mapping: c.mapping, source: 'DEVICE' }),
};

const simulated: TelematicsAdapter = {
  key: 'SIMULATED',
  operations: { fetchLatest: true, testConnection: true, receiveWebhook: false, listVehicles: true, fetchHistory: false, refreshCredentials: false },
  async fetchLatest(_c, ctx) {
    const vehicles = [];
    for (const v of await ctx.vehicles()) {
      // Made-up positions never replace what a real tracker or phone is reporting.
      if (await ctx.hasRecentRealPosition(v.vehicleId)) continue;
      vehicles.push(simulatedPosition(v.registrationNo, ctx.nowMs));
    }
    return { payload: { vehicles }, mapping: { ...SIMULATED_MAPPING } as FieldMapping, source: 'SIMULATED' };
  },
};

const ADAPTERS = { GENERIC_API: genericApi, GENERIC_WEBHOOK: genericWebhook, SIMULATED: simulated } as const;

/** The adapter for a connection: by its provider's catalogue entry, falling back on how it receives data. */
export function adapterFor(c: Pick<ConnectionRecord, 'provider' | 'kind'>): TelematicsAdapter {
  if (c.kind === 'SIMULATED') return simulated;
  const named = c.provider ? providerEntry(c.provider)?.adapter : undefined;
  if (named === 'GENERIC_API' || named === 'GENERIC_WEBHOOK' || named === 'SIMULATED') return ADAPTERS[named];
  return c.kind === 'PULL_API' ? genericApi : genericWebhook;
}
