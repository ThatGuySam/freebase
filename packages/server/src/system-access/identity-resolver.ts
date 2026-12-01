import { sql, type Transaction } from 'kysely';
import type { ServerConfig } from '../config/server-config.js';
import type { DynamicDatabase } from '../db/database-types.js';
import { AppError } from '../errors/app-error.js';
import type { VerifiedUser } from './auth-service.js';

const MAX_EMAIL_LENGTH = 320;
const BASIC_EMAIL_PATTERN = /^[^\s@\r\n]+@[^\s@\r\n]+\.[^\s@\r\n]+$/;

export function normalizeAndValidateEmail(
  rawEmail: unknown,
  errorCode: 'BAD_REQUEST' | 'UNAUTHORIZED' = 'BAD_REQUEST',
): string {
  if (typeof rawEmail !== 'string') {
    throw new AppError(errorCode, 'A valid email address is required');
  }
  const trimmed = rawEmail.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_EMAIL_LENGTH ||
    !BASIC_EMAIL_PATTERN.test(trimmed)
  ) {
    throw new AppError(errorCode, 'A valid email address is required');
  }
  return trimmed.toLowerCase();
}

export function resolveAllowedMagicLinkRedirectUrl(
  requestedRedirectTo: string | undefined,
  config: Pick<ServerConfig, 'magicLinkUrlBase' | 'authRedirectUrls'>,
): string {
  return resolveAllowedRedirectUrl(requestedRedirectTo, config.magicLinkUrlBase, [
    config.magicLinkUrlBase,
    ...config.authRedirectUrls,
  ]);
}

export function resolveAllowedOAuthRedirectUrl(
  requestedRedirectTo: string | undefined,
  config: Pick<ServerConfig, 'authRedirectUrls'>,
): string {
  const defaultRedirect = config.authRedirectUrls[0];
  if (!defaultRedirect) {
    throw new AppError('BAD_REQUEST', 'AUTH_REDIRECT_URLS is not configured');
  }

  return resolveAllowedRedirectUrl(
    requestedRedirectTo,
    defaultRedirect,
    config.authRedirectUrls,
  );
}

export function appendQueryParamToUrl(
  baseUrl: string,
  key: string,
  value: string,
): string {
  const u = new URL(baseUrl);
  u.searchParams.set(key, value);
  return u.toString();
}

export async function loadActiveHumanUserByIdInTransaction(
  trx: Transaction<DynamicDatabase>,
  schemaName: string,
  userId: string,
  unauthorizedMessage: string,
): Promise<VerifiedUser> {
  const lookup = await sql<UserLookupRow>`
    SELECT id, email, kind, is_admin, status
    FROM ${sql.id(schemaName, 'system_users')}
    WHERE id = ${userId}::uuid
    LIMIT 1
    FOR UPDATE
  `.execute(trx);

  const user = lookup.rows[0];
  if (!user || user.status !== 'active' || user.kind !== 'human') {
    throw new AppError('UNAUTHORIZED', unauthorizedMessage);
  }

  return {
    id: user.id,
    email: user.email,
    kind: user.kind,
    is_admin: user.is_admin,
  };
}

export async function purgeExpiredAuthCodesInTransaction(
  trx: Transaction<DynamicDatabase>,
  schemaName: string,
): Promise<void> {
  await sql`
    DELETE FROM ${sql.id(schemaName, 'system_auth_codes')}
    WHERE id IN (
      SELECT id
      FROM ${sql.id(schemaName, 'system_auth_codes')}
      WHERE expires_at <= now()
      ORDER BY expires_at ASC
      LIMIT 100
      FOR UPDATE SKIP LOCKED
    )
  `.execute(trx);
}

