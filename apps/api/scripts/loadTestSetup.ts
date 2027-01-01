/**
 * Sets up, and later closes, a throwaway company for a load test. NOT part of a normal
 * deployment: the stack only includes it when deployed with `-c loadTest=true`, and the next
 * ordinary deployment removes it again.
 *
 * It makes the company the way a person would, through the API's own routes, so every rule
 * applies and each tracker reaches the tracking store by the real path. Nothing outside AWS can
 * reach it; only someone allowed to invoke Lambda functions in this account can run it.
 *
 *   { "action": "setup", "trucks": 1000, "adminEmail": "..." }   -> the company and its trackers
 *   { "action": "close", "tenantId": "..." }                      -> suspends the company
 *
 * The tracker tokens come back in the answer, once, and are never logged. They only open the
 * throwaway company's trackers.
 */
import type { Context } from 'hono';
import { createApp } from '../src/app.js';
import type { Claims } from '../src/context.js';
import { appDatabase } from '../src/aws/db.js';
import { dynamoOutbox } from '../src/aws/outbox.js';
import { dynamoTrackingStore } from '../src/aws/trackingStore.js';
import { whatsappChannel } from '../src/aws/notificationResults.js';

interface SetupEvent {
  action: 'setup' | 'close';
  trucks?: number;
  adminEmail?: string;
  tenantId?: string;
}

const encode = (c: Claims) => `load.${Buffer.from(JSON.stringify(c)).toString('base64url')}`;
const decode = (token: string): Claims | null => {
  if (!token.startsWith('load.')) return null;
  try {
    return { emailVerified: true, ...JSON.parse(Buffer.from(token.slice(5), 'base64url').toString()) } as Claims;
  } catch {
    return null;
  }
};

export async function handler(event: SetupEvent) {
  const app = createApp(
    {
      db: appDatabase(),
      enforceMfa: true,
      outbox: dynamoOutbox(process.env.OUTBOX_TABLE as string),
      tracking: dynamoTrackingStore(process.env.TRACKING_TABLE as string, process.env.TELEMETRY_TABLE as string),
      notifications: whatsappChannel(process.env.OUTBOX_TABLE as string, undefined, undefined),
      getClaims: (c) => decode(((c as Context).req.header('authorization') ?? '').replace(/^Bearer\s+/i, '')),
    },
    (msg, data) => console.error(JSON.stringify({ level: 'error', msg, data })),
  );
  const call = async (method: string, path: string, claims: Claims, body?: unknown) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${encode(claims)}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    const parsed = text ? JSON.parse(text) : null;
    if (res.status >= 300) throw new Error(`${method} ${path} answered ${res.status}: ${parsed?.message ?? ''}`);
    return parsed;
  };
  const platform: Claims = { sub: 'load-platform', email: 'platform@viking.local', groups: ['platform-admin'], mfa: true };
  const started = Date.now();

  if (event.action === 'close') {
    if (!event.tenantId) throw new Error('tenantId is needed');
    await call('PATCH', `/v1/platform/tenants/${event.tenantId}/status`, platform, { status: 'SUSPENDED' });
    console.log(JSON.stringify({ level: 'info', msg: 'load test company suspended', tenantId: event.tenantId }));
    return { tenantId: event.tenantId, status: 'SUSPENDED' };
  }

  const trucks = Math.floor(Number(event.trucks));
  if (!(trucks >= 1 && trucks <= 2000)) throw new Error('trucks must be between 1 and 2000');
  if (!event.adminEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(event.adminEmail)) throw new Error('adminEmail is needed');
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const made = await call('POST', '/v1/platform/tenants', platform, {
    name: `Load test ${stamp} (throwaway)`,
    slug: `loadtest-${stamp}`,
    fleetLimit: trucks,
    admin: { email: event.adminEmail, fullName: 'Load Test' },
  });
  const tenantId = made.tenant.id as string;
  const admin: Claims = { sub: `load-admin-${stamp}`, email: event.adminEmail.toLowerCase(), tenantId, groups: [], mfa: true };
  await call('GET', '/v1/me', admin);
  const branchId = (await call('GET', '/v1/branches', admin)).items[0].id as string;

  // Number plates in a series that no real state uses, so they can never be mistaken for real trucks.
  const devices: Array<{ deviceId: string; token: string; registrationNo: string }> = [];
  for (let i = 1; i <= trucks; i++) {
    const registrationNo = `ZZ99LT${String(i).padStart(4, '0')}`;
    const v = await call('POST', '/v1/vehicles', admin, { branchId, registrationNo, vehicleType: 'Load test' });
    const d = await call('POST', `/v1/vehicles/${v.id}/devices`, admin, { deviceId: `LT${stamp}-${i}`, protocol: 'VIKING_JSON', label: 'Load test' });
    devices.push({ deviceId: d.device.deviceId, token: d.token, registrationNo });
  }
  console.log(JSON.stringify({ level: 'info', msg: 'load test company made', tenantId, trucks, seconds: Math.round((Date.now() - started) / 1000) }));
  return { tenantId, trucks, seconds: Math.round((Date.now() - started) / 1000), devices };
}
