/**
 * Every minute (outside the VPC): asks each connection that is due for current positions,
 * through its provider adapter, and stores what comes back. A provider that fails is left
 * alone for longer each time (1, 2, 4 ... minutes, up to an hour), a refused key is checked
 * rarely until someone fixes it, and a provider that says "too often" is obeyed.
 *
 * The API key is opened here with the private key from Secrets Manager; nothing else can
 * read it, and it is never logged.
 */
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { planAfterFailure, pollDue } from '@viking/domain';
import { openSecret } from '@viking/domain/envelope';
import { adapterFor, ProviderError } from '../telematics/adapters.js';
import { hasRecentRealPosition, ingestPayload, listIntegrations, listTenantVehicles, recordRun, type IntegrationRecord } from './integrationIngest.js';

const sm = new SecretsManagerClient({});
let privateKey: string | undefined;

async function key(): Promise<string> {
  if (!privateKey) {
    const res = await sm.send(new GetSecretValueCommand({ SecretId: process.env.SEAL_SECRET_ARN }));
    privateKey = (JSON.parse(res.SecretString ?? '{}') as { privateKey: string }).privateKey;
  }
  return privateKey;
}

const testPending = (i: IntegrationRecord) => Boolean(i.testRequestedAt && (!i.testedAt || i.testedAt < i.testRequestedAt));

async function poll(i: IntegrationRecord): Promise<void> {
  const started = Date.now();
  const test = testPending(i);
  // "Test now" on a paused connection calls the provider but stores nothing.
  const dryRun = i.status !== 'ACTIVE';
  try {
    const adapter = adapterFor(i);
    if (!adapter.fetchLatest) throw new ProviderError('This kind of connection receives data; there is nothing to fetch', 'FAILING');
    const batch = await adapter.fetchLatest(i, {
      secret: i.secretSealed ? openSecret(i.secretSealed, await key()) : undefined,
      nowMs: started,
      vehicles: () => listTenantVehicles(i.tenantId),
      hasRecentRealPosition: (vehicleId) => hasRecentRealPosition(i.tenantId, vehicleId, started),
      fetch,
    });
    const outcome = await ingestPayload(i, batch.payload, { mapping: batch.mapping, source: batch.source, dryRun });
    await recordRun(i.id, { ok: true, ...outcome, test, dryRun, ms: Date.now() - started });
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    const plan = planAfterFailure(err instanceof ProviderError ? err.kind : 'FAILING', i.failures ?? 0, {
      retryAfter: err instanceof ProviderError ? err.retryAfter : undefined,
      nowMs: started,
    });
    console.error(JSON.stringify({ level: 'error', msg: 'poll failed', integration: i.id, state: plan.state, failures: plan.failures, err: message }));
    await recordRun(i.id, { ok: false, error: message, plan, test, dryRun, ms: Date.now() - started });
  }
}

export async function handler(): Promise<{ polled: number; skipped: number }> {
  const now = Date.now();
  const fetched = (await listIntegrations()).filter((i) => i.kind === 'SIMULATED' || (i.kind === 'PULL_API' && i.pullConfig && i.secretSealed));
  const due = fetched.filter((i) => (i.status === 'ACTIVE' || testPending(i)) && pollDue({ ...i, everySeconds: i.pullConfig?.everySeconds }, now));
  // A few at a time so one slow provider does not hold up the rest.
  for (let k = 0; k < due.length; k += 5) await Promise.all(due.slice(k, k + 5).map(poll));
  return { polled: due.length, skipped: fetched.length - due.length };
}
