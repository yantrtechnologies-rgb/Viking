/**
 * Outbox stream consumer (outside the VPC): keeps the DynamoDB device registry in step
 * with PostgreSQL, so ingestion can authenticate trackers without a database call.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBBatchResponse, DynamoDBStreamEvent } from 'aws-lambda';
import { integrationKeys, keys } from '@viking/domain';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const TABLE = process.env.TRACKING_TABLE as string;

interface DevicePayload {
  deviceId: string;
  tenantId: string;
  vehicleId: string;
  ownerId?: string | null;
  tokenHash?: string;
  protocol?: string;
  registrationNo?: string;
}

export async function handler(event: DynamoDBStreamEvent): Promise<DynamoDBBatchResponse> {
  const failures: DynamoDBBatchResponse['batchItemFailures'] = [];
  for (const record of event.Records) {
    if (record.eventName !== 'INSERT') continue;
    const img = record.dynamodb?.NewImage;
    const type = img?.type?.S;
    if (!type || !['device.registered', 'device.retired', 'integration.upserted', 'integration.deleted', 'vehicle.indexed'].includes(type)) continue;
    const p = JSON.parse(img?.payload?.S ?? '{}') as DevicePayload & Record<string, any>;
    try {
      if (type === 'integration.upserted') {
        await ddb.send(new PutCommand({ TableName: TABLE, Item: { ...integrationKeys.integration(p.id), kind: 'INTEGRATION', ...p, updatedAt: new Date().toISOString() } }));
        console.log(JSON.stringify({ level: 'info', msg: type, integration: p.id }));
        continue;
      }
      if (type === 'integration.deleted') {
        await ddb.send(new DeleteCommand({ TableName: TABLE, Key: integrationKeys.integration(p.id) }));
        console.log(JSON.stringify({ level: 'info', msg: type, integration: p.id }));
        continue;
      }
      if (type === 'vehicle.indexed') {
        // consent: false means a fleet owner's truck whose owner has not agreed to share its position.
        const ref = { kind: 'VEHICLE_INDEX', vehicleId: p.vehicleId, ownerId: p.ownerId ?? null, ...(typeof p.consent === 'boolean' ? { consent: p.consent } : {}) };
        await ddb.send(new PutCommand({ TableName: TABLE, Item: { ...integrationKeys.vehicleIndex(p.tenantId, 'REGISTRATION', String(p.registrationNo)), ...ref } }));
        if (p.chassisNo) await ddb.send(new PutCommand({ TableName: TABLE, Item: { ...integrationKeys.vehicleIndex(p.tenantId, 'CHASSIS', p.chassisNo), ...ref } }));
        if (p.previousChassisNo && p.previousChassisNo !== p.chassisNo) {
          await ddb.send(new DeleteCommand({ TableName: TABLE, Key: integrationKeys.vehicleIndex(p.tenantId, 'CHASSIS', p.previousChassisNo) }));
        }
        continue;
      }
      if (type === 'device.registered') {
        await ddb.send(
          new PutCommand({
            TableName: TABLE,
            Item: {
              ...keys.device(p.deviceId),
              kind: 'DEVICE',
              deviceId: p.deviceId,
              tenantId: p.tenantId,
              vehicleId: p.vehicleId,
              ownerId: p.ownerId ?? null,
              registrationNo: p.registrationNo,
              protocol: p.protocol,
              tokenHash: p.tokenHash,
              active: true,
              updatedAt: new Date().toISOString(),
            },
          }),
        );
      } else {
        // Only remove the registry entry if it still belongs to the same truck.
        await ddb
          .send(
            new DeleteCommand({
              TableName: TABLE,
              Key: keys.device(p.deviceId),
              ConditionExpression: 'vehicleId = :v',
              ExpressionAttributeValues: { ':v': p.vehicleId },
            }),
          )
          .catch((err: Error) => {
            if (err.name !== 'ConditionalCheckFailedException') throw err;
          });
      }
      console.log(JSON.stringify({ level: 'info', msg: type, deviceId: p.deviceId, vehicleId: p.vehicleId }));
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'tracking sync failed', type, err: String(err) }));
      if (record.dynamodb?.SequenceNumber) failures.push({ itemIdentifier: record.dynamodb.SequenceNumber });
    }
  }
  return { batchItemFailures: failures };
}
