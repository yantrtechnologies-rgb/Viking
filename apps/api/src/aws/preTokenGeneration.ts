import { AdminGetUserCommand, AdminUserGlobalSignOutCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { isDriverLogin } from '@viking/domain';

/**
 * Cognito pre-token-generation trigger. Adds `mfa_totp` to the ID token: "true" only when
 * this session passed two-step sign-in. The API refuses accounts with money or
 * user-management permissions until it is "true".
 *
 * Having an authenticator app set up is not enough on its own: a session opened with the
 * password alone, before the app was set up, would otherwise become "two-step" at its next
 * refresh. So the first time an account is seen with an authenticator, every earlier session
 * is ended and the moment is recorded. After that, each new sign-in is asked for the code,
 * and only those sessions exist.
 */
const cognito = new CognitoIdentityProviderClient({});
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

interface PreTokenEvent {
  triggerSource?: string;
  userPoolId: string;
  userName: string;
  response: { claimsOverrideDetails?: { claimsToAddOrOverride?: Record<string, string> } | null };
}

export interface MfaMarks {
  has(key: string): Promise<boolean>;
  set(key: string): Promise<void>;
  clear(key: string): Promise<void>;
}

/** Kept beside the driver PIN records (same small table, keys that no driver login can have). */
function dynamoMarks(table: string): MfaMarks {
  const Key = (key: string) => ({ login: key });
  return {
    has: async (key) => Boolean((await ddb.send(new GetCommand({ TableName: table, Key: Key(key), ConsistentRead: true }))).Item),
    set: async (key) => void (await ddb.send(new PutCommand({ TableName: table, Item: { ...Key(key), since: new Date().toISOString() } }))),
    clear: async (key) => void (await ddb.send(new DeleteCommand({ TableName: table, Key: Key(key) }))),
  };
}

export interface MfaAccount {
  hasAuthenticator: boolean;
  email: string;
}

/** Decides the claim. Separate from the AWS calls so the rule can be tested. */
export async function decideMfaClaim(input: {
  account: MfaAccount;
  key: string;
  /** False when the token is being renewed for a session that already exists. */
  freshSignIn: boolean;
  marks: MfaMarks;
  endEarlierSessions: () => Promise<void>;
}): Promise<boolean> {
  const { account, key, freshSignIn, marks } = input;
  // A PIN login can never count as two-step, whatever it sets up for itself.
  if (isDriverLogin(account.email)) return false;
  if (!account.hasAuthenticator) {
    // The authenticator was removed: the next time one is set up, start again.
    if (await marks.has(key)) await marks.clear(key);
    return false;
  }
  if (await marks.has(key)) return true;
  // First time this account is seen with an authenticator: sessions from before it cannot be
  // told apart from the owner's, so all of them end. Only a new sign-in, which was asked for
  // the code, counts from here.
  await input.endEarlierSessions();
  await marks.set(key);
  return freshSignIn;
}

export async function handler(event: PreTokenEvent): Promise<PreTokenEvent> {
  let totp = false;
  try {
    const table = process.env.SIGN_IN_STATE_TABLE;
    if (!table) throw new Error('SIGN_IN_STATE_TABLE is not set');
    const u = await cognito.send(new AdminGetUserCommand({ UserPoolId: event.userPoolId, Username: event.userName }));
    totp = await decideMfaClaim({
      account: {
        hasAuthenticator: (u.UserMFASettingList ?? []).includes('SOFTWARE_TOKEN_MFA'),
        email: u.UserAttributes?.find((a) => a.Name === 'email')?.Value ?? '',
      },
      key: `mfa#${event.userPoolId}#${event.userName}`,
      freshSignIn: event.triggerSource !== 'TokenGeneration_RefreshTokens',
      marks: dynamoMarks(table),
      endEarlierSessions: async () => void (await cognito.send(new AdminUserGlobalSignOutCommand({ UserPoolId: event.userPoolId, Username: event.userName }))),
    });
  } catch (err) {
    // Fail closed: without the claim the API treats the session as not two-step.
    totp = false;
    console.error(JSON.stringify({ level: 'error', msg: 'mfa lookup failed', error: String(err) }));
  }
  event.response = { claimsOverrideDetails: { claimsToAddOrOverride: { mfa_totp: totp ? 'true' : 'false' } } };
  return event;
}
