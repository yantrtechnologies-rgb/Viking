/**
 * Non-VPC worker on the outbox table's DynamoDB stream. Turns `user.invited` events into
 * Cognito invitations. The user's company is stored in the immutable custom:tenant_id
 * attribute, which the app client cannot write, so a user cannot move themselves into
 * another company.
 */
import { randomBytes } from 'node:crypto';
import {
  AdminCreateUserCommand,
  AdminGetUserCommand,
  AdminSetUserPasswordCommand,
  AdminUserGlobalSignOutCommand,
  UnsupportedUserStateException,
  UserNotFoundException,
  CognitoIdentityProviderClient,
  UsernameExistsException,
} from '@aws-sdk/client-cognito-identity-provider';
import type { DynamoDBBatchResponse, DynamoDBStreamEvent } from 'aws-lambda';

const cognito = new CognitoIdentityProviderClient({});

interface InvitePayload {
  userId: string;
  email: string;
  fullName: string;
  tenantId: string;
}

/** The company an existing sign-in account belongs to, or null when there is no such account. */
async function companyOfAccount(username: string): Promise<string | null | undefined> {
  try {
    const u = await cognito.send(new AdminGetUserCommand({ UserPoolId: process.env.USER_POOL_ID, Username: username }));
    return u.UserAttributes?.find((a) => a.Name === 'custom:tenant_id')?.Value ?? null;
  } catch (err) {
    if (err instanceof UserNotFoundException) return undefined;
    throw err;
  }
}

/** Ends every session of the account, so an old phone or browser has to sign in again. */
async function endSessions(p: InvitePayload): Promise<void> {
  const company = await companyOfAccount(p.email);
  if (company === undefined) return;
  if (company !== p.tenantId) throw new OtherCompanyError();
  await cognito.send(new AdminUserGlobalSignOutCommand({ UserPoolId: process.env.USER_POOL_ID, Username: p.email }));
}

/** The sign-in address is already an account of another company: never touch it. */
class OtherCompanyError extends Error {}

/**
 * Driver logins: created without any message (there is no real mailbox) and given a long
 * random password nobody knows, so the account is ready and can only sign in with the PIN.
 */
async function createDriverLogin(p: InvitePayload): Promise<void> {
  try {
    await cognito.send(
      new AdminCreateUserCommand({
        UserPoolId: process.env.USER_POOL_ID,
        Username: p.email,
        MessageAction: 'SUPPRESS',
        UserAttributes: [
          { Name: 'email', Value: p.email },
          { Name: 'email_verified', Value: 'true' },
          { Name: 'name', Value: p.fullName },
          { Name: 'custom:tenant_id', Value: p.tenantId },
        ],
      }),
    );
  } catch (err) {
    // A re-delivered event or a PIN reset: the account exists, just make sure it is ready.
    if (!(err instanceof UsernameExistsException)) throw err;
    // But only if it is this company's account. An account somebody else holds under this
    // address must not be adopted as the driver's, nor have its password replaced.
    if ((await companyOfAccount(p.email)) !== p.tenantId) throw new OtherCompanyError();
  }
  const password = `${randomBytes(24).toString('base64url')}aA1!`;
  await cognito.send(new AdminSetUserPasswordCommand({ UserPoolId: process.env.USER_POOL_ID, Username: p.email, Password: password, Permanent: true }));
}

