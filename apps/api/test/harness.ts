import { generateKeyPairSync } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { Context } from 'hono';
import { loadMigrations, migrate, schema, type Database, type SqlExecutor } from '@viking/db';
import { createApp } from '../src/app.js';
import type { Claims, OutboxPublisher, TrackingStore, TrailPoint, VehiclePosition } from '../src/context.js';

export interface Harness {
  pg: PGlite;
  db: Database;
  published: Array<{ id: string; tenantId: string; type: string; payload: unknown }>;
  /** In-memory stand-in for the DynamoDB tracking tables. */
  positions: Map<string, VehiclePosition[]>;
  trails: Map<string, TrailPoint[]>;
  /** Private half of the sealing key pair (what the poller holds in AWS). */
  sealPrivateKey: string;
  /** In-memory stand-in for the driver PIN table: login -> PIN hash. */
  pins: Map<string, string>;
  call: (method: string, path: string, claims: Claims | null, body?: unknown) => Promise<{ status: number; body: any }>;
  /** Runs SQL as the PostgreSQL superuser (bypasses RLS); for setup and tamper tests only. */
  asSuperuser: <T>(fn: () => Promise<T>) => Promise<T>;
}

export async function createHarness(opts: { enforceMfa?: boolean } = {}): Promise<Harness> {
  const pg = new PGlite();
  const exec: SqlExecutor = {
    exec: async (sql) => {
      await pg.exec(sql);
    },
    query: async <T>(sql: string, params?: unknown[]) => (await pg.query<T>(sql, params)).rows,
  };
  await migrate(exec, await loadMigrations());
  // From here on, every query runs as the restricted application role, exactly like the
  // Lambda functions in AWS: no superuser, no BYPASSRLS, so the policies are really tested.
  await pg.exec('set role viking_app');

  const db = drizzle(pg, { schema }) as unknown as Database;
  const published: Harness['published'] = [];
  const outbox: OutboxPublisher = {
    publish: async (events) => {
      published.push(...events);
    },
  };
  const pins = new Map<string, string>();
  const positions = new Map<string, VehiclePosition[]>();
  const trails = new Map<string, TrailPoint[]>();
  const tracking: TrackingStore = {
    positions: async (tenantId) => positions.get(tenantId) ?? [],
    trail: async (tenantId, vehicleId, from, to) =>
      (trails.get(`${tenantId}/${vehicleId}`) ?? []).filter((p) => p.ts >= from && p.ts <= to),
  };
  const seal = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const app = createApp({
    db,
    enforceMfa: opts.enforceMfa,
    outbox,
    tracking,
    sealKey: seal.publicKey,
    driverPins: { setPin: async (login, hash) => void pins.set(login, hash) },
    evidence: {
      uploadUrl: async (key) => `https://evidence.test/${key}?signature=put`,
      downloadUrl: async (key) => `https://evidence.test/${key}?signature=get`,
    },
    getClaims: (c) => {
      const raw = (c as Context).req.header('x-test-claims');
      return raw ? (JSON.parse(raw) as Claims) : null;
    },
  });

  return {
    pg,
    db,
    published,
    positions,
    trails,
    sealPrivateKey: seal.privateKey,
    pins,
    call: async (method, path, claims, body) => {
      const res = await app.request(path, {
        method,
        headers: {
          'content-type': 'application/json',
          ...(claims ? { 'x-test-claims': JSON.stringify(claims) } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    },
    asSuperuser: async (fn) => {
      await pg.exec('reset role');
      try {
        return await fn();
      } finally {
        await pg.exec('set role viking_app');
      }
    },
  };
}

export const platformAdmin: Claims = { sub: 'platform-1', groups: ['platform-admin'] };

export function user(sub: string, email: string, tenantId: string): Claims {
  return { sub, email, tenantId, groups: [] };
}
