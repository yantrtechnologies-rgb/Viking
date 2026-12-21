import { constants, createCipheriv, createDecipheriv, privateDecrypt, publicEncrypt, randomBytes } from 'node:crypto';

/**
 * Envelope encryption for integration secrets (provider API keys).
 * The API inside the private network encrypts with a public key it holds in its
 * configuration (no AWS call needed); only the poller outside the network holds the
 * private key (Secrets Manager). A random AES-256-GCM key encrypts the secret, and
 * RSA-OAEP wraps that key.
 */
export function sealSecret(plaintext: string, publicKeyPem: string): string {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const wrapped = publicEncrypt({ key: publicKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key);
  return ['v1', wrapped.toString('base64'), iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join('.');
}

export function openSecret(sealed: string, privateKeyPem: string): string {
  const [version, wrapped, iv, tag, data] = sealed.split('.');
  if (version !== 'v1' || !wrapped || !iv || !tag || !data) throw new Error('Unrecognised sealed secret');
  const key = privateDecrypt({ key: privateKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(wrapped, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}
