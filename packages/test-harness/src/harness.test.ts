import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestPostgres, type TestPostgresInstance } from './index.js';

describe('startTestPostgres', () => {
  let pgInstance: TestPostgresInstance;

  beforeAll(async () => {
    pgInstance = await startTestPostgres();
  });

  afterAll(async () => {
    await (pgInstance as TestPostgresInstance | undefined)?.stop();
  });

  it('connects to a real Postgres 14+ server and resets public schema cleanly', async () => {
    const versionRes = await pgInstance.pool.query<{ version_num: string }>(
      "SELECT current_setting('server_version_num') AS version_num",
    );
    const versionNum = Number(versionRes.rows[0]?.version_num ?? '0');
    expect(versionNum).toBeGreaterThanOrEqual(140000);

    await pgInstance.pool.query(
      'CREATE TABLE smoke_items (id bigserial PRIMARY KEY, name text)',
    );
    await pgInstance.pool.query("INSERT INTO smoke_items (name) VALUES ('hello')");
    const rows = await pgInstance.pool.query<{ name: string }>(
      'SELECT name FROM smoke_items',
    );
    expect(rows.rows).toEqual([{ name: 'hello' }]);

    await pgInstance.resetSchema();
    const afterReset = await pgInstance.pool.query<{ reg: string | null }>(
      "SELECT to_regclass('public.smoke_items') AS reg",
    );
    expect(afterReset.rows[0]?.reg).toBeNull();
  });
});
