/** Scheduled every minute (inside the VPC): turns new GPS points into alerts. */
import { runAlertCheck } from '../alerting.js';
import { runLeakageScan } from '../leakage.js';
import { appDatabase } from './db.js';
import { dynamoTrackingStore } from './trackingStore.js';

const tracking = dynamoTrackingStore(process.env.TRACKING_TABLE as string, process.env.TELEMETRY_TABLE as string);

export async function handler(): Promise<void> {
  const started = Date.now();
  const result = await runAlertCheck({ db: appDatabase(), tracking });
  console.log(JSON.stringify({ level: 'info', msg: 'alert check', ...result, ms: Date.now() - started }));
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
