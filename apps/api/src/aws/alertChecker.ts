/** Scheduled every minute (inside the VPC): turns new GPS points into alerts. */
import { runAlertCheck } from '../alerting.js';
import { runLeakageScan } from '../leakage.js';
import { runRegularBookings } from '../bookingTemplates.js';
import { runNotifications } from '../notifications.js';
import { relayOutbox } from '../outbox.js';
import { dynamoOutbox } from './outbox.js';
import { appDatabase } from './db.js';
import { dynamoTrackingStore } from './trackingStore.js';

const tracking = dynamoTrackingStore(process.env.TRACKING_TABLE as string, process.env.TELEMETRY_TABLE as string);

export async function handler(): Promise<void> {
  const started = Date.now();
  const result = await runAlertCheck({ db: appDatabase(), tracking });
  console.log(JSON.stringify({ level: 'info', msg: 'alert check', ...result, ms: Date.now() - started }));
  // Tell the people on each company's notification rules, and escalate what nobody answered.
  try {
    const sent = await runNotifications(appDatabase());
    if (sent.queued) {
      await relayOutbox({ db: appDatabase(), outbox: dynamoOutbox(process.env.OUTBOX_TABLE as string), getClaims: () => null }, { tenantId: null, platformAdmin: true });
      console.log(JSON.stringify({ level: 'info', msg: 'notifications queued', ...sent }));
    }
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'notifications failed', error: String(err) }));
  }
  // Regular bookings: today's trips, checked every quarter of an hour so a booking added or
  // switched on during the day is picked up. Each day's trip is made once.
  if (new Date().getUTCMinutes() % 15 === 0) {
    try {
      const made = await runRegularBookings(appDatabase());
      if (made.booked) console.log(JSON.stringify({ level: 'info', msg: 'regular bookings', ...made }));
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'regular bookings failed', error: String(err) }));
    }
  }
  // Once a day, at 06:00 India time (00:30 UTC), look for earned money that was not billed.
  const now = new Date();
  if (now.getUTCHours() === 0 && now.getUTCMinutes() === 30) {
    try {
      console.log(JSON.stringify({ level: 'info', msg: 'leakage scan', ...(await runLeakageScan(appDatabase(), now)) }));
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'leakage scan failed', error: String(err) }));
    }
  }
}
