import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Minimal executor so the same runner works with postgres.js (RDS) and PGlite (tests). */
export interface SqlExecutor {
  /** Runs one or more statements with no parameters. */
  exec(sql: string): Promise<void>;
  /** Runs a single parameterised query and returns its rows. */
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Migration {
  name: string;
  sql: string;
  /** SHA-256 of the file with line endings normalised to \n, so a Windows checkout and a Linux checkout agree. */
  checksum: string;
  /** Checksum of the same text with \r\n line endings, as recorded by older runners on Windows. */
  legacyChecksum: string;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function defaultMigrationsDir(): string {
  return process.env.MIGRATIONS_DIR ?? fileURLToPath(new URL('../migrations', import.meta.url));
}

export async function loadMigrations(dir = defaultMigrationsDir()): Promise<Migration[]> {
  const files = (await readdir(dir)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
  return Promise.all(
    files.map(async (name) => {
      const sql = (await readFile(join(dir, name), 'utf8')).replace(/\r\n/g, '\n');
      return { name, sql, checksum: sha256(sql), legacyChecksum: sha256(sql.replace(/\n/g, '\r\n')) };
    }),
  );
}

/**
 * Applies pending migrations in order, each in its own transaction, recording a checksum.
 * Refuses to continue if an already-applied file was edited afterwards.
 */
export async function migrate(db: SqlExecutor, migrations: Migration[]): Promise<string[]> {
  await db.exec(`create table if not exists schema_migration (
    name text primary key,
    checksum text not null,
    applied_at timestamptz not null default now()
  )`);
  // Serialise concurrent runners (two deployments at once) on a fixed advisory lock.
  await db.exec('select pg_advisory_lock(735918241)');
  try {
    const applied = new Map(
      (await db.query<{ name: string; checksum: string }>('select name, checksum from schema_migration')).map(
        (r) => [r.name, r.checksum],
      ),
    );
    const ran: string[] = [];
    for (const m of migrations) {
      const previous = applied.get(m.name);
      if (previous !== undefined) {
        if (previous === m.legacyChecksum) {
          // Same content, recorded with Windows line endings: re-stamp with the normalised checksum.
          await db.query('update schema_migration set checksum = $1 where name = $2', [m.checksum, m.name]);
          continue;
        }
        if (previous !== m.checksum) {
          throw new Error(`Migration ${m.name} was modified after it was applied; add a new migration instead.`);
        }
        continue;
      }
      await db.exec('begin');
      try {
        await db.exec(m.sql);
        await db.query('insert into schema_migration (name, checksum) values ($1, $2)', [m.name, m.checksum]);
        await db.exec('commit');
      } catch (err) {
        await db.exec('rollback');
        throw new Error(`Migration ${m.name} failed: ${(err as Error).message}`, { cause: err });
      }
      ran.push(m.name);
    }
    return ran;
  } finally {
    await db.exec('select pg_advisory_unlock(735918241)');
  }
}
