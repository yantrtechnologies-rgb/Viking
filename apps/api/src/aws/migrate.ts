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
  /** Restore drill: count rows per company instead of migrating. Changes nothing. */
  verify?: boolean;
}

/** Tables the restore drill compares between the live database and a restored copy. */
const DRILL_TABLES = ['vehicle', 'trip', 'fuel_entry', 'expense', 'invoice', 'payment', 'settlement', 'audit_log'];

export interface DrillCounts {
  tenants: number;
  rows: Record<string, number>;
  latestAudit: string | null;
}

async function countRows(sql: postgres.Sql): Promise<DrillCounts> {
  const tenants = await sql<{ id: string }[]>`select id from tenant`;
  const rows: Record<string, number> = Object.fromEntries(DRILL_TABLES.map((t) => [t, 0]));
  let latestAudit: string | null = null;
  // Row-level security is forced even for the owner, so count company by company.
  for (const { id } of tenants) {
    await sql.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${id}, true)`;
      for (const t of DRILL_TABLES) {
        const [r] = await tx.unsafe<{ n: string }[]>(`select count(*)::text as n from ${t}`);
        rows[t] = (rows[t] ?? 0) + Number(r?.n ?? 0);
      }
      const [a] = await tx<{ at: Date | null }[]>`select max(created_at) as at from audit_log`;
      const at = a?.at ? new Date(a.at).toISOString() : null;
      if (at && (!latestAudit || at > latestAudit)) latestAudit = at;
    });
  }
  return { tenants: tenants.length, rows, latestAudit };
}

export async function handler(event: MigrateEvent): Promise<{ applied: string[] } | DrillCounts> {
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
    if (event.verify) {
      const counts = await countRows(sql);
      console.log(JSON.stringify({ level: 'info', msg: 'restore drill counts', host: event.host, ...counts }));
      return counts;
    }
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
