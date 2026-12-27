/**
 * Signed provider webhooks.
 *
 * A provider that can sign its calls sends two headers:
 *
 *   x-viking-timestamp: seconds since 1970, when the call was made
 *   x-viking-signature: hex HMAC-SHA256 of "<timestamp>.<body exactly as sent>"
 *
 * The signing key is the SHA-256 (hex) of the connection's token. Viking keeps only that hash,
 * never the token, so the provider derives the key from the token it was given. A call older
 * or newer than five minutes is refused, so a captured call cannot be sent again later.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const WEBHOOK_MAX_SKEW_SECONDS = 300;

export type SignatureCheck = 'VALID' | 'ABSENT' | 'STALE' | 'WRONG';

export function signWebhook(tokenHash: string, timestamp: string | number, rawBody: string): string {
  return createHmac('sha256', tokenHash).update(`${timestamp}.${rawBody}`).digest('hex');
}

export function checkWebhookSignature(input: { tokenHash: string; timestamp?: string; signature?: string; rawBody: string; nowMs?: number }): SignatureCheck {
  if (!input.timestamp && !input.signature) return 'ABSENT';
  if (!input.timestamp || !input.signature || !/^\d{9,11}$/.test(input.timestamp) || !/^[0-9a-f]{64}$/i.test(input.signature)) return 'WRONG';
  const now = input.nowMs ?? Date.now();
  if (Math.abs(now / 1000 - Number(input.timestamp)) > WEBHOOK_MAX_SKEW_SECONDS) return 'STALE';
  const expected = Buffer.from(signWebhook(input.tokenHash, input.timestamp, input.rawBody), 'hex');
  const given = Buffer.from(input.signature.toLowerCase(), 'hex');
  return expected.length === given.length && timingSafeEqual(expected, given) ? 'VALID' : 'WRONG';
}
