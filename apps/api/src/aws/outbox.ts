import { BatchWriteItemCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import type { OutboxPublisher } from '../context.js';

const RETENTION_SECONDS = 7 * 24 * 3600;

/**
 * Publishes outbox events to DynamoDB (reached from inside the VPC through the free
 * gateway endpoint). The table's stream triggers the non-VPC integration functions.
 * Keys are the event id, so re-publishing the same event is a harmless overwrite.
 */
export function dynamoOutbox(tableName: string, client = new DynamoDBClient({})): OutboxPublisher {
  return {
    async publish(events) {
      for (let i = 0; i < events.length; i += 25) {
        let items = events.slice(i, i + 25).map((e) => ({
          PutRequest: {
            Item: {
              pk: { S: `T#${e.tenantId}` },
              sk: { S: `E#${e.id}` },
              type: { S: e.type },
              tenantId: { S: e.tenantId },
              payload: { S: JSON.stringify(e.payload) },
              ttl: { N: String(Math.floor(Date.now() / 1000) + RETENTION_SECONDS) },
            },
          },
        }));
        for (let attempt = 0; items.length > 0; attempt++) {
          if (attempt > 5) throw new Error('DynamoDB kept returning unprocessed outbox items');
          const res = await client.send(new BatchWriteItemCommand({ RequestItems: { [tableName]: items } }));
          items = (res.UnprocessedItems?.[tableName] ?? []) as typeof items;
          if (items.length) await new Promise((r) => setTimeout(r, 50 * 2 ** attempt));
        }
      }
    },
  };
}
