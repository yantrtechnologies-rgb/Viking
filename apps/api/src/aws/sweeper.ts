/** Scheduled safety net: relays outbox events a request committed but failed to publish. */
import { relayOutbox } from '../outbox.js';
import { appDatabase } from './db.js';
import { dynamoOutbox } from './outbox.js';

export async function handler(): Promise<{ relayed: number }> {
  const deps = {
    db: appDatabase(),
    outbox: dynamoOutbox(process.env.OUTBOX_TABLE as string),
    getClaims: () => null,
  };
  let relayed = 0;
  for (let batch = 0; batch < 20; batch++) {
    const n = await relayOutbox(deps, { tenantId: null, platformAdmin: true }, 100);
    relayed += n;
    if (n < 100) break;
  }
  if (relayed) console.log(JSON.stringify({ level: 'info', msg: 'outbox relayed by sweeper', relayed }));
  return { relayed };
}
