const MIN_PRODUCTION_SECRET_LENGTH = 32;

const DISALLOWED_PRODUCTION_SECRETS = new Set([
  'dev-cursor-secret-change-in-production',
  'dev-jwt-secret-change-in-production',
  'change-me-in-production-cursor-secret-32-chars',
  'change-me-in-production-jwt-secret-32-chars',
]);

const DISALLOWED_PRODUCTION_ADMIN_PASSWORDS = new Set(['change-me-admin-password']);
const DEFAULT_STORAGE_MAX_FILE_BYTES = 52_428_800;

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

  const emailTransport =
    overrides.emailTransport ?? parseEmailTransport(env.EMAIL_TRANSPORT);
  const rawEmailApiKey = overrides.emailApiKey ?? nonEmptyString(env.EMAIL_API_KEY);
  const emailApiKey =
    rawEmailApiKey !== undefined ? nonEmptyString(rawEmailApiKey) : undefined;

  if (emailTransport === 'resend') {
    if (!emailApiKey || emailApiKey.trim().length === 0) {
      throw new Error('EMAIL_API_KEY is required when EMAIL_TRANSPORT is "resend"');
    }
  }

  const storageDriver = overrides.storageDriver ?? parseStorageDriver(env.STORAGE_DRIVER);
  const storageLocalDir =
    overrides.storageLocalDir ?? nonEmptyString(env.STORAGE_LOCAL_DIR) ?? './storage';
  const storageMaxFileBytes = parseStorageMaxFileBytes(
    overrides.storageMaxFileBytes,
    env.STORAGE_MAX_FILE_BYTES,
    DEFAULT_STORAGE_MAX_FILE_BYTES,
  );
  const s3Bucket = overrides.s3Bucket ?? nonEmptyString(env.S3_BUCKET);
  const s3Region = overrides.s3Region ?? nonEmptyString(env.S3_REGION) ?? 'us-east-1';
  const s3Endpoint = overrides.s3Endpoint ?? nonEmptyString(env.S3_ENDPOINT);
  const s3AccessKeyId = overrides.s3AccessKeyId ?? nonEmptyString(env.S3_ACCESS_KEY_ID);
  const s3SecretAccessKey =
    overrides.s3SecretAccessKey ?? nonEmptyRawString(env.S3_SECRET_ACCESS_KEY);
  const s3ForcePathStyle =
    overrides.s3ForcePathStyle ?? parseBoolean(env.S3_FORCE_PATH_STYLE, false);

  const rawBaasPublicUrl =
    overrides.baasPublicUrl !== undefined
      ? nonEmptyString(overrides.baasPublicUrl)
      : nonEmptyString(env.BAAS_PUBLIC_URL);
  let baasPublicUrl: string | undefined;
  if (rawBaasPublicUrl !== undefined) {
    let parsedPublicUrl: URL;
    try {
      parsedPublicUrl = new URL(rawBaasPublicUrl);
    } catch {
      throw new Error('BAAS_PUBLIC_URL must be a valid http:// or https:// URL');
    }
    if (parsedPublicUrl.protocol !== 'http:' && parsedPublicUrl.protocol !== 'https:') {
      throw new Error('BAAS_PUBLIC_URL must use http:// or https:// protocol');
    }
    if (parsedPublicUrl.username.length > 0 || parsedPublicUrl.password.length > 0) {
      throw new Error('BAAS_PUBLIC_URL must not embed credentials');
    }
    baasPublicUrl = rawBaasPublicUrl.replace(/\/+$/, '');
  }

  if (s3Endpoint !== undefined) {
    let parsedEndpoint: URL;
    try {
      parsedEndpoint = new URL(s3Endpoint);
    } catch {
      throw new Error('S3_ENDPOINT must be a valid http:// or https:// URL');
    }
    if (parsedEndpoint.protocol !== 'http:' && parsedEndpoint.protocol !== 'https:') {
      throw new Error('S3_ENDPOINT must use http:// or https:// protocol');
    }
    if (parsedEndpoint.username.length > 0 || parsedEndpoint.password.length > 0) {
      throw new Error(
        'S3_ENDPOINT must not embed credentials; set S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY instead',
      );
    }
  }

  if (storageDriver === 's3') {
    if (!s3Bucket || s3Bucket.trim().length === 0) {
      throw new Error('S3_BUCKET is required when STORAGE_DRIVER is "s3"');
    }
    if (!s3AccessKeyId || s3AccessKeyId.trim().length === 0) {
      throw new Error('S3_ACCESS_KEY_ID is required when STORAGE_DRIVER is "s3"');
    }
    if (!s3SecretAccessKey || s3SecretAccessKey.length === 0) {
      throw new Error('S3_SECRET_ACCESS_KEY is required when STORAGE_DRIVER is "s3"');
    }
  }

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
    emailTransport,
    emailFrom: overrides.emailFrom ?? env.EMAIL_FROM ?? 'noreply@localhost',
    emailApiKey,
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
    storageDriver,
    storageLocalDir,
    storageMaxFileBytes,
    s3Bucket,
    s3Region,
    s3Endpoint,
    s3AccessKeyId,
    s3SecretAccessKey,
    s3ForcePathStyle,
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
    websocketsMaxConnections:
      overrides.websocketsMaxConnections ??
      parsePositiveInt(env.WEBSOCKETS_MAX_CONNECTIONS, 1000),
    websocketsMaxSubscriptionsPerConnection:
      overrides.websocketsMaxSubscriptionsPerConnection ??
      parsePositiveInt(env.WEBSOCKETS_MAX_SUBSCRIPTIONS_PER_CONNECTION, 50),
    websocketsHeartbeatMs:
      overrides.websocketsHeartbeatMs ??
      parsePositiveInt(env.WEBSOCKETS_HEARTBEAT_MS, 30000),
    baasPublicUrl,
    triggersWorkerEnabled:
      overrides.triggersWorkerEnabled ?? parseBoolean(env.TRIGGERS_WORKER_ENABLED, true),
    triggersPollIntervalMs:
      overrides.triggersPollIntervalMs ??
      parsePositiveInt(env.TRIGGERS_POLL_INTERVAL_MS, 1000),
    triggersConcurrency:
      overrides.triggersConcurrency ?? parsePositiveInt(env.TRIGGERS_CONCURRENCY, 5),
    triggersStaleLockMs:
      overrides.triggersStaleLockMs ??
      parsePositiveInt(env.TRIGGERS_STALE_LOCK_MS, 60000),
    triggersMaxChainDepth:
      overrides.triggersMaxChainDepth ??
      parsePositiveInt(env.TRIGGERS_MAX_CHAIN_DEPTH, 3),
  };
}

