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
  /** Connections someone pressed "Test now" on. */
  testRequests: string[];
  /** Live-map connections cut after access changed: company, and the one person when named. */
  droppedLive: Array<{ tenantId: string; userId?: string }>;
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
  const testRequests: string[] = [];
  const positions = new Map<string, VehiclePosition[]>();
  const trails = new Map<string, TrailPoint[]>();
  const droppedLive: Harness['droppedLive'] = [];
  const tracking: TrackingStore = {
    dropLive: async (tenantId, userId) => {
      droppedLive.push({ tenantId, userId });
      return 1;
    },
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
    // Place search and routing stand-in: one place and two fixed routes, no network.
    geo: {
      suggest: async (text) => (text.toLowerCase().startsWith('cut') ? [{ id: 'p-cuttack', title: 'Cuttack', address: 'Cuttack, Odisha' }] : []),
      place: async (id) => (id === 'p-cuttack' ? { id, name: 'Cuttack', address: 'Cuttack, Odisha', position: [85.883, 20.4625] } : null),
      routes: async (from, to) => [
        { line: [from, to], distanceKm: 30.2, durationMinutes: 48, roadLabel: 'NH16' },
        { line: [from, [from[0] + 0.1, (from[1] + to[1]) / 2], to], distanceKm: 41.5, durationMinutes: 70, roadLabel: 'SH12' },
      ],
    },
    outbox,
    tracking,
    sealKey: seal.publicKey,
    assistant: { enabled: true },
    integrationControl: {
      requestTest: async (id) => void testRequests.push(id),
      syncLog: async (id) => [{ at: '2026-12-27T06:00:00.000Z', ok: true, state: 'OK', received: 2, stored: 2, for: id }],
    },
    driverPins: { setPin: async (login, hash) => void pins.set(login, hash) },
    phoneGps: async (t, points) => {
      const key = `${t.tenantId}/${t.vehicleId}`;
      const trail = trails.get(key) ?? [];
      let stored = 0;
      let duplicates = 0;
      for (const pt of points) {
        const ts = typeof pt.ts === 'number' ? new Date(pt.ts).toISOString() : new Date(pt.ts).toISOString();
        if (trail.some((x) => x.ts === ts)) {
          duplicates++;
          continue;
        }
        trail.push({ ts, lat: pt.lat, lng: pt.lng, speed: pt.speed ?? null, accuracy: pt.accuracy ?? null, source: 'PHONE' });
        stored++;
      }
      trail.sort((a, b) => a.ts.localeCompare(b.ts));
      trails.set(key, trail);
      const newest = trail.at(-1);
      if (newest) {
        const list = (positions.get(t.tenantId) ?? []).filter((x) => x.vehicleId !== t.vehicleId);
        list.push({ vehicleId: t.vehicleId, lat: newest.lat, lng: newest.lng, accuracy: newest.accuracy, speed: newest.speed, heading: null, deviceTs: newest.ts, receivedAt: new Date().toISOString(), source: 'PHONE', deviceId: `phone:${t.userId}`, ownerId: t.ownerId });
        positions.set(t.tenantId, list);
      }
      return { stored, duplicates, rejected: 0 };
    },
    evidence: {
      uploadUrl: async (key) => `https://evidence.test/${key}?signature=put`,
      downloadUrl: async (key) => `https://evidence.test/${key}?signature=get`,
    },
    getClaims: (c) => {
      const raw = (c as Context).req.header('x-test-claims');
      return raw ? ({ emailVerified: true, ...JSON.parse(raw) } as Claims) : null;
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
    testRequests,
    droppedLive,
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
