import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { PinRecord } from '@viking/domain';
import type { DriverPinStore } from '../context.js';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export interface FullDriverPinStore extends DriverPinStore {
  get(login: string): Promise<PinRecord | null>;
  put(login: string, r: PinRecord): Promise<void>;
}

/** One item per driver login: the PIN hash, the phone it is tied to, and the lockout state. */
export function dynamoDriverPinStore(table: string): FullDriverPinStore {
  const put = async (login: string, r: PinRecord) => {
    await ddb.send(new PutCommand({ TableName: table, Item: { login, ...r, updatedAt: new Date().toISOString() } }));
  };
  return {
    setPin: (login, pinHash) => put(login, { pinHash, deviceId: null, failures: 0, lockedUntil: null }),
    put,
    get: async (login) => {
      const res = await ddb.send(new GetCommand({ TableName: table, Key: { login }, ConsistentRead: true }));
      const i = res.Item;
      return i
        ? { pinHash: String(i.pinHash), deviceId: (i.deviceId as string | null) ?? null, failures: Number(i.failures ?? 0), lockedUntil: (i.lockedUntil as string | null) ?? null }
        : null;
    },
  };
}
