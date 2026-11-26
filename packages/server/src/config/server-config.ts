const MIN_PRODUCTION_SECRET_LENGTH = 32;

const DISALLOWED_PRODUCTION_SECRETS = new Set([
  'dev-cursor-secret-change-in-production',
  'dev-jwt-secret-change-in-production',
  'change-me-in-production-cursor-secret-32-chars',
  'change-me-in-production-jwt-secret-32-chars',
]);

const DISALLOWED_PRODUCTION_ADMIN_PASSWORDS = new Set(['change-me-admin-password']);

export function loadServerConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: Partial<ServerConfig> = {},
): ServerConfig {
  const databaseUrl = overrides.databaseUrl ?? env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  const enableSystemTables =
    overrides.enableSystemTables ?? parseBoolean(env.ENABLE_SYSTEM_TABLES, true);
  const rawCursorSecret = overrides.cursorSecret ?? env.CURSOR_SECRET;
  const rawJwtSecret = overrides.jwtSecret ?? env.JWT_SECRET;
  const rawAdminPassword = overrides.adminPassword ?? env.ADMIN_PASSWORD;

  if (env.NODE_ENV === 'production') {
    if (
      !rawCursorSecret ||
      rawCursorSecret.trim().length < MIN_PRODUCTION_SECRET_LENGTH ||
      DISALLOWED_PRODUCTION_SECRETS.has(rawCursorSecret.trim())
    ) {
      throw new Error(
        `CURSOR_SECRET must be set to a strong secret (at least ${MIN_PRODUCTION_SECRET_LENGTH} characters) in production`,
      );
    }

    if (
      (enableSystemTables || rawJwtSecret !== undefined) &&
      (!rawJwtSecret ||
        rawJwtSecret.trim().length < MIN_PRODUCTION_SECRET_LENGTH ||
        DISALLOWED_PRODUCTION_SECRETS.has(rawJwtSecret.trim()))
    ) {
      throw new Error(
        `JWT_SECRET must be set to a strong secret (at least ${MIN_PRODUCTION_SECRET_LENGTH} characters) in production`,
      );
    }

    if (
      rawAdminPassword !== undefined &&
      DISALLOWED_PRODUCTION_ADMIN_PASSWORDS.has(rawAdminPassword.trim())
    ) {
      throw new Error(
        'ADMIN_PASSWORD must not use the default placeholder password in production',
      );
    }
  }

  return {
    port: overrides.port ?? parsePositiveInt(env.PORT, 3000),
    databaseUrl,
    databaseSsl: overrides.databaseSsl ?? parseBoolean(env.DATABASE_SSL, false),
    databaseSslCa: overrides.databaseSslCa ?? env.DATABASE_SSL_CA ?? undefined,
    databasePoolMax:
      overrides.databasePoolMax ?? parsePositiveInt(env.DATABASE_POOL_MAX, 20),
    databaseIdleTimeoutMs:
      overrides.databaseIdleTimeoutMs ??
      parsePositiveInt(env.DATABASE_IDLE_TIMEOUT_MS, 30000),
    databaseSchema: overrides.databaseSchema ?? env.DATABASE_SCHEMA ?? 'public',
    queryTimeoutMs:
      overrides.queryTimeoutMs ?? parsePositiveInt(env.QUERY_TIMEOUT_MS, 10000),
    startupMaxRetries:
      overrides.startupMaxRetries ?? parseNonNegativeInt(env.STARTUP_MAX_RETRIES, 5),
    startupRetryDelayMs:
      overrides.startupRetryDelayMs ?? parsePositiveInt(env.STARTUP_RETRY_DELAY_MS, 500),
    cursorSecret: rawCursorSecret ?? 'dev-cursor-secret-change-in-production',
    jwtSecret: rawJwtSecret ?? 'dev-jwt-secret-change-in-production',
    accessTokenTtlSeconds:
      overrides.accessTokenTtlSeconds ??
      parsePositiveInt(env.ACCESS_TOKEN_TTL_SECONDS, 900),
    refreshTokenTtlSeconds:
      overrides.refreshTokenTtlSeconds ??
      parsePositiveInt(env.REFRESH_TOKEN_TTL_SECONDS, 2_592_000),
    passwordResetTtlSeconds:
      overrides.passwordResetTtlSeconds ??
      parsePositiveInt(env.PASSWORD_RESET_TTL_SECONDS, 3600),
    adminEmail: overrides.adminEmail ?? env.ADMIN_EMAIL ?? undefined,
    adminPassword: overrides.adminPassword ?? env.ADMIN_PASSWORD ?? undefined,
    enableSystemTables,
    emailTransport: overrides.emailTransport ?? parseEmailTransport(env.EMAIL_TRANSPORT),
    emailFrom: overrides.emailFrom ?? env.EMAIL_FROM ?? 'noreply@localhost',
    smtpHost: overrides.smtpHost ?? env.SMTP_HOST ?? undefined,
    smtpPort: overrides.smtpPort ?? parsePositiveInt(env.SMTP_PORT, 587),
    smtpSecure: overrides.smtpSecure ?? parseBoolean(env.SMTP_SECURE, false),
    smtpUser: overrides.smtpUser ?? env.SMTP_USER ?? undefined,
    smtpPass: overrides.smtpPass ?? env.SMTP_PASS ?? undefined,
    emailWebhookUrl: overrides.emailWebhookUrl ?? env.EMAIL_WEBHOOK_URL ?? undefined,
    passwordResetUrlBase:
      overrides.passwordResetUrlBase ??
      env.PASSWORD_RESET_URL_BASE ??
      'http://localhost:3000/reset-password',
    defaultPageLimit:
      overrides.defaultPageLimit ?? parsePositiveInt(env.DEFAULT_PAGE_LIMIT, 100),
    maxPageLimit: overrides.maxPageLimit ?? parsePositiveInt(env.MAX_PAGE_LIMIT, 1000),
    maxNestingDepth:
      overrides.maxNestingDepth ?? parsePositiveInt(env.MAX_NESTING_DEPTH, 5),
    maxFieldsPerRequest:
      overrides.maxFieldsPerRequest ?? parsePositiveInt(env.MAX_FIELDS_PER_REQUEST, 100),
    corsOrigins: overrides.corsOrigins ?? parseCorsOrigins(env.CORS_ORIGINS),
    bootstrapOpenAccess:
      overrides.bootstrapOpenAccess ?? parseBoolean(env.BOOTSTRAP_OPEN_ACCESS, false),
    logRequests: overrides.logRequests ?? parseBoolean(env.LOG_REQUESTS, true),
  };
}

