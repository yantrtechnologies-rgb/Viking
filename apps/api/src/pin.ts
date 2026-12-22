import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { generatePin } from '@viking/domain';

/**
 * Driver PINs are stored only as scrypt hashes (DynamoDB, encrypted at rest). A 6-digit
 * PIN cannot resist an offline search on its own, so the real protection is that the hash
 * is reachable only by the API and the sign-in check, and that guesses lock the account.
 */
const N = 16384;
const KEY_LEN = 32;

function derive(pin: string, salt: Buffer, n: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(pin, salt, KEY_LEN, { N: n, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${N}$${salt.toString('base64')}$${(await derive(pin, salt, N)).toString('base64')}`;
}

export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  const [alg, n, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !n || !salt || !hash || !/^[0-9]{6}$/.test(pin)) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await derive(pin, Buffer.from(salt, 'base64'), Number(n));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export const newPin = () => generatePin((max) => randomInt(max));
