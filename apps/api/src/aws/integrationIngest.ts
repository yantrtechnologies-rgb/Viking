/**
 * Shared by the webhook receiver and the poller: turns a provider payload into stored
 * GPS fixes for the right trucks, and records the outcome for the UI's health view.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  applyMapping,
  gpsPointSchema,
  integrationKeys,
  keys,
  type FieldMapping,
} from '@viking/domain';
import { storePoints } from './telemetryWriter.js';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const TABLE = process.env.TRACKING_TABLE as string;

export interface IntegrationRecord {
  id: string;
  tenantId: string;
  fleetOwnerId: string | null;
  name: string;
  kind: 'PUSH_WEBHOOK' | 'PULL_API';
  mapping: FieldMapping;
  pullConfig: { url: string; method: 'GET' | 'POST'; authHeader: string; authPrefix: string; body?: string } | null;
  secretSealed: string | null;
  tokenHash: string | null;
  status: 'ACTIVE' | 'PAUSED';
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

async function resolve(integration: IntegrationRecord, identifier: string, cache: Map<string, VehicleRef | null>): Promise<VehicleRef | null> {
  if (cache.has(identifier)) return cache.get(identifier)!;
  let ref: VehicleRef | null = null;
  if (integration.mapping.identifierType === 'DEVICE_ID') {
    const res = await ddb.send(new GetCommand({ TableName: TABLE, Key: keys.device(identifier) }));
    const d = res.Item;
    if (d && d.active && d.tenantId === integration.tenantId) ref = { vehicleId: d.vehicleId, ownerId: d.ownerId ?? null };
  } else {
    const res = await ddb.send(
      new GetCommand({ TableName: TABLE, Key: integrationKeys.vehicleIndex(integration.tenantId, integration.mapping.identifierType, identifier) }),
    );
    if (res.Item) ref = { vehicleId: res.Item.vehicleId, ownerId: res.Item.ownerId ?? null };
  }
  // A fleet owner's connection may only ever feed that owner's trucks.
  if (ref && integration.fleetOwnerId && ref.ownerId !== integration.fleetOwnerId) ref = null;
  cache.set(identifier, ref);
  return ref;
}

export interface IngestOutcome {
  received: number;
  stored: number;
  duplicates: number;
  unmatched: string[];
  invalid: number;
}

export async function ingestPayload(integration: IntegrationRecord, payload: unknown): Promise<IngestOutcome> {
  const { positions, errors } = applyMapping(payload, integration.mapping);
  const cache = new Map<string, VehicleRef | null>();
  const byVehicle = new Map<string, { ref: VehicleRef; points: ReturnType<typeof gpsPointSchema.parse>[] }>();
  const unmatched = new Set<string>();
  let invalid = errors.length;
  for (const pos of positions) {
    const ref = await resolve(integration, pos.identifier, cache);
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
    const r = await storePoints(
      { tenantId: integration.tenantId, vehicleId: ref.vehicleId, ownerId: ref.ownerId, deviceId: `integration:${integration.name}`, source: 'DEVICE' },
      points,
    );
    stored += r.stored;
    duplicates += r.duplicates;
    invalid += r.rejected.length;
  }
  return { received: positions.length + errors.length, stored, duplicates, unmatched: [...unmatched].slice(0, 20), invalid };
}

export async function recordHealth(id: string, outcome: Partial<IngestOutcome> & { ok: boolean; error?: string }): Promise<void> {
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: integrationKeys.integration(id),
      UpdateExpression: 'SET lastRunAt = :at, lastOk = :ok, lastError = :err, lastStored = :st, lastUnmatched = :un, lastReceived = :rc',
      ConditionExpression: 'attribute_exists(pk)',
      ExpressionAttributeValues: {
        ':at': new Date().toISOString(),
        ':ok': outcome.ok,
        ':err': outcome.error ?? null,
        ':st': outcome.stored ?? 0,
        ':un': outcome.unmatched ?? [],
        ':rc': outcome.received ?? 0,
      },
    }),
  ).catch(() => undefined);
}
