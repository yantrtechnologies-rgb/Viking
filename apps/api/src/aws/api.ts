/** Core business API: Lambda inside the private VPC, behind the API Gateway HTTP API. */
import { handle } from '@hono/aws-lambda';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import type { Context } from 'hono';
import { createApp } from '../app.js';
import { claimsFromApiGateway } from './claims.js';
import { appDatabase } from './db.js';
import { dynamoOutbox } from './outbox.js';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { integrationKeys } from '@viking/domain';
import { dynamoTrackingStore } from './trackingStore.js';
import { s3EvidenceStore } from './evidenceStore.js';
import { dynamoDriverPinStore } from './driverPinStore.js';
import { storePoints } from './telemetryWriter.js';
import { whatsappChannel } from './notificationResults.js';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const log = (msg: string, data?: unknown) => console.error(JSON.stringify({ level: 'error', msg, data }));

const app = createApp(
  {
    db: appDatabase(),
    enforceMfa: process.env.ENFORCE_MFA === 'true',
    outbox: dynamoOutbox(process.env.OUTBOX_TABLE as string),
    tracking: dynamoTrackingStore(process.env.TRACKING_TABLE as string, process.env.TELEMETRY_TABLE as string),
    sealKey: process.env.SEAL_PUBLIC_KEY,
    evidence: s3EvidenceStore(process.env.EVIDENCE_BUCKET as string),
    phoneGps: async (t, points) => {
      const r = await storePoints({ tenantId: t.tenantId, vehicleId: t.vehicleId, ownerId: t.ownerId, deviceId: `phone:${t.userId}`, source: 'PHONE' }, points);
      return { stored: r.stored, duplicates: r.duplicates, rejected: r.rejected.length };
    },
    assistant: { enabled: Boolean(process.env.ASSISTANT_MODEL) },
    notifications: whatsappChannel(process.env.OUTBOX_TABLE as string, process.env.WHATSAPP_SENDER, process.env.WHATSAPP_PHONE_NUMBER_ID, process.env.ALERT_EMAIL_FROM),
    driverPins: process.env.DRIVER_PIN_TABLE ? dynamoDriverPinStore(process.env.DRIVER_PIN_TABLE) : undefined,
    integrationHealth: async (id) => {
      const res = await ddb.send(new GetCommand({ TableName: process.env.TRACKING_TABLE, Key: integrationKeys.integration(id) }));
      const i = res.Item;
      return i
        ? {
            lastRunAt: i.lastRunAt, lastOk: i.lastOk, lastError: i.lastError, lastStored: i.lastStored, lastReceived: i.lastReceived, lastUnmatched: i.lastUnmatched,
            state: i.state ?? null, failures: i.failures ?? 0, nextAttemptAt: i.nextAttemptAt ?? null, lastSuccessAt: i.lastSuccessAt ?? null,
            testRequestedAt: i.testRequestedAt ?? null, testedAt: i.testedAt ?? null,
          }
        : null;
    },
    integrationControl: {
      requestTest: async (id) => {
        await ddb.send(
          new UpdateCommand({
            TableName: process.env.TRACKING_TABLE,
            Key: integrationKeys.integration(id),
            UpdateExpression: 'SET testRequestedAt = :at',
            ConditionExpression: 'attribute_exists(pk)',
            ExpressionAttributeValues: { ':at': new Date().toISOString() },
          }),
        );
      },
      syncLog: async (id) => {
        const res = await ddb.send(
          new QueryCommand({
            TableName: process.env.TRACKING_TABLE,
            KeyConditionExpression: 'pk = :p',
            ExpressionAttributeValues: { ':p': `INTLOG#${id}` },
            ScanIndexForward: false,
            Limit: 50,
          }),
        );
        return (res.Items ?? []).map(({ pk: _pk, ttl: _ttl, kind: _kind, sk, ...rest }) => ({ at: sk, ...rest }));
      },
    },
    getClaims: (c) => {
      const event = (c as Context<{ Bindings: { event: APIGatewayProxyEventV2WithJWTAuthorizer } }>).env?.event;
      return claimsFromApiGateway(event?.requestContext?.authorizer?.jwt?.claims as Record<string, unknown>);
    },
  },
  log,
);

export const handler = handle(app);
