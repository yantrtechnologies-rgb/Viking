/**
 * Shared by the webhook receiver and the poller: turns a provider payload into stored
 * GPS fixes for the right trucks, and records the outcome for the UI's health view.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  applyMapping,
  gpsPointSchema,
  integrationKeys,
  keys,
  SIMULATED_YIELDS_TO_REAL_MINUTES,
  SYNC_LOG_DAYS,
  type ConnectionState,
  type FieldMapping,
  type RetryPlan,
} from '@viking/domain';
import type { ConnectionRecord } from '../telematics/adapters.js';
import { storePoints } from './telemetryWriter.js';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const TABLE = process.env.TRACKING_TABLE as string;

/** A connection as the ingest side keeps it: its settings plus how its last runs went. */
export interface IntegrationRecord extends ConnectionRecord {
  lastRunAt?: string | null;
  failures?: number;
  nextAttemptAt?: string | null;
  testRequestedAt?: string | null;
  testedAt?: string | null;
}

/** Sync log items for one connection, newest last; they delete themselves after SYNC_LOG_DAYS. */
export const syncLogKey = (integrationId: string, iso: string) => ({ pk: `INTLOG#${integrationId}`, sk: iso });

/** The company's trucks by registration, from the lookup index the ingest already uses. */
export async function listTenantVehicles(tenantId: string): Promise<Array<{ registrationNo: string; vehicleId: string }>> {
  const out: Array<{ registrationNo: string; vehicleId: string }> = [];
  let start: Record<string, unknown> | undefined;
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: 'pk = :p AND begins_with(sk, :s)',
        ExpressionAttributeValues: { ':p': `T#${tenantId}`, ':s': 'IDX#REGISTRATION#' },
        ExclusiveStartKey: start,
      }),
    );
    for (const i of res.Items ?? []) out.push({ registrationNo: String(i.sk).slice('IDX#REGISTRATION#'.length), vehicleId: i.vehicleId });
    start = res.LastEvaluatedKey;
  } while (start);
  return out;
}

/** Whether a tracker or phone (not the simulated provider) reported for this truck recently. */
export async function hasRecentRealPosition(tenantId: string, vehicleId: string, nowMs = Date.now()): Promise<boolean> {
  const res = await ddb.send(new GetCommand({ TableName: TABLE, Key: keys.vehicleState(tenantId, vehicleId) }));
  const s = res.Item;
  if (!s || !s.deviceTs || s.source === 'SIMULATED') return false;
  return nowMs - Date.parse(s.deviceTs) < SIMULATED_YIELDS_TO_REAL_MINUTES * 60_000;
}

export async function loadIntegration(id: string): Promise<IntegrationRecord | null> {
  const res = await ddb.send(new GetCommand({ TableName: TABLE, Key: integrationKeys.integration(id) }));
  return (res.Item as IntegrationRecord | undefined) ?? null;
}

export async function listIntegrations(): Promise<IntegrationRecord[]> {
  const out: IntegrationRecord[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const res = await ddb.send(
      new QueryCommand({ TableName: TABLE, KeyConditionExpression: 'pk = :p', ExpressionAttributeValues: { ':p': 'INTEGRATION' }, ExclusiveStartKey: start }),
    );
    out.push(...((res.Items ?? []) as IntegrationRecord[]));
    start = res.LastEvaluatedKey;
  } while (start);
  return out;
}

interface VehicleRef {
  vehicleId: string;
  ownerId: string | null;
}

async function resolve(integration: IntegrationRecord, mapping: FieldMapping, identifier: string, cache: Map<string, VehicleRef | null>): Promise<VehicleRef | null> {
  if (cache.has(identifier)) return cache.get(identifier)!;
  let ref: VehicleRef | null = null;
  if (mapping.identifierType === 'DEVICE_ID') {
    const res = await ddb.send(new GetCommand({ TableName: TABLE, Key: keys.device(identifier) }));
    const d = res.Item;
    if (d && d.active && d.tenantId === integration.tenantId) ref = { vehicleId: d.vehicleId, ownerId: d.ownerId ?? null };
  } else {
    const res = await ddb.send(
      new GetCommand({ TableName: TABLE, Key: integrationKeys.vehicleIndex(integration.tenantId, mapping.identifierType, identifier) }),
    );
    if (res.Item) {
      ref = { vehicleId: res.Item.vehicleId, ownerId: res.Item.ownerId ?? null };
      // A company-wide connection may not feed a fleet owner's truck whose owner has not agreed.
      // (The owner's own connection needs no such record: connecting it is the agreement.)
      if (res.Item.consent === false && integration.fleetOwnerId !== ref.ownerId) ref = null;
    }
  }
  // A fleet owner's connection may only ever feed that owner's trucks.
  if (ref && integration.fleetOwnerId && ref.ownerId !== integration.fleetOwnerId) ref = null;
  cache.set(identifier, ref);
  return ref;
}

