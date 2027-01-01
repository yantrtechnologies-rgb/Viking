import { randomUUID } from 'node:crypto';
import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { PinRecord } from '@viking/domain';
import type { DriverPinStore } from '../context.js';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export interface FullDriverPinStore extends DriverPinStore {
  /** The record and the revision it was read at (null for a record written before revisions). */
  get(login: string): Promise<{ record: PinRecord; rev: string | null } | null>;
  /**
   * Stores the result of one sign-in attempt, only if nobody changed the record since it was
   * read. False means another attempt or a PIN reset got there first: the caller must refuse.
   */
  put(login: string, r: PinRecord, readRev: string | null): Promise<boolean>;
}

/** One item per driver login: the PIN hash, the phone it is tied to, and the lockout state. */
export function dynamoDriverPinStore(table: string): FullDriverPinStore {
  const item = (login: string, r: PinRecord) => ({ login, ...r, rev: randomUUID(), updatedAt: new Date().toISOString() });
  return {
    // A new PIN from the office always wins, and changes the revision so that a sign-in
    // attempt still in flight cannot write the old PIN back.
    setPin: async (login, pinHash) => {
      await ddb.send(new PutCommand({ TableName: table, Item: item(login, { pinHash, deviceId: null, failures: 0, lockedUntil: null }) }));
    },
    put: async (login, r, readRev) => {
      try {
        await ddb.send(
          new PutCommand({
            TableName: table,
            Item: item(login, r),
            ...(readRev === null
              ? { ConditionExpression: 'attribute_exists(login) AND attribute_not_exists(rev)' }
              : { ConditionExpression: 'rev = :rev', ExpressionAttributeValues: { ':rev': readRev } }),
          }),
        );
        return true;
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return false;
        throw err;
      }
    },
    get: async (login) => {
      const res = await ddb.send(new GetCommand({ TableName: table, Key: { login }, ConsistentRead: true }));
      const i = res.Item;
      return i
        ? {
            record: { pinHash: String(i.pinHash), deviceId: (i.deviceId as string | null) ?? null, failures: Number(i.failures ?? 0), lockedUntil: (i.lockedUntil as string | null) ?? null },
            rev: typeof i.rev === 'string' ? i.rev : null,
          }
        : null;
    },
  };
}
