import { Signer } from '@aws-sdk/rds-signer';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { schema, type Database } from '@viking/db';

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

let cached: Database | undefined;

/**
 * One connection per Lambda container, authenticated with a short-lived IAM token
 * (signed locally, no network call), so no password exists anywhere and no NAT or
 * Secrets Manager endpoint is needed. TLS is verified against the RDS CA bundle that
 * the Lambda Node.js runtime ships (NODE_EXTRA_CA_CERTS=/var/runtime/ca-cert.pem).
 */
export function appDatabase(): Database {
  if (cached) return cached;
  const host = env('DB_HOST');
  const port = Number(process.env.DB_PORT ?? 5432);
  const username = env('DB_USER');
  const signer = new Signer({ hostname: host, port, username, region: env('AWS_REGION') });
  const client = postgres({
    host,
    port,
    database: env('DB_NAME'),
    username,
    password: () => signer.getAuthToken(),
    ssl: { rejectUnauthorized: true },
    max: 1,
    idle_timeout: 60,
    max_lifetime: 60 * 10, // IAM tokens last 15 minutes; reconnect well before that
    connect_timeout: 10,
  });
  cached = drizzle(client, { schema }) as unknown as Database;
  return cached;
}