function parseEmailTransport(
  raw: string | undefined,
): 'log' | 'resend' | 'smtp' | 'webhook' {
  if (raw === undefined || raw.trim() === '') {
    return 'log';
  }
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === 'log' ||
    normalized === 'resend' ||
    normalized === 'smtp' ||
    normalized === 'webhook'
  ) {
    return normalized;
  }
  throw new Error('EMAIL_TRANSPORT must be "log", "resend", "smtp", or "webhook"');
}

function parseStorageDriver(raw: string | undefined): 'local' | 's3' {
  if (raw === undefined || raw.trim() === '') {
    return 'local';
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'local' || normalized === 's3') {
    return normalized;
  }
  throw new Error('STORAGE_DRIVER must be "local" or "s3"');
}

function parseStorageMaxFileBytes(
  overrideValue: number | undefined,
  rawEnv: string | undefined,
  fallback: number,
): number {
  if (overrideValue !== undefined) {
    if (
      !Number.isFinite(overrideValue) ||
      !Number.isSafeInteger(overrideValue) ||
      overrideValue < 0
    ) {
      throw new Error('STORAGE_MAX_FILE_BYTES must be a non-negative integer');
    }
    return overrideValue;
  }

  if (rawEnv === undefined || rawEnv.trim() === '') {
    return fallback;
  }

  const trimmed = rawEnv.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new Error('STORAGE_MAX_FILE_BYTES must be a non-negative integer');
  }

  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || !Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error('STORAGE_MAX_FILE_BYTES must be a non-negative integer');
  }
  return parsed;
}

