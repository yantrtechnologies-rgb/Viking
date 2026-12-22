/**
 * WebSocket $connect / $disconnect (inside the VPC). Admits only active users of the
 * company named in the token who may view vehicles, and records whether the connection
 * belongs to a fleet owner so the broadcaster sends them their own trucks only.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyResultV2 } from 'aws-lambda';
import { keys } from '@viking/domain';
import { liveViewer } from '../live.js';
import { appDatabase } from './db.js';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const TABLE = process.env.TRACKING_TABLE as string;
const CONNECTION_TTL_SECONDS = 3 * 3600; // API Gateway closes WebSocket connections after 2 hours

interface WsEvent {
  requestContext: {
    routeKey: string;
    connectionId: string;
    authorizer?: { sub?: string; tenantId?: string; email?: string };
  };
}

export async function handler(event: WsEvent): Promise<APIGatewayProxyResultV2> {
  const { routeKey, connectionId, authorizer } = event.requestContext;
  const tenantId = authorizer?.tenantId;
  if (!tenantId) return { statusCode: 403 };

  if (routeKey === '$disconnect') {
    await ddb.send(new DeleteCommand({ TableName: TABLE, Key: keys.connection(tenantId, connectionId) }));
    return { statusCode: 200 };
  }

  const allowed = await liveViewer(appDatabase(), tenantId, authorizer?.sub);
  if (!allowed) return { statusCode: 403 };

  await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: {
        ...keys.connection(tenantId, connectionId),
        kind: 'CONNECTION',
        connectionId,
        userId: allowed.userId,
        fleetOwnerId: allowed.fleetOwnerId,
        connectedAt: new Date().toISOString(),
        ttl: Math.floor(Date.now() / 1000) + CONNECTION_TTL_SECONDS,
      },
    }),
  );
  return { statusCode: 200 };
}
