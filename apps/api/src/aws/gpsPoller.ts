/**
 * Every minute (outside the VPC): calls each active provider API (Tata Fleet Edge, GPS
 * vendor platforms ...) with the fleet's own API key, maps the response and stores the
 * fixes. The API key is opened here with the private key from Secrets Manager; nothing
 * else can read it.
 */
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { openSecret } from '@viking/domain/envelope';
import { ingestPayload, listIntegrations, recordHealth, type IntegrationRecord } from './integrationIngest.js';

const sm = new SecretsManagerClient({});
let privateKey: string | undefined;

async function key(): Promise<string> {
  if (!privateKey) {
    const res = await sm.send(new GetSecretValueCommand({ SecretId: process.env.SEAL_SECRET_ARN }));
    privateKey = (JSON.parse(res.SecretString ?? '{}') as { privateKey: string }).privateKey;
  }
  return privateKey;
}

async function poll(i: IntegrationRecord): Promise<void> {
  try {
    const cfg = i.pullConfig!;
    const secret = openSecret(i.secretSealed!, await key());
    const res = await fetch(cfg.url, {
      method: cfg.method,
      headers: {
        [cfg.authHeader]: `${cfg.authPrefix ?? ''}${secret}`,
        accept: 'application/json',
        ...(cfg.body ? { 'content-type': 'application/json' } : {}),
      },
      body: cfg.method === 'POST' ? cfg.body : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Provider answered HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 5_000_000) throw new Error('Provider response is larger than 5 MB');
    const outcome = await ingestPayload(i, JSON.parse(text));
    await recordHealth(i.id, { ok: true, ...outcome });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(JSON.stringify({ level: 'error', msg: 'poll failed', integration: i.id, err: message }));
    await recordHealth(i.id, { ok: false, error: message.slice(0, 300) });
  }
}

export async function handler(): Promise<{ polled: number }> {
  const due = (await listIntegrations()).filter((i) => i.kind === 'PULL_API' && i.status === 'ACTIVE' && i.pullConfig && i.secretSealed);
  // A few at a time so one slow provider does not hold up the rest.
  for (let k = 0; k < due.length; k += 5) await Promise.all(due.slice(k, k + 5).map(poll));
  return { polled: due.length };
}
