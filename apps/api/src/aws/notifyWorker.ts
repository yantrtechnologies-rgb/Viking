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
import { SendWhatsAppMessageCommand, SocialMessagingClient } from '@aws-sdk/client-socialmessaging';
import type { DynamoDBBatchResponse, DynamoDBStreamEvent } from 'aws-lambda';
import { WHATSAPP_TEMPLATE } from '@viking/domain';
import { NOTIFICATION_EVENT } from '../notifications.js';
import { notificationResultKey } from './notificationResults.js';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const social = new SocialMessagingClient({});
const RESULT_DAYS = 30;

interface Payload {
  notificationId: string;
  phone: string;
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
    if (record.eventName !== 'INSERT' || img?.type?.S !== NOTIFICATION_EVENT) continue;
    const tenantId = img.tenantId?.S as string;
    const p = JSON.parse(img.payload?.S ?? '{}') as Payload;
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
