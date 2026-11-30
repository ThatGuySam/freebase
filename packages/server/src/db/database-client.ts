import fs from 'node:fs';
import { Kysely, PostgresDialect, sql, type Transaction } from 'kysely';
import pg from 'pg';
import type { ServerConfig } from '../config/server-config.js';
import { AppError, mapDatabaseError } from '../errors/app-error.js';
import type { DatabaseClient, DynamicDatabase } from './database-types.js';

const MIN_POSTGRES_VERSION_NUM = 140_000;

const CONNECTION_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EHOSTUNREACH',
]);

let pgTypeParsersConfigured = false;

export function configurePgTypeParsers(): void {
  if (pgTypeParsersConfigured) {
    return;
  }

  // Keep 64-bit integers as exact strings so JS numbers never lose precision
  pg.types.setTypeParser(pg.types.builtins.INT8, (val: string) => val);

  // Keep calendar dates as YYYY-MM-DD strings
  pg.types.setTypeParser(pg.types.builtins.DATE, (val: string) => val);

  // Normalize timestamp without time zone to ISO 8601 UTC string
  pg.types.setTypeParser(pg.types.builtins.TIMESTAMP, parseTimestampWithoutTz);

  // Normalize timestamp with time zone to ISO 8601 UTC string
  pg.types.setTypeParser(pg.types.builtins.TIMESTAMPTZ, parseTimestampWithTz);

  pgTypeParsersConfigured = true;
}

export async function createDatabaseClient(
  config: ServerConfig,
): Promise<DatabaseClient> {
  configurePgTypeParsers();

  const ssl = resolveSslConfig(config);
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: config.databasePoolMax,
    idleTimeoutMillis: config.databaseIdleTimeoutMs,
    connectionTimeoutMillis: Math.min(config.queryTimeoutMs, 10_000),
    ssl,
  });

  pool.on('error', () => {
    // Prevent unexpected disconnects on idle pool clients from crashing the process
  });

  await verifyConnectionAndVersion(
    pool,
    config.startupMaxRetries,
    config.startupRetryDelayMs,
  );

  const db = new Kysely<DynamicDatabase>({
    dialect: new PostgresDialect({ pool }),
  });

  const queryTimeoutMs = config.queryTimeoutMs;

  async function withTimeout<T>(
    fn: (trx: Transaction<DynamicDatabase>) => Promise<T>,
  ): Promise<T> {
    try {
      return await db.transaction().execute(async (trx) => {
        await sql`SELECT set_config('statement_timeout', ${String(queryTimeoutMs)}, true)`.execute(
          trx,
        );
        return await fn(trx);
      });
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      if (isNodeConnectionError(err)) {
        throw new AppError('DATABASE_UNAVAILABLE', 'Database connection failed');
      }
      if (isPostgresSqlStateError(err)) {
        throw mapDatabaseError(err);
      }
      throw err;
    }
  }

  return {
    pool,
    db,
    queryTimeoutMs,

    async ping(): Promise<boolean> {
      const pingTimeoutMs = Math.min(queryTimeoutMs, 5000);
      try {
        await db.transaction().execute(async (trx) => {
          await sql`SELECT set_config('statement_timeout', ${String(pingTimeoutMs)}, true)`.execute(
            trx,
          );
          await sql`SELECT 1`.execute(trx);
        });
        return true;
      } catch {
        throw new AppError('DATABASE_UNAVAILABLE', 'Database health check failed');
      }
    },

    withTimeout,

    async ensureSystemTableCreateRights(schemaName: string): Promise<void> {
      let canCreate = false;
      try {
        const result = await withTimeout(async (trx) => {
          return sql<{ can_create: boolean }>`
            SELECT has_schema_privilege(current_user, ${schemaName}, 'CREATE') AS can_create
          `.execute(trx);
        });
        canCreate = Boolean(result.rows[0]?.can_create);
      } catch (err) {
        if (err instanceof AppError && err.code === 'QUERY_TIMEOUT') {
          throw err;
        }
        throw new AppError(
          'DATABASE_UNAVAILABLE',
          `Database user lacks CREATE privilege in schema "${schemaName}" required for system_ tables`,
          { schema: schemaName },
        );
      }

      if (!canCreate) {
        throw new AppError(
          'DATABASE_UNAVAILABLE',
          `Database user lacks CREATE privilege in schema "${schemaName}" required for system_ tables`,
          { schema: schemaName },
        );
      }
    },

    async close(): Promise<void> {
      await db.destroy();
    },
  };
}

