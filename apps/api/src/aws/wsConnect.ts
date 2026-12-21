/**
 * WebSocket $connect / $disconnect (inside the VPC). Admits only active users of the
 * company named in the token who may view vehicles, and records whether the connection
 * belongs to a fleet owner so the broadcaster sends them their own trucks only.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyResultV2 } from 'aws-lambda';
import { and, eq } from 'drizzle-orm';
import { schema, withScope } from '@viking/db';
import { keys } from '@viking/domain';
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

  const allowed = await withScope(appDatabase(), { tenantId }, async (tx) => {
    const [t] = await tx.select({ status: schema.tenant.status }).from(schema.tenant).where(eq(schema.tenant.id, tenantId));
    if (t?.status !== 'ACTIVE') return null;
    const [u] = await tx.select().from(schema.appUser).where(eq(schema.appUser.cognitoSub, authorizer?.sub ?? ''));
    if (!u || u.status !== 'ACTIVE') return null;
    const [perm] = await tx
      .select({ code: schema.rolePermission.permissionCode })
      .from(schema.userRole)
      .innerJoin(
        schema.rolePermission,
        and(eq(schema.rolePermission.roleId, schema.userRole.roleId), eq(schema.rolePermission.tenantId, schema.userRole.tenantId)),
      )
      .where(and(eq(schema.userRole.userId, u.id), eq(schema.rolePermission.permissionCode, 'vehicle:read')));
    return perm ? { userId: u.id, fleetOwnerId: u.fleetOwnerId } : null;
  });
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
