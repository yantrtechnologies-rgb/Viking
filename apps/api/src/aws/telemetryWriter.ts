/**
 * Writes GPS fixes to the telemetry table and moves the truck's latest position forward.
 * Shared by tracker ingestion (outside the VPC) and phone positions from the driver app
 * (core API, through the DynamoDB gateway endpoint). Duplicate fixes are ignored.
 */
import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { keys, rejectReason, TELEMETRY_RETENTION_DAYS, TELEMETRY_VALUE_KEYS, toIso, type GpsPoint } from '@viking/domain';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const TRACKING_TABLE = process.env.TRACKING_TABLE as string;
const TELEMETRY_TABLE = process.env.TELEMETRY_TABLE as string;

interface Target {
  tenantId: string;
  vehicleId: string;
  ownerId: string | null;
  deviceId: string | null;
  source: 'DEVICE' | 'PHONE' | 'SIMULATED';
}

/** Stores accepted points and advances the vehicle's latest position if a point is newer. */
export async function storePoints(dev: Target, points: GpsPoint[]) {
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
              // Vehicle telemetry: only what this point carried (undefined values are not written).
              ...Object.fromEntries(TELEMETRY_VALUE_KEYS.map((k) => [k, p[k]])),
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
    // A value the newest point did not carry keeps what was last known (a tracker may send the
    // odometer once a minute and positions every ten seconds); its time is kept beside it.
    const extras = [...TELEMETRY_VALUE_KEYS, 'ignition' as const].filter((k) => newest[k] !== undefined);
    const extraSet = extras.map((k) => `, #x_${k} = :x_${k}`).join('') + (extras.length ? ', telemetryTs = :ts' : '');
    try {
      await ddb.send(
        new UpdateCommand({
          TableName: TRACKING_TABLE,
          Key: keys.vehicleState(dev.tenantId, dev.vehicleId),
          UpdateExpression:
            'SET kind = :k, tenantId = :t, vehicleId = :v, ownerId = :o, lat = :lat, lng = :lng, accuracy = :acc, speed = :spd, heading = :hdg, deviceTs = :ts, receivedAt = :rx, #src = :src, deviceId = :dev' + extraSet,
          ConditionExpression: 'attribute_not_exists(deviceTs) OR deviceTs < :ts',
          ExpressionAttributeNames: { '#src': 'source', ...Object.fromEntries(extras.map((k) => [`#x_${k}`, k])) },
          ExpressionAttributeValues: {
            ...Object.fromEntries(extras.map((k) => [`:x_${k}`, newest[k]])),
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