export interface IngestOutcome {
  received: number;
  /** Positions that belong to one of the company's trucks. */
  matched: number;
  stored: number;
  duplicates: number;
  unmatched: string[];
  invalid: number;
}

export async function ingestPayload(
  integration: IntegrationRecord,
  payload: unknown,
  opts: { mapping?: FieldMapping; source?: 'DEVICE' | 'SIMULATED'; dryRun?: boolean } = {},
): Promise<IngestOutcome> {
  const mapping = opts.mapping ?? integration.mapping;
  const { positions, errors } = applyMapping(payload, mapping);
  const cache = new Map<string, VehicleRef | null>();
  const byVehicle = new Map<string, { ref: VehicleRef; points: ReturnType<typeof gpsPointSchema.parse>[] }>();
  const unmatched = new Set<string>();
  let invalid = errors.length;
  for (const pos of positions) {
    const ref = await resolve(integration, mapping, pos.identifier, cache);
    if (!ref) {
      unmatched.add(pos.identifier);
      continue;
    }
    const parsed = gpsPointSchema.safeParse(pos.point);
    if (!parsed.success) {
      invalid++;
      continue;
    }
    const entry = byVehicle.get(ref.vehicleId) ?? { ref, points: [] };
    entry.points.push(parsed.data);
    byVehicle.set(ref.vehicleId, entry);
  }
  let stored = 0;
  let duplicates = 0;
  for (const { ref, points } of byVehicle.values()) {
    // A test of a paused connection shows what would happen and stores nothing.
    if (opts.dryRun) continue;
    const r = await storePoints(
      { tenantId: integration.tenantId, vehicleId: ref.vehicleId, ownerId: ref.ownerId, deviceId: `integration:${integration.name}`, source: opts.source ?? 'DEVICE' },
      points,
    );
    stored += r.stored;
    duplicates += r.duplicates;
    invalid += r.rejected.length;
  }
  const matched = [...byVehicle.values()].reduce((n, v) => n + v.points.length, 0);
  return { received: positions.length + errors.length, matched, stored, duplicates, unmatched: [...unmatched].slice(0, 20), invalid };
}

/** Kept for callers that only report a result (the webhook receiver). */
export async function recordHealth(id: string, outcome: Partial<IngestOutcome> & { ok: boolean; error?: string; log?: boolean }): Promise<void> {
  await recordRun(id, outcome);
}

export interface RunRecord extends Partial<IngestOutcome> {
  ok: boolean;
  error?: string;
  /** What the failure means and when to try again; left out after a success. */
  plan?: RetryPlan;
  /** A "Test now" run. */
  test?: boolean;
  /** Nothing was stored (a test of a paused connection). */
  dryRun?: boolean;
  ms?: number;
  /** Webhooks arrive many times a minute: only the ones worth reading are written to the log. */
  log?: boolean;
}

/** After each fetch or pushed batch: the connection's current health, and a line in its sync log. */
export async function recordRun(id: string, run: RunRecord): Promise<void> {
  const at = new Date().toISOString();
  const state: ConnectionState = run.ok ? 'OK' : (run.plan?.state ?? 'FAILING');
  const names: Record<string, string> = { '#state': 'state' };
  const values: Record<string, unknown> = {
    ':at': at,
    ':ok': run.ok,
    ':err': run.error ?? null,
    ':st': run.stored ?? 0,
    ':un': run.unmatched ?? [],
    ':rc': run.received ?? 0,
    ':state': state,
    ':fail': run.ok ? 0 : (run.plan?.failures ?? 1),
    ':next': run.ok ? null : (run.plan?.nextAttemptAt ?? null),
  };
  let expr = 'SET lastRunAt = :at, lastOk = :ok, lastError = :err, lastStored = :st, lastUnmatched = :un, lastReceived = :rc, #state = :state, failures = :fail, nextAttemptAt = :next';
  if (run.ok) expr += ', lastSuccessAt = :at';
  if (run.test) expr += ', testedAt = :at';
  await ddb
    .send(new UpdateCommand({ TableName: TABLE, Key: integrationKeys.integration(id), UpdateExpression: expr, ConditionExpression: 'attribute_exists(pk)', ExpressionAttributeNames: names, ExpressionAttributeValues: values }))
    .catch(() => undefined);
  if (run.log === false) return;
  await ddb
    .send(
      new PutCommand({
        TableName: TABLE,
        Item: {
          ...syncLogKey(id, at),
          kind: 'INTEGRATION_LOG',
          ok: run.ok,
          state,
          received: run.received ?? 0,
          matched: run.matched ?? 0,
          stored: run.stored ?? 0,
          duplicates: run.duplicates ?? 0,
          invalid: run.invalid ?? 0,
          unmatched: (run.unmatched ?? []).length,
          error: run.error ?? null,
          test: run.test ?? false,
          dryRun: run.dryRun ?? false,
          ms: run.ms ?? null,
          ttl: Math.floor(Date.now() / 1000) + SYNC_LOG_DAYS * 86_400,
        },
      }),
    )
    .catch(() => undefined);
}
