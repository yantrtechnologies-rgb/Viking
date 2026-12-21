/**
 * Runs inside the VPC. Receives the master credentials in the invocation payload from
 * the non-VPC orchestrator (which can reach Secrets Manager), so this function needs no
 * NAT, no endpoint and no stored secret. The payload is never logged.
 */
import postgres from 'postgres';
import { loadMigrations, migrate, type SqlExecutor } from '@viking/db';

interface MigrateEvent {
  host: string;
  port: number;
  dbname: string;
  username: string;
  password: string;
}

export async function handler(event: MigrateEvent): Promise<{ applied: string[] }> {
  const sql = postgres({
    host: event.host,
    port: event.port,
    database: event.dbname,
    username: event.username,
    password: event.password,
    ssl: { rejectUnauthorized: true },
    max: 1, // migrations use explicit begin/commit on a single connection
    connect_timeout: 10,
    onnotice: () => undefined,
  });
  try {
    const exec: SqlExecutor = {
      exec: async (text) => {
        await sql.unsafe(text);
      },
      query: async <T>(text: string, params: unknown[] = []) =>
        (await sql.unsafe(text, params as postgres.ParameterOrJSON<never>[])) as unknown as T[],
    };
    const applied = await migrate(exec, await loadMigrations());
    console.log(JSON.stringify({ level: 'info', msg: 'migrations applied', applied }));
    return { applied };
  } finally {
    await sql.end({ timeout: 5 });
  }
}
