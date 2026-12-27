/**
 * Non-VPC worker on the outbox table's stream: sends `notification.whatsapp` events through
 * AWS End User Messaging Social (the WhatsApp Business channel) and writes what happened
 * next to the event, where the API reads it.
 *
 * Until a WhatsApp number is registered and its id is configured, nothing is sent and nothing
 * is reported as sent.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { SendWhatsAppMessageCommand, SocialMessagingClient } from '@aws-sdk/client-socialmessaging';
import type { DynamoDBBatchResponse, DynamoDBStreamEvent } from 'aws-lambda';
import { WHATSAPP_TEMPLATE } from '@viking/domain';
import { EMAIL_NOTIFICATION_EVENT, NOTIFICATION_EVENT } from '../notifications.js';
import { notificationResultKey } from './notificationResults.js';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const social = new SocialMessagingClient({});
const ses = new SESv2Client({});
const RESULT_DAYS = 30;

interface Payload {
  notificationId: string;
  phone: string;
  /** Set on email events, where there is no phone. */
  email?: string;
  name?: string;
  company: string;
  text: string;
  truck: string;
}

const text = (value: string) => ({ type: 'text', text: value });

export async function handler(event: DynamoDBStreamEvent): Promise<DynamoDBBatchResponse> {
  const failures: DynamoDBBatchResponse['batchItemFailures'] = [];
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  for (const record of event.Records) {
    const img = record.dynamodb?.NewImage;
    const type = img?.type?.S;
    if (record.eventName !== 'INSERT' || (type !== NOTIFICATION_EVENT && type !== EMAIL_NOTIFICATION_EVENT)) continue;
    const tenantId = img!.tenantId?.S as string;
    const p = JSON.parse(img!.payload?.S ?? '{}') as Payload;
    if (type === EMAIL_NOTIFICATION_EVENT) {
      const retry = await sendEmail(tenantId, p);
      if (retry && record.dynamodb?.SequenceNumber) failures.push({ itemIdentifier: record.dynamodb.SequenceNumber });
      continue;
    }
    if (!phoneNumberId) {
      console.warn(JSON.stringify({ level: 'warn', msg: 'whatsapp not connected, message not sent', notificationId: p.notificationId, tenantId }));
      continue;
    }
    let state: 'SENT' | 'FAILED' = 'SENT';
    let error: string | undefined;
    try {
      const message = {
        messaging_product: 'whatsapp',
        to: p.phone,
        type: 'template',
        template: {
          name: WHATSAPP_TEMPLATE.name,
          language: { code: WHATSAPP_TEMPLATE.language },
          components: [{ type: 'body', parameters: [text(p.company), text(p.text), text(p.truck)] }],
        },
      };
      await social.send(
        new SendWhatsAppMessageCommand({
          originationPhoneNumberId: phoneNumberId,
          metaApiVersion: process.env.WHATSAPP_API_VERSION ?? 'v20.0',
          message: new TextEncoder().encode(JSON.stringify(message)),
        }),
      );
    } catch (err) {
      const name = (err as { name?: string }).name ?? 'Error';
      // Busy or briefly unavailable: let the stream deliver the event again.
      if (name === 'ThrottledRequestException' || name === 'InternalServiceException' || name === 'DependencyException') {
        console.warn(JSON.stringify({ level: 'warn', msg: 'whatsapp send will be retried', notificationId: p.notificationId, name }));
        if (record.dynamodb?.SequenceNumber) failures.push({ itemIdentifier: record.dynamodb.SequenceNumber });
        continue;
      }
      state = 'FAILED';
      error = `${name}: ${String((err as Error).message ?? '').slice(0, 300)}`;
      console.error(JSON.stringify({ level: 'error', msg: 'whatsapp send failed', notificationId: p.notificationId, tenantId, error }));
    }
    await ddb.send(
      new PutCommand({
        TableName: process.env.OUTBOX_TABLE,
        Item: { ...notificationResultKey(tenantId, p.notificationId), type: 'notification.result', state, error, at: new Date().toISOString(), ttl: Math.floor(Date.now() / 1000) + RESULT_DAYS * 86_400 },
      }),
    );
    if (state === 'SENT') console.log(JSON.stringify({ level: 'info', msg: 'whatsapp sent', notificationId: p.notificationId, tenantId }));
  }
  return { batchItemFailures: failures };
}

const escapeHtml = (v: string) => v.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] as string);

/** Sends one alert email and records what happened. Returns true when it should be tried again. */
async function sendEmail(tenantId: string, p: Payload): Promise<boolean> {
  const from = process.env.ALERT_EMAIL_FROM;
  if (!from || !p.email) {
    console.warn(JSON.stringify({ level: 'warn', msg: 'email not set up, message not sent', notificationId: p.notificationId, tenantId }));
    return false;
  }
  let state: 'SENT' | 'FAILED' = 'SENT';
  let error: string | undefined;
  const lines = [`Viking alert for ${p.company}`, '', p.text, `Truck ${p.truck}`, '', 'Open Viking to respond: https://viking.xolnet.in/alerts', '', 'You get this because your company added you to an alert rule in Viking. Ask your company admin to remove you if you should not.'];
  try {
    await ses.send(
      new SendEmailCommand({
        FromEmailAddress: `Viking <${from}>`,
        ReplyToAddresses: [from],
        Destination: { ToAddresses: [p.email] },
        Content: {
          Simple: {
            Subject: { Data: `Viking alert: ${p.text}`.slice(0, 150), Charset: 'UTF-8' },
            Body: {
              Text: { Data: lines.join('\n'), Charset: 'UTF-8' },
              Html: { Data: lines.map((l) => (l ? `<p>${escapeHtml(l).replace('https://viking.xolnet.in/alerts', '<a href="https://viking.xolnet.in/alerts">https://viking.xolnet.in/alerts</a>')}</p>`  : '')).join(''), Charset: 'UTF-8' },
            },
          },
        },
      }),
    );
  } catch (err) {
    const name = (err as { name?: string }).name ?? 'Error';
    if (name === 'TooManyRequestsException' || name === 'LimitExceededException' || name === 'InternalServiceErrorException') {
      console.warn(JSON.stringify({ level: 'warn', msg: 'email send will be retried', notificationId: p.notificationId, name }));
      return true;
    }
    state = 'FAILED';
    error = `${name}: ${String((err as Error).message ?? '').slice(0, 300)}`;
    console.error(JSON.stringify({ level: 'error', msg: 'email send failed', notificationId: p.notificationId, tenantId, error }));
  }
  await ddb.send(
    new PutCommand({
      TableName: process.env.OUTBOX_TABLE,
      Item: { ...notificationResultKey(tenantId, p.notificationId), type: 'notification.result', state, error, at: new Date().toISOString(), ttl: Math.floor(Date.now() / 1000) + RESULT_DAYS * 86_400 },
    }),
  );
  if (state === 'SENT') console.log(JSON.stringify({ level: 'info', msg: 'email sent', notificationId: p.notificationId, tenantId }));
  return false;
}
