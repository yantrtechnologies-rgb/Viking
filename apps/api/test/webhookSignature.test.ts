import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checkWebhookSignature, signWebhook } from '../src/telematics/webhookSignature.js';

const tokenHash = createHash('sha256').update('the-connection-token').digest('hex');
const body = '{"vehicles":[{"registrationNo":"OD02AB1234","lat":20.4,"lng":85.8}]}';
const now = 1_798_370_000_000;
const ts = String(Math.floor(now / 1000));

describe('signed provider webhooks', () => {
  it('accepts a call signed with the key derived from the token', () => {
    expect(checkWebhookSignature({ tokenHash, timestamp: ts, signature: signWebhook(tokenHash, ts, body), rawBody: body, nowMs: now })).toBe('VALID');
    expect(checkWebhookSignature({ tokenHash, timestamp: ts, signature: signWebhook(tokenHash, ts, body).toUpperCase(), rawBody: body, nowMs: now })).toBe('VALID');
  });
  it('says when a call is not signed at all, so the token rule can decide', () => {
    expect(checkWebhookSignature({ tokenHash, rawBody: body, nowMs: now })).toBe('ABSENT');
  });
  it('refuses a changed body, a wrong key and a half-signed call', () => {
    const good = signWebhook(tokenHash, ts, body);
    expect(checkWebhookSignature({ tokenHash, timestamp: ts, signature: good, rawBody: body.replace('20.4', '21.4'), nowMs: now })).toBe('WRONG');
    expect(checkWebhookSignature({ tokenHash, timestamp: ts, signature: signWebhook('0'.repeat(64), ts, body), rawBody: body, nowMs: now })).toBe('WRONG');
    expect(checkWebhookSignature({ tokenHash, timestamp: ts, rawBody: body, nowMs: now })).toBe('WRONG');
    expect(checkWebhookSignature({ tokenHash, timestamp: 'yesterday', signature: good, rawBody: body, nowMs: now })).toBe('WRONG');
  });
  it('refuses a correctly signed call that is more than five minutes old or ahead, so it cannot be sent again later', () => {
    const old = String(Math.floor(now / 1000) - 301);
    expect(checkWebhookSignature({ tokenHash, timestamp: old, signature: signWebhook(tokenHash, old, body), rawBody: body, nowMs: now })).toBe('STALE');
    const ahead = String(Math.floor(now / 1000) + 301);
    expect(checkWebhookSignature({ tokenHash, timestamp: ahead, signature: signWebhook(tokenHash, ahead, body), rawBody: body, nowMs: now })).toBe('STALE');
    const recent = String(Math.floor(now / 1000) - 200);
    expect(checkWebhookSignature({ tokenHash, timestamp: recent, signature: signWebhook(tokenHash, recent, body), rawBody: body, nowMs: now })).toBe('VALID');
  });
});