function parseEmailTransport(raw: string | undefined): 'smtp' | 'webhook' | 'log' {
  if (raw === 'smtp' || raw === 'webhook' || raw === 'log') {
    return raw;
  }
  return 'log';
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

function parseNonNegativeInt(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  return parsed;
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no') {
    return false;
  }
  return fallback;
}

function parseCorsOrigins(raw: string | undefined): string[] | '*' {
  if (!raw || raw.trim() === '' || raw.trim() === '*') {
    return '*';
  }
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

export interface ServerConfig {
  port: number;
  databaseUrl: string;
  databaseSsl: boolean;
  databaseSslCa?: string;
  databasePoolMax: number;
  databaseIdleTimeoutMs: number;
  databaseSchema: string;
  queryTimeoutMs: number;
  startupMaxRetries: number;
  startupRetryDelayMs: number;
  cursorSecret: string;
  jwtSecret: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  passwordResetTtlSeconds: number;
  adminEmail?: string;
  adminPassword?: string;
  enableSystemTables: boolean;
  emailTransport: 'smtp' | 'webhook' | 'log';
  emailFrom: string;
  smtpHost?: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser?: string;
  smtpPass?: string;
  emailWebhookUrl?: string;
  passwordResetUrlBase: string;
  defaultPageLimit: number;
  maxPageLimit: number;
  maxNestingDepth: number;
  maxFieldsPerRequest: number;
  corsOrigins: string[] | '*';
  bootstrapOpenAccess: boolean;
  logRequests: boolean;
}
