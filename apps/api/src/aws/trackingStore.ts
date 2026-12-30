import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { keys } from '@viking/domain';
import type { TrackingStore, TrailPoint, VehiclePosition } from '../context.js';

/** DynamoDB read side, reached from the VPC through the free gateway endpoint. */
export function dynamoTrackingStore(trackingTable: string, telemetryTable: string): TrackingStore {
  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return {
    async positions(tenantId) {
      const out: VehiclePosition[] = [];
      let start: Record<string, unknown> | undefined;
      do {
        const res = await ddb.send(
          new QueryCommand({
            TableName: trackingTable,
            KeyConditionExpression: 'pk = :pk AND begins_with(sk, :v)',
            ExpressionAttributeValues: { ':pk': `T#${tenantId}`, ':v': 'V#' },
            ExclusiveStartKey: start,
          }),
        );
        for (const i of res.Items ?? []) {
          out.push({
            vehicleId: i.vehicleId,
            lat: i.lat,
            lng: i.lng,
            accuracy: i.accuracy ?? null,
            speed: i.speed ?? null,
            heading: i.heading ?? null,
            deviceTs: i.deviceTs,
            receivedAt: i.receivedAt,
            source: i.source,
            deviceId: i.deviceId ?? null,
            ownerId: i.ownerId ?? null,
            ignition: i.ignition ?? null,
            telemetry: {
              odometerKm: i.odometerKm ?? null,
              fuelLevelPct: i.fuelLevelPct ?? null,
              fuelLitres: i.fuelLitres ?? null,
              engineRpm: i.engineRpm ?? null,
              engineTempC: i.engineTempC ?? null,
              batteryVolts: i.batteryVolts ?? null,
              engineHours: i.engineHours ?? null,
              faultCodes: i.faultCodes ?? null,
              at: i.telemetryTs ?? null,
            },
          });
        }
        start = res.LastEvaluatedKey;
      } while (start);
      return out;
    },

    async dropLive(tenantId, userId) {
      let dropped = 0;
      let start: Record<string, unknown> | undefined;
      do {
        const res = await ddb.send(
          new QueryCommand({
            TableName: trackingTable,
            KeyConditionExpression: 'pk = :pk AND begins_with(sk, :c)',
            ExpressionAttributeValues: { ':pk': `T#${tenantId}`, ':c': 'C#' },
            ExclusiveStartKey: start,
          }),
        );
        const mine = (res.Items ?? []).filter((i) => !userId || i.userId === userId);
        await Promise.all(mine.map((i) => ddb.send(new DeleteCommand({ TableName: trackingTable, Key: keys.connection(tenantId, i.connectionId) }))));
        dropped += mine.length;
        start = res.LastEvaluatedKey;
      } while (start);
      return dropped;
    },

    async trail(tenantId, vehicleId, fromIso, toIso) {
      // Telemetry is partitioned per vehicle per UTC day; walk the days in the window.
      const points: TrailPoint[] = [];
      const day = new Date(`${fromIso.slice(0, 10)}T00:00:00Z`);
      const last = toIso.slice(0, 10);
      while (day.toISOString().slice(0, 10) <= last) {
        let start: Record<string, unknown> | undefined;
        do {
          const res = await ddb.send(
            new QueryCommand({
              TableName: telemetryTable,
              KeyConditionExpression: 'pk = :pk AND sk BETWEEN :a AND :b',
              ExpressionAttributeValues: {
                ':pk': keys.telemetryPartition(tenantId, vehicleId, day.toISOString()),
                ':a': fromIso,
                ':b': toIso,
              },
              ExclusiveStartKey: start,
            }),
          );
          for (const i of res.Items ?? []) {
            points.push({ ts: i.sk, lat: i.lat, lng: i.lng, speed: i.speed ?? null, accuracy: i.accuracy ?? null, source: i.source, ignition: i.ignition ?? null, fuelLitres: i.fuelLitres ?? null, fuelLevelPct: i.fuelLevelPct ?? null, odometerKm: i.odometerKm ?? null, batteryVolts: i.batteryVolts ?? null });
          }
          start = res.LastEvaluatedKey;
        } while (start && points.length < 20_000);
        day.setUTCDate(day.getUTCDate() + 1);
      }
      return points;
    },
  };
}
