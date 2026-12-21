/**
 * Custom resource: creates the key pair used to seal provider API keys, once. The private
 * key goes into the given Secrets Manager secret; the public key is returned for the API's
 * configuration. Later updates return the existing public key; nothing is ever rotated
 * silently, because sealed secrets would no longer open.
 */
import { generateKeyPairSync } from 'node:crypto';
import { GetSecretValueCommand, PutSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import type { CloudFormationCustomResourceEvent } from 'aws-lambda';

const sm = new SecretsManagerClient({});

export async function handler(event: CloudFormationCustomResourceEvent) {
  const secretArn = String(event.ResourceProperties.SecretArn);
  if (event.RequestType === 'Delete') return { PhysicalResourceId: event.PhysicalResourceId };

  const current = await sm.send(new GetSecretValueCommand({ SecretId: secretArn })).catch(() => null);
  // The secret starts with a random placeholder from CloudFormation; only our JSON counts.
  let existing: { publicKey?: string; privateKey?: string } = {};
  try {
    existing = JSON.parse(current?.SecretString ?? '{}');
  } catch {
    existing = {};
  }
  if (existing.publicKey && existing.privateKey) {
    return { PhysicalResourceId: `seal-keypair:${secretArn}`, Data: { PublicKey: existing.publicKey } };
  }
  const pair = generateKeyPairSync('rsa', {
    modulusLength: 3072,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  await sm.send(new PutSecretValueCommand({ SecretId: secretArn, SecretString: JSON.stringify({ publicKey: pair.publicKey, privateKey: pair.privateKey }) }));
  return { PhysicalResourceId: `seal-keypair:${secretArn}`, Data: { PublicKey: pair.publicKey } };
}
