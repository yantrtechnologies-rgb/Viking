import type { Claims } from '../context.js';

/**
 * Reads the claims API Gateway's JWT authorizer has already verified against the
 * Cognito user pool. HTTP APIs flatten list claims to a string like "[a b]".
 */
export function claimsFromApiGateway(raw: Record<string, unknown> | undefined): Claims | null {
  if (!raw || typeof raw.sub !== 'string') return null;
  const groupsRaw = raw['cognito:groups'];
  const groups = Array.isArray(groupsRaw)
    ? groupsRaw.map(String)
    : typeof groupsRaw === 'string'
      ? groupsRaw.replace(/^\[|\]$/g, '').split(/[\s,]+/).filter(Boolean)
      : [];
  return {
    sub: raw.sub,
    email: typeof raw.email === 'string' ? raw.email : undefined,
    emailVerified: raw.email_verified === 'true' || raw.email_verified === true,
    tenantId: typeof raw['custom:tenant_id'] === 'string' ? (raw['custom:tenant_id'] as string) : undefined,
    groups,
    // Added to the ID token by the Cognito pre-token-generation trigger.
    mfa: raw.mfa_totp === 'true' || raw.mfa_totp === true,
  };
}