function nonEmptyString(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function nonEmptyRawString(raw: string | undefined): string | undefined {
  if (raw === undefined || raw.length === 0) {
    return undefined;
  }
  return raw;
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
  emailTransport: 'log' | 'resend' | 'smtp' | 'webhook';
  emailFrom: string;
  emailApiKey?: string;
  smtpHost?: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser?: string;
  smtpPass?: string;
  emailWebhookUrl?: string;
  passwordResetUrlBase: string;
  storageDriver: 'local' | 's3';
  storageLocalDir: string;
  storageMaxFileBytes: number;
  s3Bucket?: string;
  s3Region: string;
  s3Endpoint?: string;
  s3AccessKeyId?: string;
  s3SecretAccessKey?: string;
  s3ForcePathStyle: boolean;
  defaultPageLimit: number;
  maxPageLimit: number;
  maxNestingDepth: number;
  maxFieldsPerRequest: number;
  corsOrigins: string[] | '*';
  bootstrapOpenAccess: boolean;
  logRequests: boolean;
  websocketsMaxConnections: number;
  websocketsMaxSubscriptionsPerConnection: number;
  websocketsHeartbeatMs: number;
  baasPublicUrl?: string;
  triggersWorkerEnabled: boolean;
  triggersPollIntervalMs: number;
  triggersConcurrency: number;
  triggersStaleLockMs: number;
  triggersMaxChainDepth: number;
}

export type ServerConfigCategory =
  | 'HTTP Server'
  | 'PostgreSQL Connection'
  | 'API Limits & Signed Pagination'
  | 'Auth, JWT & Bootstrap'
  | 'Outbound Email'
  | 'File Storage'
  | 'WebSockets'
  | 'Triggers & Automations';

export interface ServerConfigSpec<K extends keyof ServerConfig = keyof ServerConfig> {
  readonly envVar: string;
  readonly configKey: K;
  readonly category: ServerConfigCategory;
  readonly defaultValue: string;
  readonly productionRequirement: string;
  readonly description: string;
}

const SERVER_CONFIG_SPEC_MAP: {
  readonly [K in keyof ServerConfig]: ServerConfigSpec<K>;
} = {
  port: {
    envVar: 'PORT',
    configKey: 'port',
    category: 'HTTP Server',
    defaultValue: '3000',
    productionRequirement: 'Optional',
    description: 'TCP port that the Express HTTP server listens on.',
  },
  corsOrigins: {
    envVar: 'CORS_ORIGINS',
    configKey: 'corsOrigins',
    category: 'HTTP Server',
    defaultValue: '*',
    productionRequirement: 'Optional (explicit origin list recommended)',
    description:
      'Allowed CORS origins (`*` for wildcard without credentials, or comma-separated origins with credentials enabled).',
  },
  logRequests: {
    envVar: 'LOG_REQUESTS',
    configKey: 'logRequests',
    category: 'HTTP Server',
    defaultValue: 'true',
    productionRequirement: 'Optional',
    description: 'Enables structured request logging for incoming HTTP calls.',
  },
  databaseUrl: {
    envVar: 'DATABASE_URL',
    configKey: 'databaseUrl',
    category: 'PostgreSQL Connection',
    defaultValue: 'None (required)',
    productionRequirement: 'Always required',
    description:
      'PostgreSQL 14+ connection string (`postgres://user:pass@host:port/db`).',
  },
  databaseSchema: {
    envVar: 'DATABASE_SCHEMA',
    configKey: 'databaseSchema',
    category: 'PostgreSQL Connection',
    defaultValue: 'public',
    productionRequirement: 'Optional',
    description:
      'PostgreSQL schema introspected for dynamic CRUD routes, OpenAPI generation, and Schema Builder DDL.',
  },
  databaseSsl: {
    envVar: 'DATABASE_SSL',
    configKey: 'databaseSsl',
    category: 'PostgreSQL Connection',
    defaultValue: 'false',
    productionRequirement: 'Optional',
    description: 'Enables TLS/SSL for PostgreSQL connection pool sockets.',
  },
  databaseSslCa: {
    envVar: 'DATABASE_SSL_CA',
    configKey: 'databaseSslCa',
    category: 'PostgreSQL Connection',
    defaultValue: 'Unset',
    productionRequirement: 'Optional',
    description:
      'Filesystem path to a PEM CA certificate bundle verified when `DATABASE_SSL=true`.',
  },
  databasePoolMax: {
    envVar: 'DATABASE_POOL_MAX',
    configKey: 'databasePoolMax',
    category: 'PostgreSQL Connection',
    defaultValue: '20',
    productionRequirement: 'Optional',
    description: 'Maximum concurrent clients held in the PostgreSQL connection pool.',
  },
  databaseIdleTimeoutMs: {
    envVar: 'DATABASE_IDLE_TIMEOUT_MS',
    configKey: 'databaseIdleTimeoutMs',
    category: 'PostgreSQL Connection',
    defaultValue: '30000',
    productionRequirement: 'Optional',
    description:
      'Milliseconds an idle PostgreSQL client stays open in the pool before closing.',
  },
  queryTimeoutMs: {
    envVar: 'QUERY_TIMEOUT_MS',
    configKey: 'queryTimeoutMs',
    category: 'PostgreSQL Connection',
    defaultValue: '10000',
    productionRequirement: 'Optional',
    description:
      'Per-transaction PostgreSQL `statement_timeout` in milliseconds before failing with `504 QUERY_TIMEOUT`.',
  },
  startupMaxRetries: {
    envVar: 'STARTUP_MAX_RETRIES',
    configKey: 'startupMaxRetries',
    category: 'PostgreSQL Connection',
    defaultValue: '5',
    productionRequirement: 'Optional',
    description: 'Maximum PostgreSQL connection retry attempts during initial startup.',
  },
  startupRetryDelayMs: {
    envVar: 'STARTUP_RETRY_DELAY_MS',
    configKey: 'startupRetryDelayMs',
    category: 'PostgreSQL Connection',
    defaultValue: '500',
    productionRequirement: 'Optional',
    description:
      'Delay in milliseconds between initial PostgreSQL startup retry attempts.',
  },
  cursorSecret: {
    envVar: 'CURSOR_SECRET',
    configKey: 'cursorSecret',
    category: 'API Limits & Signed Pagination',
    defaultValue: 'dev-cursor-secret-change-in-production',
    productionRequirement:
      'Required (32+ chars, non-placeholder) when NODE_ENV=production',
    description:
      'HMAC-SHA256 secret used to sign and tamper-check keyset pagination `after` cursors.',
  },
  defaultPageLimit: {
    envVar: 'DEFAULT_PAGE_LIMIT',
    configKey: 'defaultPageLimit',
    category: 'API Limits & Signed Pagination',
    defaultValue: '100',
    productionRequirement: 'Optional',
    description:
      'Default row count returned by collection `GET` endpoints when `limit` is omitted.',
  },
  maxPageLimit: {
    envVar: 'MAX_PAGE_LIMIT',
    configKey: 'maxPageLimit',
    category: 'API Limits & Signed Pagination',
    defaultValue: '1000',
    productionRequirement: 'Optional',
    description:
      'Upper bound for `limit` and nested `deep._limit` before rejecting with `400 LIMIT_EXCEEDED`.',
  },
  maxNestingDepth: {
    envVar: 'MAX_NESTING_DEPTH',
    configKey: 'maxNestingDepth',
    category: 'API Limits & Signed Pagination',
    defaultValue: '5',
    productionRequirement: 'Optional',
    description:
      'Maximum relation traversal depth permitted in `fields`, `filter`, `deep`, and nested writes.',
  },
  maxFieldsPerRequest: {
    envVar: 'MAX_FIELDS_PER_REQUEST',
    configKey: 'maxFieldsPerRequest',
    category: 'API Limits & Signed Pagination',
    defaultValue: '100',
    productionRequirement: 'Optional',
    description: 'Maximum total scalar and nested field selections allowed in `fields`.',
  },
  enableSystemTables: {
    envVar: 'ENABLE_SYSTEM_TABLES',
    configKey: 'enableSystemTables',
    category: 'Auth, JWT & Bootstrap',
    defaultValue: 'true',
    productionRequirement: 'Optional',
    description:
      'Bootstraps `system_*` tables and enables built-in authentication, session, and RBAC routes.',
  },
  bootstrapOpenAccess: {
    envVar: 'BOOTSTRAP_OPEN_ACCESS',
    configKey: 'bootstrapOpenAccess',
    category: 'Auth, JWT & Bootstrap',
    defaultValue: 'false',
    productionRequirement: 'Optional (keep false in production)',
    description:
      'Permits unauthenticated CRUD on user tables for local prototyping while keeping `system_*` and schema management gated.',
  },
  jwtSecret: {
    envVar: 'JWT_SECRET',
    configKey: 'jwtSecret',
    category: 'Auth, JWT & Bootstrap',
    defaultValue: 'dev-jwt-secret-change-in-production',
    productionRequirement:
      'Required (32+ chars, non-placeholder) when NODE_ENV=production and ENABLE_SYSTEM_TABLES=true (or JWT_SECRET is set)',
    description: 'HMAC-SHA256 secret used to sign and verify Bearer JWT access tokens.',
  },
  accessTokenTtlSeconds: {
    envVar: 'ACCESS_TOKEN_TTL_SECONDS',
    configKey: 'accessTokenTtlSeconds',
    category: 'Auth, JWT & Bootstrap',
    defaultValue: '900',
    productionRequirement: 'Optional',
    description: 'Lifetime in seconds for issued Bearer JWT access tokens (15 minutes).',
  },
  refreshTokenTtlSeconds: {
    envVar: 'REFRESH_TOKEN_TTL_SECONDS',
    configKey: 'refreshTokenTtlSeconds',
    category: 'Auth, JWT & Bootstrap',
    defaultValue: '2592000',
    productionRequirement: 'Optional',
    description: 'Lifetime in seconds for rotating refresh token sessions (30 days).',
  },
  passwordResetTtlSeconds: {
    envVar: 'PASSWORD_RESET_TTL_SECONDS',
    configKey: 'passwordResetTtlSeconds',
    category: 'Auth, JWT & Bootstrap',
    defaultValue: '3600',
    productionRequirement: 'Optional',
    description: 'Lifetime in seconds for one-time password reset tokens (1 hour).',
  },
  adminEmail: {
    envVar: 'ADMIN_EMAIL',
    configKey: 'adminEmail',
    category: 'Auth, JWT & Bootstrap',
    defaultValue: 'Unset',
    productionRequirement: 'Optional',
    description:
      'Email address for seeding an initial admin user on boot when paired with `ADMIN_PASSWORD`.',
  },
  adminPassword: {
    envVar: 'ADMIN_PASSWORD',
    configKey: 'adminPassword',
    category: 'Auth, JWT & Bootstrap',
    defaultValue: 'Unset',
    productionRequirement:
      'Must not use default placeholder password when NODE_ENV=production',
    description:
      'Plaintext password hashed at boot when seeding the initial `ADMIN_EMAIL` administrator.',
  },
  emailTransport: {
    envVar: 'EMAIL_TRANSPORT',
    configKey: 'emailTransport',
    category: 'Outbound Email',
    defaultValue: 'log',
    productionRequirement: 'Optional (`resend`, `smtp`, or `webhook` recommended)',
    description: 'Outbound email transport mode (`log`, `resend`, `smtp`, or `webhook`).',
  },
  emailFrom: {
    envVar: 'EMAIL_FROM',
    configKey: 'emailFrom',
    category: 'Outbound Email',
    defaultValue: 'noreply@localhost',
    productionRequirement: 'Optional',
    description: 'Sender `From` address used on password reset and transactional emails.',
  },
  emailApiKey: {
    envVar: 'EMAIL_API_KEY',
    configKey: 'emailApiKey',
    category: 'Outbound Email',
    defaultValue: 'Unset',
    productionRequirement: 'Required when EMAIL_TRANSPORT=resend',
    description:
      'API key for the active cloud HTTPS email provider (required when `EMAIL_TRANSPORT=resend`).',
  },
  passwordResetUrlBase: {
    envVar: 'PASSWORD_RESET_URL_BASE',
    configKey: 'passwordResetUrlBase',
    category: 'Outbound Email',
    defaultValue: 'http://localhost:3000/reset-password',
    productionRequirement: 'Optional',
    description: 'Base URL used to construct password reset links (`?token=<token>`).',
  },
  smtpHost: {
    envVar: 'SMTP_HOST',
    configKey: 'smtpHost',
    category: 'Outbound Email',
    defaultValue: 'Unset',
    productionRequirement: 'Required when EMAIL_TRANSPORT=smtp',
    description: 'SMTP relay hostname used when `EMAIL_TRANSPORT=smtp`.',
  },
  smtpPort: {
    envVar: 'SMTP_PORT',
    configKey: 'smtpPort',
    category: 'Outbound Email',
    defaultValue: '587',
    productionRequirement: 'Optional',
    description: 'SMTP relay port used when `EMAIL_TRANSPORT=smtp`.',
  },
  smtpSecure: {
    envVar: 'SMTP_SECURE',
    configKey: 'smtpSecure',
    category: 'Outbound Email',
    defaultValue: 'false',
    productionRequirement: 'Optional',
    description: 'Enables implicit TLS (`SMTPS`) when connecting to `SMTP_HOST`.',
  },
  smtpUser: {
    envVar: 'SMTP_USER',
    configKey: 'smtpUser',
    category: 'Outbound Email',
    defaultValue: 'Unset',
    productionRequirement: 'Optional',
    description: 'Optional username for SMTP server authentication.',
  },
  smtpPass: {
    envVar: 'SMTP_PASS',
    configKey: 'smtpPass',
    category: 'Outbound Email',
    defaultValue: 'Unset',
    productionRequirement: 'Optional',
    description: 'Optional password for SMTP server authentication.',
  },
  emailWebhookUrl: {
    envVar: 'EMAIL_WEBHOOK_URL',
    configKey: 'emailWebhookUrl',
    category: 'Outbound Email',
    defaultValue: 'Unset',
    productionRequirement: 'Required when EMAIL_TRANSPORT=webhook',
    description:
      'HTTP(S) endpoint receiving JSON email payloads when `EMAIL_TRANSPORT=webhook`.',
  },
  storageDriver: {
    envVar: 'STORAGE_DRIVER',
    configKey: 'storageDriver',
    category: 'File Storage',
    defaultValue: 'local',
    productionRequirement:
      'Optional (`s3` recommended for multi-node or ephemeral hosts)',
    description:
      'Object storage backend used for `system_files` uploads and downloads (`local` or `s3`).',
  },
  storageLocalDir: {
    envVar: 'STORAGE_LOCAL_DIR',
    configKey: 'storageLocalDir',
    category: 'File Storage',
    defaultValue: './storage',
    productionRequirement: 'Optional',
    description:
      'Filesystem directory storing uploaded objects when `STORAGE_DRIVER=local`.',
  },
  storageMaxFileBytes: {
    envVar: 'STORAGE_MAX_FILE_BYTES',
    configKey: 'storageMaxFileBytes',
    category: 'File Storage',
    defaultValue: '52428800',
    productionRequirement: 'Optional',
    description:
      'Maximum upload size in bytes enforced while streaming (`52428800` = 50 MB; `0` means unlimited).',
  },
  s3Bucket: {
    envVar: 'S3_BUCKET',
    configKey: 's3Bucket',
    category: 'File Storage',
    defaultValue: 'Unset',
    productionRequirement: 'Required when STORAGE_DRIVER=s3',
    description: 'Target S3 (or S3-compatible) bucket name when `STORAGE_DRIVER=s3`.',
  },
  s3Region: {
    envVar: 'S3_REGION',
    configKey: 's3Region',
    category: 'File Storage',
    defaultValue: 'us-east-1',
    productionRequirement: 'Optional',
    description:
      'AWS Signature V4 region (such as `us-east-1` or `auto` for Cloudflare R2) when `STORAGE_DRIVER=s3`.',
  },
  s3Endpoint: {
    envVar: 'S3_ENDPOINT',
    configKey: 's3Endpoint',
    category: 'File Storage',
    defaultValue: 'Unset',
    productionRequirement: 'Optional',
    description:
      'Custom S3-compatible endpoint URL for Cloudflare R2, MinIO, Tigris, or Supabase Storage.',
  },
  s3AccessKeyId: {
    envVar: 'S3_ACCESS_KEY_ID',
    configKey: 's3AccessKeyId',
    category: 'File Storage',
    defaultValue: 'Unset',
    productionRequirement: 'Required when STORAGE_DRIVER=s3',
    description:
      'AWS Signature V4 access key ID used to sign S3 `PUT`, `GET`, and `DELETE` requests.',
  },
  s3SecretAccessKey: {
    envVar: 'S3_SECRET_ACCESS_KEY',
    configKey: 's3SecretAccessKey',
    category: 'File Storage',
    defaultValue: 'Unset',
    productionRequirement: 'Required when STORAGE_DRIVER=s3',
    description:
      'AWS Signature V4 secret access key used to sign S3 `PUT`, `GET`, and `DELETE` requests.',
  },
  s3ForcePathStyle: {
    envVar: 'S3_FORCE_PATH_STYLE',
    configKey: 's3ForcePathStyle',
    category: 'File Storage',
    defaultValue: 'false',
    productionRequirement: 'Optional',
    description:
      'Forces `<endpoint>/<bucket>/<key>` path-style addressing instead of virtual-hosted bucket subdomains.',
  },
  websocketsMaxConnections: {
    envVar: 'WEBSOCKETS_MAX_CONNECTIONS',
    configKey: 'websocketsMaxConnections',
    category: 'WebSockets',
    defaultValue: '1000',
    productionRequirement: 'Optional',
    description:
      'Maximum concurrent open WebSocket connections on `/system/websockets` before rejecting upgrades with `503`.',
  },
  websocketsMaxSubscriptionsPerConnection: {
    envVar: 'WEBSOCKETS_MAX_SUBSCRIPTIONS_PER_CONNECTION',
    configKey: 'websocketsMaxSubscriptionsPerConnection',
    category: 'WebSockets',
    defaultValue: '50',
    productionRequirement: 'Optional',
    description:
      'Maximum active table subscriptions permitted on a single WebSocket connection (`LIMIT_EXCEEDED` when full).',
  },
  websocketsHeartbeatMs: {
    envVar: 'WEBSOCKETS_HEARTBEAT_MS',
    configKey: 'websocketsHeartbeatMs',
    category: 'WebSockets',
    defaultValue: '30000',
    productionRequirement: 'Optional',
    description:
      'Interval in milliseconds between server WebSocket heartbeat pings; unresponsive peers are terminated.',
  },
  baasPublicUrl: {
    envVar: 'BAAS_PUBLIC_URL',
    configKey: 'baasPublicUrl',
    category: 'Triggers & Automations',
    defaultValue: 'http://localhost:<PORT>',
    productionRequirement: 'Optional',
    description:
      'Base URL sent in outbound trigger `auth.baas_url` payloads so external workflows know where to call back (`http://localhost:<PORT>` when unset).',
  },
  triggersWorkerEnabled: {
    envVar: 'TRIGGERS_WORKER_ENABLED',
    configKey: 'triggersWorkerEnabled',
    category: 'Triggers & Automations',
    defaultValue: 'true',
    productionRequirement: 'Optional',
    description:
      'Starts the background PostgreSQL trigger delivery and cron scheduler loop on server boot.',
  },
  triggersPollIntervalMs: {
    envVar: 'TRIGGERS_POLL_INTERVAL_MS',
    configKey: 'triggersPollIntervalMs',
    category: 'Triggers & Automations',
    defaultValue: '1000',
    productionRequirement: 'Optional',
    description:
      'Poll interval in milliseconds for due trigger retries, stale locks, and cron ticks.',
  },
  triggersConcurrency: {
    envVar: 'TRIGGERS_CONCURRENCY',
    configKey: 'triggersConcurrency',
    category: 'Triggers & Automations',
    defaultValue: '5',
    productionRequirement: 'Optional',
    description:
      'Maximum concurrent outbound HTTP trigger deliveries per server process.',
  },
  triggersStaleLockMs: {
    envVar: 'TRIGGERS_STALE_LOCK_MS',
    configKey: 'triggersStaleLockMs',
    category: 'Triggers & Automations',
    defaultValue: '60000',
    productionRequirement: 'Optional',
    description:
      'Milliseconds before a `"running"` job in `system_jobs` from a crashed process is reclaimed.',
  },
  triggersMaxChainDepth: {
    envVar: 'TRIGGERS_MAX_CHAIN_DEPTH',
    configKey: 'triggersMaxChainDepth',
    category: 'Triggers & Automations',
    defaultValue: '3',
    productionRequirement: 'Optional',
    description:
      'Maximum nested trigger-to-trigger callback depth before suppressing downstream triggers.',
  },
};

export const SERVER_CONFIG_SPECS: readonly ServerConfigSpec[] =
  Object.values(SERVER_CONFIG_SPEC_MAP);
