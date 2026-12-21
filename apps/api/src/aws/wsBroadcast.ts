/**
 * Pushes vehicle position changes to connected screens (outside the VPC, because it calls
 * the API Gateway management endpoint). Fed by the tracking table's stream, filtered to
 * vehicle-state items; each batch is coalesced to the newest position per vehicle.
 */
import { ApiGatewayManagementApiClient, GoneException, PostToConnectionCommand } from '@aws-sdk/client-apigatewaymanagementapi';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { AttributeValue, DynamoDBStreamEvent } from 'aws-lambda';
import { keys } from '@viking/domain';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const api = new ApiGatewayManagementApiClient({ endpoint: process.env.WS_ENDPOINT });
const TABLE = process.env.TRACKING_TABLE as string;

interface State {
  tenantId: string;
  vehicleId: string;
  ownerId: string | null;
  lat: number;
  lng: number;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
  deviceTs: string;
  receivedAt: string;
  source: string;
}

export async function handler(event: DynamoDBStreamEvent): Promise<void> {
  const newest = new Map<string, State>();
  for (const r of event.Records) {
    const img = r.dynamodb?.NewImage;
    if (!img) continue;
    const s = unmarshall(img as Record<string, AttributeValue> as never) as State & { kind?: string };
    if (s.kind !== 'VEHICLE_STATE') continue;
    const key = `${s.tenantId}/${s.vehicleId}`;
    const prev = newest.get(key);
    if (!prev || prev.deviceTs < s.deviceTs) newest.set(key, s);
  }

  const byTenant = new Map<string, State[]>();
  for (const s of newest.values()) byTenant.set(s.tenantId, [...(byTenant.get(s.tenantId) ?? []), s]);

  for (const [tenantId, states] of byTenant) {
    const res = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :c)',
        ExpressionAttributeValues: { ':pk': `T#${tenantId}`, ':c': 'C#' },
      }),
    );
    await Promise.all(
      (res.Items ?? []).map(async (conn) => {
        // Fleet owner screens get only their own trucks.
        const visible = conn.fleetOwnerId ? states.filter((s) => s.ownerId === conn.fleetOwnerId) : states;
        if (!visible.length) return;
        const message = {
          type: 'positions',
          items: visible.map(({ tenantId: _t, ownerId: _o, ...rest }) => rest),
        };
        try {
          await api.send(new PostToConnectionCommand({ ConnectionId: conn.connectionId, Data: Buffer.from(JSON.stringify(message)) }));
        } catch (err) {
          if (err instanceof GoneException) {
            await ddb.send(new DeleteCommand({ TableName: TABLE, Key: keys.connection(tenantId, conn.connectionId) }));
          } else {
            console.error(JSON.stringify({ level: 'error', msg: 'push failed', err: String(err) }));
          }
        }
      }),
    );
  }
}