export async function handler(event: DynamoDBStreamEvent): Promise<DynamoDBBatchResponse> {
  const failures: DynamoDBBatchResponse['batchItemFailures'] = [];
  for (const record of event.Records) {
    if (record.eventName !== 'INSERT') continue;
    const img = record.dynamodb?.NewImage;
    const type = img?.type?.S;
    if (type === 'driver.created') {
      const p = JSON.parse(img?.payload?.S ?? '{}') as InvitePayload;
      try {
        await createDriverLogin(p);
        console.log(JSON.stringify({ level: 'info', msg: 'driver login ready', userId: p.userId, tenantId: p.tenantId }));
      } catch (err) {
        if (err instanceof OtherCompanyError) {
          // Retrying cannot help: someone has to look at this.
          console.error(JSON.stringify({ level: 'error', msg: 'driver login address is held by an account of another company', userId: p.userId, tenantId: p.tenantId }));
          continue;
        }
        console.error(JSON.stringify({ level: 'error', msg: 'driver login failed', userId: p.userId, err: String(err) }));
        if (record.dynamodb?.SequenceNumber) failures.push({ itemIdentifier: record.dynamodb.SequenceNumber });
      }
      continue;
    }
    if (type === 'user.sessions_ended') {
      // A new driver PIN: the phone that held the old one is signed out.
      const p = JSON.parse(img?.payload?.S ?? '{}') as InvitePayload;
      try {
        await endSessions(p);
        console.log(JSON.stringify({ level: 'info', msg: 'sessions ended', userId: p.userId, tenantId: p.tenantId }));
      } catch (err) {
        if (err instanceof OtherCompanyError) {
          console.error(JSON.stringify({ level: 'error', msg: 'sessions not ended: the address is held by an account of another company', userId: p.userId, tenantId: p.tenantId }));
          continue;
        }
        console.error(JSON.stringify({ level: 'error', msg: 'ending sessions failed', userId: p.userId, err: String(err) }));
        if (record.dynamodb?.SequenceNumber) failures.push({ itemIdentifier: record.dynamodb.SequenceNumber });
      }
      continue;
    }
    if (type !== 'user.invited' && type !== 'user.reinvited') continue;
    const p = JSON.parse(img?.payload?.S ?? '{}') as InvitePayload;
    const create = (resend: boolean) =>
      cognito.send(
        new AdminCreateUserCommand({
          UserPoolId: process.env.USER_POOL_ID,
          Username: p.email,
          DesiredDeliveryMediums: ['EMAIL'],
          // A resend issues a new temporary password to an account that has not signed in yet.
          ...(resend ? { MessageAction: 'RESEND' as const } : {}),
          UserAttributes: [
            { Name: 'email', Value: p.email },
            { Name: 'email_verified', Value: 'true' },
            { Name: 'name', Value: p.fullName },
            { Name: 'custom:tenant_id', Value: p.tenantId },
          ],
        }),
      );
    try {
      if (type === 'user.reinvited') {
        try {
          await create(true);
        } catch (err) {
          // The first invitation never reached Cognito: create the account now.
          if (!(err instanceof UserNotFoundException)) throw err;
          await create(false);
        }
      } else {
        await create(false);
      }
      console.log(JSON.stringify({ level: 'info', msg: type === 'user.reinvited' ? 'invitation resent' : 'invitation sent', userId: p.userId, tenantId: p.tenantId }));
    } catch (err) {
      if (err instanceof UsernameExistsException) {
        // Already invited (a re-delivered event), or the address belongs to another company.
        // The second case means this invitation can never be used: say so loudly.
        const company = await companyOfAccount(p.email).catch(() => p.tenantId);
        if (company !== p.tenantId) console.error(JSON.stringify({ level: 'error', msg: 'invitation cannot be delivered: the address already has an account in another company', userId: p.userId, tenantId: p.tenantId }));
        else console.warn(JSON.stringify({ level: 'warn', msg: 'cognito user already exists', userId: p.userId }));
        continue;
      }
      if (err instanceof UnsupportedUserStateException) {
        // They set their own password in the meantime; nothing to resend.
        console.warn(JSON.stringify({ level: 'warn', msg: 'user already signed in, resend skipped', userId: p.userId }));
        continue;
      }
      console.error(JSON.stringify({ level: 'error', msg: 'invitation failed', userId: p.userId, err: String(err) }));
      if (record.dynamodb?.SequenceNumber) failures.push({ itemIdentifier: record.dynamodb.SequenceNumber });
    }
  }
  return { batchItemFailures: failures };
}
