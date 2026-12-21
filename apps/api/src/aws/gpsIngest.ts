/**
 * GPS ingestion for hardware trackers (outside the VPC; never touches PostgreSQL).
 *
 *   GET|POST /gps/osmand?token=...&id=IMEI&lat=..&lon=..&timestamp=..   OsmAnd protocol
 *   POST     /gps/traccar?token=...                                    Traccar position forwarding (JSON)
 *   POST     /gps/devices/{deviceId}/points   x-device-token: ...      Viking JSON batch { points: [...] }
 *
 * Each call is authenticated with the device's own secret token, checked against the
 * registry copy in DynamoDB. A device can only write positions for the truck it is
 * registered to. Duplicate fixes (same device time) are ignored, so retries are safe.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import {
  gpsBatchSchema,
  gpsPointSchema,
  keys,
  parseOsmAnd,
  parseTraccar,
  rejectReason,
  TELEMETRY_RETENTION_DAYS,
  toIso,
  type GpsPoint,
} from '@viking/domain';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const TRACKING_TABLE = process.env.TRACKING_TABLE as string;
const TELEMETRY_TABLE = process.env.TELEMETRY_TABLE as string;

interface DeviceRecord {
  deviceId: string;
  tenantId: string;
  vehicleId: string;
  ownerId: string | null;
  tokenHash: string;
  active: boolean;
}

const json = (statusCode: number, body: unknown): APIGatewayProxyResultV2 => ({
  statusCode,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

function tokenMatches(token: string | undefined, hash: string): boolean {
  if (!token) return false;
  const a = Buffer.from(createHash('sha256').update(token).digest('hex'));
  const b = Buffer.from(hash);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Small per-container cache: trackers report every few seconds.
const cache = new Map<string, { at: number; rec: DeviceRecord | null }>();
async function loadDevice(deviceId: string): Promise<DeviceRecord | null> {
  const hit = cache.get(deviceId);
  if (hit && Date.now() - hit.at < 60_000) return hit.rec;
  const res = await ddb.send(new GetCommand({ TableName: TRACKING_TABLE, Key: keys.device(deviceId) }));
  const rec = (res.Item as DeviceRecord | undefined) ?? null;
  cache.set(deviceId, { at: Date.now(), rec });
  return rec;
}

/** Stores accepted points and advances the vehicle's latest position if a point is newer. */
export async function storePoints(dev: Pick<DeviceRecord, 'tenantId' | 'vehicleId' | 'ownerId'> & { deviceId: string | null; source: 'DEVICE' | 'PHONE' }, points: GpsPoint[]) {
  const receivedAt = new Date().toISOString();
  const ttl = Math.floor(Date.now() / 1000) + TELEMETRY_RETENTION_DAYS * 86_400;
  let stored = 0;
  let duplicates = 0;
  const rejected: Array<{ ts: unknown; reason: string }> = [];
  let latest: (GpsPoint & { iso: string }) | null = null;

  await Promise.all(
    points.map(async (p) => {
      const reason = rejectReason(p);
      if (reason) {
        rejected.push({ ts: p.ts, reason });
        return;
      }
      const iso = toIso(p.ts);
      try {
        await ddb.send(
          new PutCommand({
            TableName: TELEMETRY_TABLE,
            Item: {
              pk: keys.telemetryPartition(dev.tenantId, dev.vehicleId, iso),
              sk: iso,
              lat: p.lat,
              lng: p.lng,
              accuracy: p.accuracy,
              speed: p.speed,
              heading: p.heading,
              altitude: p.altitude,
              battery: p.battery,
              ignition: p.ignition,
              source: dev.source,
              deviceId: dev.deviceId,
              receivedAt,
              ttl,
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          }),
        );
        stored++;
        if (!latest || iso > latest.iso) latest = { ...p, iso };
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) duplicates++;
        else throw err;
      }
    }),
  );

  const newest = latest as (GpsPoint & { iso: string }) | null;
  if (newest) {
    try {
      await ddb.send(
        new UpdateCommand({
          TableName: TRACKING_TABLE,
          Key: keys.vehicleState(dev.tenantId, dev.vehicleId),
          UpdateExpression:
            'SET kind = :k, tenantId = :t, vehicleId = :v, ownerId = :o, lat = :lat, lng = :lng, accuracy = :acc, speed = :spd, heading = :hdg, deviceTs = :ts, receivedAt = :rx, #src = :src, deviceId = :dev',
          ConditionExpression: 'attribute_not_exists(deviceTs) OR deviceTs < :ts',
          ExpressionAttributeNames: { '#src': 'source' },
          ExpressionAttributeValues: {
            ':k': 'VEHICLE_STATE',
            ':t': dev.tenantId,
            ':v': dev.vehicleId,
            ':o': dev.ownerId ?? null,
            ':lat': newest.lat,
            ':lng': newest.lng,
            ':acc': newest.accuracy ?? null,
            ':spd': newest.speed ?? null,
            ':hdg': newest.heading ?? null,
            ':ts': newest.iso,
            ':rx': receivedAt,
            ':src': dev.source,
            ':dev': dev.deviceId,
          },
        }),
      );
    } catch (err) {
      if (!(err instanceof ConditionalCheckFailedException)) throw err; // an even newer fix already arrived
    }
  }
  return { stored, duplicates, rejected };
}

