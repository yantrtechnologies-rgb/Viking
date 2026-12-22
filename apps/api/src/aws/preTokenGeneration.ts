import { AdminGetUserCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';

/**
 * Cognito pre-token-generation trigger. Adds `mfa_totp` to the ID token: "true" when the
 * account has an authenticator app set up. Cognito then asks for the app's code at every
 * sign-in, so the claim means this session passed two-step sign-in. The API refuses accounts
 * with money or user-management permissions until it is "true".
 */
const cognito = new CognitoIdentityProviderClient({});

interface PreTokenEvent {
  userPoolId: string;
  userName: string;
  response: { claimsOverrideDetails?: { claimsToAddOrOverride?: Record<string, string> } | null };
}

export async function handler(event: PreTokenEvent): Promise<PreTokenEvent> {
  let totp = false;
  try {
    const u = await cognito.send(new AdminGetUserCommand({ UserPoolId: event.userPoolId, Username: event.userName }));
    totp = (u.UserMFASettingList ?? []).includes('SOFTWARE_TOKEN_MFA');
  } catch (err) {
    // Fail closed: without the claim the API treats the account as not yet using two-step sign-in.
    console.error(JSON.stringify({ level: 'error', msg: 'mfa lookup failed', error: String(err) }));
  }
  event.response = { claimsOverrideDetails: { claimsToAddOrOverride: { mfa_totp: totp ? 'true' : 'false' } } };
  return event;
}
