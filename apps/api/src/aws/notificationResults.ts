/** Reads what the WhatsApp sender reported for each message, from the outbox table. */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { NotificationChannel, NotificationResult } from '../context.js';

export const notificationResultKey = (tenantId: string, id: string) => ({ pk: `T#${tenantId}`, sk: `N#${id}` });

export function whatsappChannel(tableName: string, sender: string | undefined, phoneNumberId: string | undefined, emailFrom?: string): NotificationChannel {
  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return {
    sender: sender || null,
    connected: Boolean(phoneNumberId),
    emailFrom: emailFrom || null,
    async results(tenantId, ids) {
      const out = new Map<string, NotificationResult>();
      for (let i = 0; i < ids.length; i += 100) {
        let keys: Array<Record<string, string>> | undefined = ids.slice(i, i + 100).map((id) => notificationResultKey(tenantId, id));
        for (let attempt = 0; keys?.length && attempt < 4; attempt++) {
          const res = await ddb.send(new BatchGetCommand({ RequestItems: { [tableName]: { Keys: keys } } }));
          for (const item of res.Responses?.[tableName] ?? []) out.set(String(item.sk).slice(2), { state: item.state, error: item.error, at: item.at });
          keys = res.UnprocessedKeys?.[tableName]?.Keys as typeof keys;
        }
      }
      return out;
    },
  };
}