function params(event: APIGatewayProxyEventV2): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = { ...(event.queryStringParameters ?? {}) };
  const ct = (event.headers?.['content-type'] ?? '').toLowerCase();
  if (event.body && ct.includes('application/x-www-form-urlencoded')) {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    for (const [k, v] of new URLSearchParams(raw)) out[k] = v;
  }
  return out;
}

function body(event: APIGatewayProxyEventV2): unknown {
  if (!event.body) return undefined;
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const path = event.rawPath;
  const q = params(event);
  const token = event.headers?.['x-device-token'] ?? q.token;

  // Provider webhooks: /gps/hooks/{integrationId}?token=...
  const hook = path.match(/^\/gps\/hooks\/([0-9a-f-]{36})$/);
  if (hook) {
    const { loadIntegration, ingestPayload, recordHealth } = await import('./integrationIngest.js');
    const integration = await loadIntegration(hook[1]!);
    const hookToken = event.headers?.['x-viking-token'] ?? q.token;
    if (!integration || integration.kind !== 'PUSH_WEBHOOK' || !integration.tokenHash || !tokenMatches(hookToken, integration.tokenHash)) {
      return json(401, { error: 'UNAUTHENTICATED', message: 'Unknown connection or wrong token' });
    }
    if (integration.status !== 'ACTIVE') return json(409, { error: 'PAUSED', message: 'This connection is paused in Viking' });
    const payload = body(event);
    if (payload === undefined) return json(400, { error: 'VALIDATION', message: 'Body must be JSON' });
    const outcome = await ingestPayload(integration, payload);
    await recordHealth(integration.id, { ok: true, ...outcome });
    return json(200, { ok: true, ...outcome });
  }

  let deviceId: string | undefined;
  let rawPoints: unknown[];
  if (path === '/gps/osmand') {
    const parsed = parseOsmAnd(q);
    deviceId = parsed.deviceId;
    rawPoints = [parsed.point];
  } else if (path === '/gps/traccar') {
    const parsed = parseTraccar(body(event));
    deviceId = parsed.deviceId;
    rawPoints = [parsed.point];
  } else {
    const m = path.match(/^\/gps\/devices\/([A-Za-z0-9_-]{4,40})\/points$/);
    if (!m) return json(404, { error: 'NOT_FOUND' });
    deviceId = m[1];
    const b = gpsBatchSchema.safeParse(body(event));
    if (!b.success) return json(400, { error: 'VALIDATION', message: 'Body must be { points: [...] } with 1 to 100 points' });
    rawPoints = b.data.points;
  }

  if (!deviceId) return json(400, { error: 'VALIDATION', message: 'Device id is missing' });
  const device = await loadDevice(deviceId);
  // Same answer for unknown device and wrong token, so device ids cannot be probed.
  if (!device || !device.active || !tokenMatches(token, device.tokenHash)) {
    return json(401, { error: 'UNAUTHENTICATED', message: 'Unknown device or wrong token' });
  }

  const points: GpsPoint[] = [];
  const invalid: number[] = [];
  rawPoints.forEach((p, i) => {
    const r = gpsPointSchema.safeParse(p);
    if (r.success) points.push(r.data);
    else invalid.push(i);
  });
  if (!points.length) return json(400, { error: 'VALIDATION', message: 'No valid position in the request' });

  const result = await storePoints({ ...device, deviceId: device.deviceId, source: 'DEVICE' }, points);
  return json(200, { ok: true, ...result, invalid: invalid.length });
}
