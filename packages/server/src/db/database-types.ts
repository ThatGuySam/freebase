import type { Kysely, Transaction } from 'kysely';
import type pg from 'pg';

export type DynamicDatabase = Record<string, Record<string, unknown>>;

export type KyselyExecutor = Kysely<DynamicDatabase> | Transaction<DynamicDatabase>;

export interface DatabaseClient {
  pool: pg.Pool;
  db: Kysely<DynamicDatabase>;
  queryTimeoutMs: number;
  ping: () => Promise<boolean>;
  withTimeout: <T>(fn: (trx: Transaction<DynamicDatabase>) => Promise<T>) => Promise<T>;
  ensureSystemTableCreateRights: (schemaName: string) => Promise<void>;
  close: () => Promise<void>;
}
