/** Core business API: Lambda inside the private VPC, behind the API Gateway HTTP API. */
import { handle } from '@hono/aws-lambda';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import type { Context } from 'hono';
import { createApp } from '../app.js';
import { claimsFromApiGateway } from './claims.js';
import { appDatabase } from './db.js';
import { dynamoOutbox } from './outbox.js';
import { dynamoTrackingStore } from './trackingStore.js';

const log = (msg: string, data?: unknown) => console.error(JSON.stringify({ level: 'error', msg, data }));

const app = createApp(
  {
    db: appDatabase(),
    outbox: dynamoOutbox(process.env.OUTBOX_TABLE as string),
    tracking: dynamoTrackingStore(process.env.TRACKING_TABLE as string, process.env.TELEMETRY_TABLE as string),
    getClaims: (c) => {
      const event = (c as Context<{ Bindings: { event: APIGatewayProxyEventV2WithJWTAuthorizer } }>).env?.event;
      return claimsFromApiGateway(event?.requestContext?.authorizer?.jwt?.claims as Record<string, unknown>);
    },
  },
  log,
);

export const handler = handle(app);
