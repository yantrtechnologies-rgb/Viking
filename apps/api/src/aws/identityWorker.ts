/**
 * Non-VPC worker on the outbox table's DynamoDB stream. Turns `user.invited` events into
 * Cognito invitations. The user's company is stored in the immutable custom:tenant_id
 * attribute, which the app client cannot write, so a user cannot move themselves into
 * another company.
 */
import {
  AdminCreateUserCommand,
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

export async function handler(event: DynamoDBStreamEvent): Promise<DynamoDBBatchResponse> {
  const failures: DynamoDBBatchResponse['batchItemFailures'] = [];
  for (const record of event.Records) {
    if (record.eventName !== 'INSERT') continue;
    const img = record.dynamodb?.NewImage;
    const type = img?.type?.S;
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
        // Already invited (a re-delivered event) or the email belongs to another company.
        console.warn(JSON.stringify({ level: 'warn', msg: 'cognito user already exists', userId: p.userId }));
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