export async function resolveVerifiedHumanUserInTransaction(
  trx: Transaction<DynamicDatabase>,
  options: ResolveVerifiedHumanUserOptions,
): Promise<VerifiedUser> {
  const { schemaName, signupMode, defaultRoleName } = options;
  const provider = options.provider?.trim();
  const providerUserId = options.providerUserId?.trim();

  if (provider && providerUserId) {
    const linkedLookup = await sql<UserLookupRow>`
      SELECT u.id, u.email, u.kind, u.is_admin, u.status
      FROM ${sql.id(schemaName, 'system_identities')} i
      INNER JOIN ${sql.id(schemaName, 'system_users')} u
        ON u.id = i.user_id
      WHERE i.provider = ${provider}
        AND i.provider_user_id = ${providerUserId}
      LIMIT 1
      FOR UPDATE OF u
    `.execute(trx);

    const linkedUser = linkedLookup.rows[0];
    if (linkedUser) {
      if (linkedUser.status !== 'active' || linkedUser.kind !== 'human') {
        throw new AppError(
          'UNAUTHORIZED',
          'Account is not active or permitted to sign in',
        );
      }

      return {
        id: linkedUser.id,
        email: linkedUser.email,
        kind: linkedUser.kind,
        is_admin: linkedUser.is_admin,
      };
    }
  }

  if (!options.emailVerified) {
    throw new AppError('UNAUTHORIZED', 'A verified email address is required to sign in');
  }

  const normalizedEmail = normalizeAndValidateEmail(options.email, 'UNAUTHORIZED');

  await sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${`identity:${normalizedEmail}`}, 0))
  `.execute(trx);

  const emailLookup = await sql<UserLookupRow>`
    SELECT id, email, kind, is_admin, status
    FROM ${sql.id(schemaName, 'system_users')}
    WHERE LOWER(email) = LOWER(${normalizedEmail})
    LIMIT 1
    FOR UPDATE
  `.execute(trx);

  const existingUser = emailLookup.rows[0];
  if (existingUser) {
    if (existingUser.status !== 'active' || existingUser.kind !== 'human') {
      throw new AppError('UNAUTHORIZED', 'Account is not active or permitted to sign in');
    }

    if (provider && providerUserId) {
      await linkIdentityInTransaction(
        trx,
        schemaName,
        existingUser.id,
        provider,
        providerUserId,
      );
    }

    return {
      id: existingUser.id,
      email: existingUser.email,
      kind: existingUser.kind,
      is_admin: existingUser.is_admin,
    };
  }

  if (signupMode !== 'open') {
    throw new AppError('UNAUTHORIZED', 'Account is not registered');
  }

  const inserted = await sql<UserLookupRow>`
    INSERT INTO ${sql.id(schemaName, 'system_users')} (
      email,
      password_hash,
      kind,
      is_admin,
      status
    )
    VALUES (
      ${normalizedEmail},
      NULL,
      'human',
      false,
      'active'
    )
    ON CONFLICT DO NOTHING
    RETURNING id, email, kind, is_admin, status
  `.execute(trx);

  let targetUser = inserted.rows[0];
  const createdNewUser = targetUser !== undefined;

  if (!targetUser) {
    const raceLookup = await sql<UserLookupRow>`
      SELECT id, email, kind, is_admin, status
      FROM ${sql.id(schemaName, 'system_users')}
      WHERE LOWER(email) = LOWER(${normalizedEmail})
      LIMIT 1
      FOR UPDATE
    `.execute(trx);

    targetUser = raceLookup.rows[0];
  }

  if (!targetUser || targetUser.status !== 'active' || targetUser.kind !== 'human') {
    throw new AppError('UNAUTHORIZED', 'Account is not active or permitted to sign in');
  }

  if (createdNewUser && defaultRoleName && defaultRoleName.trim().length > 0) {
    await sql`
      INSERT INTO ${sql.id(schemaName, 'system_user_roles')} (user_id, role_id)
      SELECT ${targetUser.id}::uuid, r.id
      FROM ${sql.id(schemaName, 'system_roles')} r
      WHERE r.name = ${defaultRoleName.trim()}
      ON CONFLICT (user_id, role_id) DO NOTHING
    `.execute(trx);
  }

  if (provider && providerUserId) {
    await linkIdentityInTransaction(
      trx,
      schemaName,
      targetUser.id,
      provider,
      providerUserId,
    );
  }

  return {
    id: targetUser.id,
    email: targetUser.email,
    kind: targetUser.kind,
    is_admin: targetUser.is_admin,
  };
}

export async function resolveEmailLessExternalHumanUserInTransaction(
  trx: Transaction<DynamicDatabase>,
  options: ResolveEmailLessExternalHumanUserOptions,
): Promise<VerifiedUser> {
  const { schemaName, signupMode, defaultRoleName } = options;
  const provider = options.provider.trim();
  const providerUserId = options.providerUserId.trim();

  if (provider.length === 0 || providerUserId.length === 0) {
    throw new AppError('UNAUTHORIZED', 'Invalid external identity');
  }

  if (signupMode !== 'open') {
    throw new AppError(
      'UNAUTHORIZED',
      'Verified email claim is required in invite_only mode',
    );
  }

  await sql`
    SELECT pg_advisory_xact_lock(
      hashtextextended(${`identity:${provider}:${providerUserId}`}, 0)
    )
  `.execute(trx);

  const existingLookup = await sql<UserLookupRow>`
    SELECT u.id, u.email, u.kind, u.is_admin, u.status
    FROM ${sql.id(schemaName, 'system_identities')} i
    INNER JOIN ${sql.id(schemaName, 'system_users')} u
      ON u.id = i.user_id
    WHERE i.provider = ${provider}
      AND i.provider_user_id = ${providerUserId}
    LIMIT 1
    FOR UPDATE OF u
  `.execute(trx);

  const existingUser = existingLookup.rows[0];
  if (existingUser) {
    if (existingUser.status !== 'active' || existingUser.kind !== 'human') {
      throw new AppError('UNAUTHORIZED', 'Account is not active or permitted to sign in');
    }

    return {
      id: existingUser.id,
      email: existingUser.email,
      kind: existingUser.kind,
      is_admin: existingUser.is_admin,
    };
  }

  const inserted = await sql<UserLookupRow>`
    INSERT INTO ${sql.id(schemaName, 'system_users')} (
      email,
      password_hash,
      kind,
      is_admin,
      status
    )
    VALUES (
      NULL,
      NULL,
      'human',
      false,
      'active'
    )
    RETURNING id, email, kind, is_admin, status
  `.execute(trx);

  const createdUser = inserted.rows[0];
  if (!createdUser || createdUser.status !== 'active' || createdUser.kind !== 'human') {
    throw new AppError('UNAUTHORIZED', 'Account is not active or permitted to sign in');
  }

  if (defaultRoleName && defaultRoleName.trim().length > 0) {
    await sql`
      INSERT INTO ${sql.id(schemaName, 'system_user_roles')} (user_id, role_id)
      SELECT ${createdUser.id}::uuid, r.id
      FROM ${sql.id(schemaName, 'system_roles')} r
      WHERE r.name = ${defaultRoleName.trim()}
      ON CONFLICT (user_id, role_id) DO NOTHING
    `.execute(trx);
  }

  await linkIdentityInTransaction(
    trx,
    schemaName,
    createdUser.id,
    provider,
    providerUserId,
  );

  return {
    id: createdUser.id,
    email: createdUser.email,
    kind: createdUser.kind,
    is_admin: createdUser.is_admin,
  };
}

function resolveAllowedRedirectUrl(
  requestedRedirectTo: string | undefined,
  defaultRedirect: string,
  allowedRedirects: readonly string[],
): string {
  if (requestedRedirectTo === undefined) {
    return parseValidatedRedirectUrl(defaultRedirect).canonicalUrl;
  }

  if (requestedRedirectTo.trim().length === 0) {
    throw new AppError('BAD_REQUEST', 'redirect_to must be a non-empty URL string');
  }

  const candidate = parseValidatedRedirectUrl(requestedRedirectTo);
  const allowedKeys = new Set<string>(
    allowedRedirects.map((entry) => parseValidatedRedirectUrl(entry).comparableKey),
  );

  if (!allowedKeys.has(candidate.comparableKey)) {
    throw new AppError('BAD_REQUEST', 'redirect_to is not in AUTH_REDIRECT_URLS');
  }

  return candidate.canonicalUrl;
}

function parseValidatedRedirectUrl(rawUrl: string): ValidatedRedirectUrl {
  const trimmed = rawUrl.trim();
  if (trimmed.includes('\\')) {
    throw new AppError('BAD_REQUEST', 'redirect_to must not contain backslashes');
  }
  if (trimmed.includes('#')) {
    throw new AppError('BAD_REQUEST', 'redirect_to must not contain URL hash fragments');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AppError(
      'BAD_REQUEST',
      'redirect_to must be a valid http:// or https:// URL',
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppError(
      'BAD_REQUEST',
      'redirect_to must use http:// or https:// protocol',
    );
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new AppError('BAD_REQUEST', 'redirect_to must not embed credentials');
  }
  if (parsed.hash.length > 0) {
    throw new AppError('BAD_REQUEST', 'redirect_to must not contain URL hash fragments');
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '') || '/';
  return {
    canonicalUrl: parsed.toString(),
    comparableKey: `${parsed.origin}${normalizedPath}${parsed.search}`,
  };
}

async function linkIdentityInTransaction(
  trx: Transaction<DynamicDatabase>,
  schemaName: string,
  userId: string,
  provider: string,
  providerUserId: string,
): Promise<void> {
  const inserted = await sql<{ user_id: string }>`
    INSERT INTO ${sql.id(schemaName, 'system_identities')} (
      user_id,
      provider,
      provider_user_id
    )
    VALUES (
      ${userId}::uuid,
      ${provider},
      ${providerUserId}
    )
    ON CONFLICT (provider, provider_user_id) DO NOTHING
    RETURNING user_id
  `.execute(trx);

  if (inserted.rows.length > 0) {
    return;
  }

  const ownerCheck = await sql<{ user_id: string }>`
    SELECT user_id
    FROM ${sql.id(schemaName, 'system_identities')}
    WHERE provider = ${provider}
      AND provider_user_id = ${providerUserId}
    LIMIT 1
  `.execute(trx);

  const owner = ownerCheck.rows[0];
  if (!owner || owner.user_id !== userId) {
    throw new AppError(
      'UNAUTHORIZED',
      'External identity is already linked to another user',
    );
  }
}

export interface ResolveVerifiedHumanUserOptions {
  schemaName: string;
  signupMode: 'invite_only' | 'open';
  defaultRoleName?: string;
  provider?: string;
  providerUserId?: string;
  email: string | null;
  emailVerified: boolean;
}

export interface ResolveEmailLessExternalHumanUserOptions {
  schemaName: string;
  signupMode: 'invite_only' | 'open';
  defaultRoleName?: string;
  provider: string;
  providerUserId: string;
}

interface ValidatedRedirectUrl {
  canonicalUrl: string;
  comparableKey: string;
}

interface UserLookupRow {
  id: string;
  email: string | null;
  kind: 'human' | 'ai';
  is_admin: boolean;
  status: 'active' | 'suspended';
}
