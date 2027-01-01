/**
 * Viking on this computer, for trying every screen with demo data. NOT used in AWS.
 *
 *   npx tsx apps/api/scripts/local.ts          (then: npm run dev:local -w @viking/web)
 *
 * - The database is PostgreSQL in memory (PGlite) with the real migrations and the real
 *   row-level security; it is filled with demo data at every start.
 * - Sign-in is replaced by a "choose a demo person" screen: the token is the person's claims,
 *   readable only by this server. The AWS API never accepts such tokens (its JWT authorizer
 *   checks Cognito signatures), and the deployed config.json never offers this screen.
 * - Drivers sign in with the real Employee ID + PIN rules, through a small stand-in for the
 *   Cognito calls the driver app makes.
 * - Photos are kept in .local/evidence; GPS positions are simulated for trucks on the road.
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { Context } from 'hono';
import { loadMigrations, migrate, schema, type Database, type SqlExecutor } from '@viking/db';
import { decidePinAttempt, simulatedPosition, SIMULATED_YIELDS_TO_REAL_MINUTES, type PinRecord } from '@viking/domain';
import { createApp } from '../src/app.js';
import { runAlertCheck } from '../src/alerting.js';
import { runNotifications } from '../src/notifications.js';
import { assistantAskSchema } from '@viking/domain';
import { answerQuestion } from '../src/assistant/answer.js';
import { runRegularBookings } from '../src/bookingTemplates.js';
import type { Claims, TrackingStore, TrailPoint, VehiclePosition } from '../src/context.js';
import { verifyPin } from '../src/pin.js';
import { loadDemoData, simulateTraffic, type DemoPerson } from './demo-data.js';
import { demoGeoProvider } from './geoDemo.js';

const PORT = Number(process.env.PORT ?? 8787);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const evidenceDir = join(root, '.local', 'evidence');
mkdirSync(evidenceDir, { recursive: true });

const encode = (c: Claims) => `dev.${Buffer.from(JSON.stringify(c)).toString('base64url')}`;
const decode = (token: string): Claims | null => {
  if (!token.startsWith('dev.')) return null;
  try {
    return { emailVerified: true, ...JSON.parse(Buffer.from(token.slice(4), 'base64url').toString()) } as Claims;
  } catch {
    return null;
  }
};

async function main() {
  const pg = new PGlite();
  const exec: SqlExecutor = {
    exec: async (sql) => void (await pg.exec(sql)),
    query: async <T>(sql: string, params?: unknown[]) => (await pg.query<T>(sql, params)).rows,
  };
  await migrate(exec, await loadMigrations());
  await pg.exec('set role viking_app');
  const db = drizzle(pg, { schema }) as unknown as Database;

  const positions = new Map<string, VehiclePosition[]>();
  const trails = new Map<string, TrailPoint[]>();
  const pins = new Map<string, PinRecord>();
  const tracking: TrackingStore = {
    positions: async (t) => positions.get(t) ?? [],
    trail: async (t, v, from, to) => (trails.get(`${t}/${v}`) ?? []).filter((p) => p.ts >= from && p.ts <= to),
  };
  const writePoint = (tenantId: string, vehicleId: string, ownerId: string | null, deviceId: string, source: 'DEVICE' | 'PHONE' | 'SIMULATED', p: Omit<TrailPoint, 'source'> & { heading?: number }) => {
    const key = `${tenantId}/${vehicleId}`;
    const trail = trails.get(key) ?? [];
    if (trail.some((x) => x.ts === p.ts)) return false;
    trail.push({ ...p, source });
    trail.sort((a, b) => a.ts.localeCompare(b.ts));
    trails.set(key, trail);
    const newest = trail.at(-1)!;
    const list = (positions.get(tenantId) ?? []).filter((x) => x.vehicleId !== vehicleId);
    list.push({ vehicleId, lat: newest.lat, lng: newest.lng, accuracy: newest.accuracy, speed: newest.speed, heading: p.heading ?? null, ignition: p.ignition ?? null, deviceTs: newest.ts, receivedAt: new Date().toISOString(), source: newest.source, deviceId, ownerId });
    positions.set(tenantId, list);
    return true;
  };
  const health = new Map<string, Record<string, unknown>>();
  const syncLogs = new Map<string, Array<Record<string, unknown>>>();
  const seal = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });

  const app = createApp({
    db,
    // No WhatsApp on this computer: rules can be set up, and messages show as not connected.
    notifications: { sender: null, connected: false, emailFrom: null, results: async () => new Map() },
    assistant: { enabled: true },
    enforceMfa: true,
    tracking,
    geo: demoGeoProvider,
    sealKey: seal.publicKey,
    // The simulated provider runs here too (see runSimulated below); real providers are never called from this computer.
    integrationHealth: async (id) => health.get(id) ?? null,
    integrationControl: {
      requestTest: async (id) => void health.set(id, { ...(health.get(id) ?? {}), testRequestedAt: new Date().toISOString() }),
      syncLog: async (id) => [...(syncLogs.get(id) ?? [])].reverse(),
    },
    outbox: { publish: async () => undefined },
    driverPins: { setPin: async (login, pinHash) => void pins.set(login, { pinHash, deviceId: null, failures: 0, lockedUntil: null }) },
    phoneGps: async (t, points) => {
      let stored = 0;
      for (const p of points) {
        const ts = new Date(p.ts).toISOString();
        if (writePoint(t.tenantId, t.vehicleId, t.ownerId, `phone:${t.userId}`, 'PHONE', { ts, lat: p.lat, lng: p.lng, speed: p.speed ?? null, accuracy: p.accuracy ?? null })) stored++;
      }
      return { stored, duplicates: points.length - stored, rejected: 0 };
    },
    evidence: {
      uploadUrl: async (key) => `/evidence/${encodeURIComponent(key)}`,
      downloadUrl: async (key) => `/evidence/${encodeURIComponent(key)}`,
    },
    getClaims: (c) => {
      const h = (c as Context).req.header('authorization') ?? '';
      return decode(h.replace(/^Bearer\s+/i, ''));
    },
  });

  const call = async (method: string, path: string, claims: Claims | null, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { 'content-type': 'application/json', ...(claims ? { authorization: `Bearer ${encode(claims)}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  const asSuperuser = async <T>(fn: () => Promise<T>) => {
    await pg.exec('reset role');
    try {
      return await fn();
    } finally {
      await pg.exec('set role viking_app');
    }
  };
  const sql = <T>(q: string, params?: unknown[]) => asSuperuser(async () => (await pg.query<T>(q, params)).rows);

  const started = Date.now();
  console.log('Loading demo data…');
  const demo = await loadDemoData({ call, sql, writePoint });
  console.log(`Demo data loaded in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  const alerts = await runAlertCheck({ db, tracking });
  console.log('Alert check:', JSON.stringify(alerts));

  // Trucks on the road keep moving; alerts are checked every minute, as in AWS.
  setInterval(() => void simulateTraffic(demo, { sql, writePoint }).catch((e) => console.error('traffic', e)), 20_000);

  // The fetcher's job for simulated connections, done in this process: one made-up position a
  // round for each truck with no real position lately.
  const runSimulated = async () => {
    const connections = await sql<{ id: string; tenant_id: string; status: string }>("select id, tenant_id, status from gps_integration where kind = 'SIMULATED'");
    for (const c of connections) {
      const h = health.get(c.id) ?? {};
      const testing = Boolean(h.testRequestedAt && (!h.testedAt || (h.testedAt as string) < (h.testRequestedAt as string)));
      if (c.status !== 'ACTIVE' && !testing) continue;
      const dryRun = c.status !== 'ACTIVE';
      const now = Date.now();
      const trucks = await sql<{ id: string; registration_no: string; owner_id: string | null }>("select id, registration_no, owner_id from vehicle where tenant_id = $1 and status <> 'INACTIVE'", [c.tenant_id]);
      const current = positions.get(c.tenant_id) ?? [];
      let stored = 0;
      let received = 0;
      for (const t of trucks) {
        const last = current.find((x) => x.vehicleId === t.id);
        if (last && last.source !== 'SIMULATED' && now - Date.parse(last.deviceTs) < SIMULATED_YIELDS_TO_REAL_MINUTES * 60_000) continue;
        const s = simulatedPosition(t.registration_no.replace(/[\s-]/g, '').toUpperCase(), now);
        received++;
        if (dryRun) continue;
        if (writePoint(c.tenant_id, t.id, t.owner_id, 'integration:simulated', 'SIMULATED', { ts: s.time, lat: s.lat, lng: s.lng, speed: s.speedKmph, accuracy: 10, ignition: s.ignition, heading: s.heading, fuelLevelPct: s.fuelLevelPct })) stored++;
      }
      const at = new Date(now).toISOString();
      health.set(c.id, { ...h, lastRunAt: at, lastOk: true, lastError: null, lastStored: stored, lastReceived: received, lastUnmatched: [], state: 'OK', failures: 0, nextAttemptAt: null, lastSuccessAt: at, ...(testing ? { testedAt: at } : {}) });
      syncLogs.set(c.id, [...(syncLogs.get(c.id) ?? []), { at, ok: true, state: 'OK', received, matched: received, stored, duplicates: 0, invalid: 0, unmatched: 0, error: null, test: testing, dryRun }].slice(-50));
    }
  };
  setInterval(() => void runSimulated().catch((e) => console.error('simulated', e)), 20_000);
  setInterval(() => void runAlertCheck({ db, tracking }).then(() => runNotifications(db)).then(() => runRegularBookings(db)).catch((e) => console.error('alerts', e)), 60_000);

  const people: Array<DemoPerson & { token: string }> = demo.people.map((p) => ({ ...p, token: encode(p.claims) }));
  const config = {
    apiUrl: '',
    userPoolId: 'local_dev',
    userPoolClientId: 'local',
    driverClientId: 'local-driver',
    cognitoEndpoint: '/dev/cognito',
    wsUrl: '',
    mapStyleUrl: 'https://tiles.openfreemap.org/styles/liberty',
    devPeople: people.map(({ label, role, token }) => ({ label, role, token })),
    devDrivers: demo.drivers,
  };

  // Stand-in for the two Cognito calls the driver app makes, with the real PIN rules.
  const sessions = new Map<string, string>();
  async function cognito(target: string, body: any) {
    if (target.endsWith('InitiateAuth') && body.AuthFlow === 'REFRESH_TOKEN_AUTH') {
      return { AuthenticationResult: { IdToken: body.AuthParameters.REFRESH_TOKEN, ExpiresIn: 3600 } };
    }
    if (target.endsWith('InitiateAuth')) {
      const login = String(body.AuthParameters?.USERNAME ?? '').toLowerCase();
      const session = crypto.randomUUID();
      sessions.set(session, login);
      return { ChallengeName: 'CUSTOM_CHALLENGE', Session: session, ChallengeParameters: {} };
    }
    if (target.endsWith('RespondToAuthChallenge')) {
      const login = sessions.get(body.Session);
      sessions.delete(body.Session);
      const record = login ? pins.get(login) : undefined;
      if (!login || !record) return { error: 'NotAuthorizedException' };
      const pinMatches = await verifyPin(String(body.ChallengeResponses?.ANSWER ?? ''), record.pinHash);
      const { outcome, next } = decidePinAttempt({ record, pinMatches, deviceId: body.ClientMetadata?.deviceId ?? null, now: new Date() });
      pins.set(login, next);
      console.log(`driver sign-in ${login}: ${outcome}`);
      if (outcome !== 'OK') return { ChallengeName: 'CUSTOM_CHALLENGE', Session: crypto.randomUUID() };
      const [u] = await sql<{ id: string; tenant_id: string }>('select id, tenant_id from app_user where lower(email) = $1', [login]);
      const token = encode({ sub: `driver-${u!.id}`, email: login, tenantId: u!.tenant_id, groups: [] });
      return { AuthenticationResult: { IdToken: token, RefreshToken: token, ExpiresIn: 3600 } };
    }
    return { error: 'UnknownOperationException' };
  }

  const readBody = (req: IncomingMessage) =>
    new Promise<Buffer>((ok, fail) => {
      const parts: Buffer[] = [];
      req.on('data', (d: Buffer) => parts.push(d));
      req.on('end', () => ok(Buffer.concat(parts)));
      req.on('error', fail);
    });

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
      if (url.pathname === '/dev/config.json') {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(config));
        return;
      }
      if (url.pathname === '/dev/cognito') {
        const out = await cognito(String(req.headers['x-amz-target'] ?? ''), JSON.parse((await readBody(req)).toString() || '{}'));
        if ('error' in out) res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ __type: out.error }));
        else res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
        return;
      }
      if (url.pathname.startsWith('/evidence/')) {
        const file = join(evidenceDir, Buffer.from(decodeURIComponent(url.pathname.slice(10))).toString('base64url'));
        if (req.method === 'PUT') {
          writeFileSync(file, await readBody(req));
          res.writeHead(200).end();
        } else if (existsSync(file)) {
          res.writeHead(200, { 'content-type': 'image/jpeg' }).end(readFileSync(file));
        } else {
          res.writeHead(404).end();
        }
        return;
      }
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      // The assistant, without any AI model: the local demo never talks to AWS. The real rules
      // run (limits, topic search, sources); the answer is the first matching Help topic's opening.
      if (url.pathname === '/v1/assistant/ask' && req.method === 'POST') {
        const parsed = assistantAskSchema.safeParse(JSON.parse(body?.toString() || 'null'));
        if (!parsed.success) {
          res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'VALIDATION', message: parsed.error.issues[0]?.message ?? 'Type a question' }));
          return;
        }
        let left: number | null = null;
        let refused: { status: number; body: string } | null = null;
        const out = await answerQuestion(
          {
            quota: async () => {
              const q = await app.fetch(new Request(new URL('/v1/assistant/quota', url), { method: 'POST', headers, body: '{}' }));
              const text = await q.text();
              if (!q.ok) {
                refused = { status: q.status, body: text };
                throw new Error('refused');
              }
              const j = JSON.parse(text) as { reader: 'company' | 'vendor' | 'platform'; roles: string[]; questionsLeftToday: number };
              left = j.questionsLeftToday;
              return j;
            },
            model: {
              ask: async ({ messages }) => {
                const last = messages.at(-1)!.content;
                const first = last.match(/## (.+)\n(?:Where: (.+)\n)?/);
                const text = first
                  ? `This is the local demo, so no AI model is asked. On the live site you would get a written answer here. The closest Help page is "${first[1]}"${first[2] ? ` (${first[2]})` : ''}; it is linked below.`
                  : 'This is the local demo, so no AI model is asked. Nothing in the Help guide matched that question.';
                return { text, stop: 'end_turn', inputTokens: Math.round(last.length / 4), outputTokens: Math.round(text.length / 4) };
              },
            },
          },
          parsed.data,
        ).catch((e) => {
          if (refused) return null;
          throw e;
        });
        if (!out) {
          const r = refused as unknown as { status: number; body: string };
          res.writeHead(r.status, { 'content-type': 'application/json' }).end(r.body);
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ answer: out.answer, sources: out.sources, declined: out.declined, questionsLeftToday: left }));
        return;
      }
      const r = await app.fetch(new Request(url, { method: req.method, headers, body }));
      const out: Record<string, string> = {};
      r.headers.forEach((v, k) => (out[k] = v));
      res.writeHead(r.status, out).end(Buffer.from(await r.arrayBuffer()));
    } catch (e) {
      console.error(e);
      res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'INTERNAL', message: String(e) }));
    }
  });
  server.listen(PORT, () => console.log(`Viking local API on http://localhost:${PORT} — open http://localhost:5173 (npm run dev:local -w @viking/web)`));
}

void main();