function parseTimestampWithoutTz(val: string): string {
  if (val === 'infinity' || val === '-infinity') {
    return val;
  }
  const normalized = val.includes('T') ? val : val.replace(' ', 'T');
  const hasOffset = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(normalized);
  const parsed = new Date(hasOffset ? normalized : `${normalized}Z`);
  return Number.isNaN(parsed.getTime()) ? val : parsed.toISOString();
}

function parseTimestampWithTz(val: string): string {
  if (val === 'infinity' || val === '-infinity') {
    return val;
  }
  const parsed = new Date(val);
  return Number.isNaN(parsed.getTime()) ? val : parsed.toISOString();
}

function resolveSslConfig(config: ServerConfig): pg.PoolConfig['ssl'] {
  if (!config.databaseSsl) {
    if (hasSslModeRequire(config.databaseUrl)) {
      if (config.databaseSslCa) {
        return {
          rejectUnauthorized: true,
          ca: loadCaCertificate(config.databaseSslCa),
        };
      }
      return { rejectUnauthorized: false };
    }
    return undefined;
  }

  if (config.databaseSslCa) {
    return {
      rejectUnauthorized: true,
      ca: loadCaCertificate(config.databaseSslCa),
    };
  }

  return { rejectUnauthorized: false };
}

function hasSslModeRequire(databaseUrl: string): boolean {
  try {
    const parsed = new URL(databaseUrl);
    return parsed.searchParams.get('sslmode')?.toLowerCase() === 'require';
  } catch {
    return /[?&]sslmode=require(?:&|$)/i.test(databaseUrl);
  }
}

function loadCaCertificate(caInput: string): string {
  const trimmed = caInput.trim();
  if (trimmed.startsWith('-----BEGIN')) {
    return trimmed;
  }
  return fs.readFileSync(trimmed, 'utf8');
}

class UnsupportedPostgresVersionError extends Error {
  constructor(versionNumRaw: string) {
    super(
      `Unsupported Postgres version (${versionNumRaw}). Postgres 14 or newer (server_version_num >= ${MIN_POSTGRES_VERSION_NUM}) is required.`,
    );
    this.name = 'UnsupportedPostgresVersionError';
  }
}

async function verifyConnectionAndVersion(
  pool: pg.Pool,
  maxRetries: number,
  initialDelayMs: number,
): Promise<void> {
  const totalAttempts = Math.max(1, maxRetries + 1);
  let lastError: unknown;

  for (let attempt = 0; attempt < totalAttempts; attempt += 1) {
    try {
      const result = await pool.query<{ server_version_num: string }>(
        "SELECT current_setting('server_version_num') AS server_version_num",
      );
      const versionStr = result.rows[0]?.server_version_num ?? '0';
      const versionNum = Number.parseInt(versionStr, 10);
      if (!Number.isFinite(versionNum) || versionNum < MIN_POSTGRES_VERSION_NUM) {
        throw new UnsupportedPostgresVersionError(versionStr);
      }
      return;
    } catch (err) {
      if (err instanceof UnsupportedPostgresVersionError) {
        await pool.end().catch(() => undefined);
        throw err;
      }

      lastError = err;
      if (attempt < totalAttempts - 1) {
        const delayMs = initialDelayMs * 2 ** attempt;
        await sleep(delayMs);
      }
    }
  }

  await pool.end().catch(() => undefined);
  throw new AppError(
    'DATABASE_UNAVAILABLE',
    `Failed to connect to Postgres database after ${totalAttempts} attempt(s)`,
    lastError instanceof Error
      ? { cause: redactConnectionCredentials(lastError.message) }
      : undefined,
  );
}

export function redactConnectionCredentials(message: string): string {
  return message.replace(
    /((?:postgres|postgresql):\/\/[^:/@\s]+:)[^@\s]+(@)/gi,
    '$1[REDACTED]$2',
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPostgresSqlStateError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null || !('code' in err)) {
    return false;
  }
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code);
}

function isNodeConnectionError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null || !('code' in err)) {
    return false;
  }
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' && CONNECTION_ERROR_CODES.has(code);
}
