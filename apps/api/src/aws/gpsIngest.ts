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
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { storePoints } from './telemetryWriter.js';
import { checkWebhookSignature } from '../telematics/webhookSignature.js';
import {
  gpsBatchSchema,
  gpsPointSchema,
  keys,
  parseOsmAnd,
  parseTraccar,
  type GpsPoint,
} from '@viking/domain';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const TRACKING_TABLE = process.env.TRACKING_TABLE as string;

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
    if (!integration || integration.kind !== 'PUSH_WEBHOOK' || !integration.tokenHash) {
      return json(401, { error: 'UNAUTHENTICATED', message: 'Unknown connection or wrong token' });
    }
    // A signed call proves the sender knows the token without sending it, and cannot be sent
    // again later. A connection set to signed-only takes nothing else.
    const rawBody = event.body ? (event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body) : '';
    const signed = checkWebhookSignature({ tokenHash: integration.tokenHash, timestamp: event.headers?.['x-viking-timestamp'], signature: event.headers?.['x-viking-signature'], rawBody });
    if (signed === 'STALE') return json(401, { error: 'UNAUTHENTICATED', message: 'The signed time is more than five minutes from now; check the sender\'s clock' });
    if (signed === 'WRONG') return json(401, { error: 'UNAUTHENTICATED', message: 'Unknown connection or wrong token' });
    if (signed === 'ABSENT' && (integration.mapping?.signedOnly || !tokenMatches(hookToken, integration.tokenHash))) {
      return json(401, { error: 'UNAUTHENTICATED', message: integration.mapping?.signedOnly ? 'This connection accepts signed calls only' : 'Unknown connection or wrong token' });
    }
    if (integration.status !== 'ACTIVE') return json(409, { error: 'PAUSED', message: 'This connection is paused in Viking' });
    const payload = body(event);
    if (payload === undefined) return json(400, { error: 'VALIDATION', message: 'Body must be JSON' });
    const outcome = await ingestPayload(integration, payload);
    // Pushes arrive many times a minute: only the ones with something to look at go in the sync log.
    await recordHealth(integration.id, { ok: true, ...outcome, log: outcome.unmatched.length > 0 || outcome.invalid > 0 });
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
