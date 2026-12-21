import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { migrate, type Migration, type SqlExecutor } from '../src/migrate.js';
import { createHash } from 'node:crypto';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const make = (name: string, sql: string): Migration => ({ name, sql, checksum: sha(sql), legacyChecksum: sha(sql.replace(/\n/g, '\r\n')) });

async function db(): Promise<{ exec: SqlExecutor; pg: PGlite }> {
  const pg = new PGlite();
  return { pg, exec: { exec: async (s) => { await pg.exec(s); }, query: async (s, p) => (await pg.query(s, p)).rows as never } };
}

describe('migration runner', () => {
  it('applies each migration once', async () => {
    const { exec, pg } = await db();
    const m = [make('0001_a.sql', 'create table a (id int);\n'), make('0002_b.sql', 'create table b (id int);\n')];
    expect(await migrate(exec, m)).toEqual(['0001_a.sql', '0002_b.sql']);
    expect(await migrate(exec, m)).toEqual([]);
    expect((await pg.query('select count(*)::int as n from schema_migration')).rows[0]).toEqual({ n: 2 });
  });

  it('refuses a migration edited after it was applied', async () => {
    const { exec } = await db();
    await migrate(exec, [make('0001_a.sql', 'create table a (id int);\n')]);
    await expect(migrate(exec, [make('0001_a.sql', 'create table a (id bigint);\n')])).rejects.toThrow(/modified after it was applied/);
  });

  it('accepts and re-stamps a checksum recorded from a Windows checkout (CRLF)', async () => {
    const { exec, pg } = await db();
    const m = make('0001_a.sql', 'create table a (id int);\nselect 1;\n');
    await migrate(exec, [m]);
    await pg.query('update schema_migration set checksum = $1', [m.legacyChecksum]);
    expect(await migrate(exec, [m])).toEqual([]);
    expect((await pg.query('select checksum from schema_migration')).rows[0]).toEqual({ checksum: m.checksum });
  });

  it('rolls back a failing migration completely', async () => {
    const { exec, pg } = await db();
    await expect(migrate(exec, [make('0001_bad.sql', 'create table c (id int);\nselect * from missing_table;\n')])).rejects.toThrow(/0001_bad.sql failed/);
    expect((await pg.query(`select to_regclass('c') as t`)).rows[0]).toEqual({ t: null });
  });
});
