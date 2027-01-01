/**
 * One-time loader for the demo company on the live site. NOT part of a normal deployment:
 * the stack only includes it when deployed with `-c demoLoader=true`, and the next ordinary
 * deployment removes it again.
 *
 * Runs inside the VPC with the same access as the core API, and makes the demo company the
 * way scripts/local.ts does: through the API's own routes, so every rule applies. The
 * difference from the core API is who is asking: this function is never behind the API
 * Gateway, so it says itself which demo person each call is made as. Nothing outside AWS can
 * reach it; only someone allowed to invoke Lambda functions in this account can run it.
 *
 * The master database credentials arrive in the invocation payload (from demoLoaderStarter),
 * as for migrations. They are used only to put the demo trips' dates in the past, which the
 * app's own database user is not allowed to do. The payload is never logged.
 */
import type { Context } from 'hono';
import postgres from 'postgres';
import type { GpsPoint } from '@viking/domain';
import { createApp } from '../src/app.js';
import type { Claims } from '../src/context.js';
import { appDatabase } from '../src/aws/db.js';
import { dynamoOutbox } from '../src/aws/outbox.js';
import { dynamoTrackingStore } from '../src/aws/trackingStore.js';
import { s3EvidenceStore } from '../src/aws/evidenceStore.js';
import { dynamoDriverPinStore } from '../src/aws/driverPinStore.js';
import { storePoints } from '../src/aws/telemetryWriter.js';
import { whatsappChannel } from '../src/aws/notificationResults.js';
import { loadDemoData, type DemoEmails } from './demo-data.js';


interface LoaderEvent {
  host: string;
  port: number;
  dbname: string;
  username: string;
  password: string;
  emails: DemoEmails;
}

const encode = (c: Claims) => `demo.${Buffer.from(JSON.stringify(c)).toString('base64url')}`;
const decode = (token: string): Claims | null => {
  if (!token.startsWith('demo.')) return null;
  try {
    return { emailVerified: true, ...JSON.parse(Buffer.from(token.slice(5), 'base64url').toString()) } as Claims;
  } catch {
    return null;
  }
};

const isEmail = (v: unknown): v is string => typeof v === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);

export async function handler(event: LoaderEvent) {
  const emails = event.emails;
  if (!emails || ![emails.owner, emails.ops, emails.accounts, emails.vendor].every(isEmail)) {
    throw new Error('emails.owner, emails.ops, emails.accounts and emails.vendor are all needed');
  }
  if (new Set([emails.owner, emails.ops, emails.accounts, emails.vendor].map((e) => e.toLowerCase())).size !== 4) {
    throw new Error('The four people need four different email addresses');
  }
  const started = Date.now();

  const app = createApp(
    {
      db: appDatabase(),
      enforceMfa: true,
      outbox: dynamoOutbox(process.env.OUTBOX_TABLE as string),
      tracking: dynamoTrackingStore(process.env.TRACKING_TABLE as string, process.env.TELEMETRY_TABLE as string),
      sealKey: process.env.SEAL_PUBLIC_KEY,
      evidence: s3EvidenceStore(process.env.EVIDENCE_BUCKET as string),
      notifications: whatsappChannel(process.env.OUTBOX_TABLE as string, undefined, undefined),
      driverPins: dynamoDriverPinStore(process.env.DRIVER_PIN_TABLE as string),
      getClaims: (c) => decode(((c as Context).req.header('authorization') ?? '').replace(/^Bearer\s+/i, '')),
    },
    (msg, data) => console.error(JSON.stringify({ level: 'error', msg, data })),
  );

  let tenantId: string | null = null;
  const call = async (method: string, path: string, claims: Claims | null, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { 'content-type': 'application/json', ...(claims ? { authorization: `Bearer ${encode(claims)}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const parsed = text ? JSON.parse(text) : null;
    if (method === 'POST' && path === '/v1/platform/tenants' && res.status < 300) tenantId = parsed.tenant.id;
    return { status: res.status, body: parsed };
  };

  const master = postgres({
    host: event.host,
    port: event.port,
    database: event.dbname,
    username: event.username,
    password: event.password,
    ssl: { rejectUnauthorized: true },
    max: 1,
    connect_timeout: 10,
    onnotice: () => undefined,
  });
  // Row-level security binds the owner too: every statement runs inside the demo company.
  const asOwner = async <T>(q: string, params: unknown[] = []): Promise<T[]> => {
    if (!tenantId) throw new Error('No demo company yet');
    const id = tenantId;
    return master.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${id}, true)`;
      return (await tx.unsafe(q, params as never[])) as unknown as T[];
    }) as Promise<T[]>;
  };
  // Dates in the past are a nicety: if one cannot be set, the company is still complete.
  let datesNotSet = 0;
  const sql = async <T>(q: string, params?: unknown[]): Promise<T[]> => {
    try {
      return await asOwner<T>(q, params);
    } catch (err) {
      datesNotSet++;
      console.warn(JSON.stringify({ level: 'warn', msg: 'date not set', err: String(err) }));
      return [];
    }
  };

  // GPS points are kept until the end and written in batches, like a tracker catching up.
  const trails = new Map<string, { target: Parameters<typeof storePoints>[0]; points: GpsPoint[] }>();
  const writePoint = (
    tenant: string,
    vehicleId: string,
    ownerId: string | null,
    deviceId: string,
    source: 'DEVICE' | 'PHONE',
    p: { ts: string; lat: number; lng: number; speed?: number | null; accuracy?: number | null },
  ) => {
    const trail = trails.get(vehicleId) ?? { target: { tenantId: tenant, vehicleId, ownerId, deviceId, source }, points: [] };
    trail.points.push({ ts: p.ts, lat: p.lat, lng: p.lng, ...(p.speed != null ? { speed: p.speed } : {}), ...(p.accuracy != null ? { accuracy: p.accuracy } : {}) });
    trails.set(vehicleId, trail);
    return true;
  };

  try {
    const demo = await loadDemoData({ call, sql, writePoint, emails, live: true });

    let points = 0;
    for (const { target, points: all } of trails.values()) {
      for (let i = 0; i < all.length; i += 25) points += (await storePoints(target, all.slice(i, i + 25))).stored;
    }

    // The loader acted as each person. Put their logins back to "invited", so each one is
    // joined to the real sign-in the first time that person signs in.
    const reset = await asOwner<{ id: string }>(
      `update app_user set cognito_sub = null, status = 'INVITED', updated_at = now()
       where cognito_sub like 'demo-%' or cognito_sub like 'driver-%' returning id`,
    );

    const result = {
      tenantId: demo.tenantId,
      people: reset.length,
      drivers: demo.drivers.length,
      gpsPoints: points,
      datesNotSet,
      seconds: Math.round((Date.now() - started) / 1000),
    };
    console.log(JSON.stringify({ level: 'info', msg: 'demo company loaded', ...result }));
    return result;
  } finally {
    await master.end({ timeout: 5 });
  }
}
