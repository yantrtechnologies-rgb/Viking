/** Scheduled every minute (inside the VPC): turns new GPS points into alerts. */
import { runAlertCheck } from '../alerting.js';
import { appDatabase } from './db.js';
import { dynamoTrackingStore } from './trackingStore.js';

const tracking = dynamoTrackingStore(process.env.TRACKING_TABLE as string, process.env.TELEMETRY_TABLE as string);

export async function handler(): Promise<void> {
  const started = Date.now();
  const result = await runAlertCheck({ db: appDatabase(), tracking });
  console.log(JSON.stringify({ level: 'info', msg: 'alert check', ...result, ms: Date.now() - started }));
}
