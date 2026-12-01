import { sql } from 'kysely';
import type { RequestActor, UserKind } from '../auth/request-actor.js';
import type { DatabaseClient } from '../db/database-types.js';
import { AppError } from '../errors/app-error.js';
import { API_TOKEN_PREFIX, sha256Hex } from './auth-service.js';
import {
  MAX_SAFE_EXP_SECONDS,
  verifyAccessToken,
  type VerifiedAccessToken,
} from './jwt.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BEARER_HEADER_PATTERN = /^Bearer\s+(\S+)$/i;
const BASE64URL_SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;
export const DEFAULT_JWT_SECRET = 'dev-jwt-secret-change-in-production';
const MIN_API_TOKEN_LENGTH = 20;
const MAX_API_TOKEN_LENGTH = 256;
const MAX_BEARER_TOKEN_LENGTH = 16_384;

export function extractBearerTokenFromHeader(
  rawHeader: string | string[] | undefined,
): string | null {
  if (rawHeader === undefined) {
    return null;
  }

  let headerVal: string | undefined;
  if (typeof rawHeader === 'string') {
    headerVal = rawHeader;
  } else {
    if (rawHeader.length === 0) {
      return null;
    }
    if (rawHeader.length > 1) {
      throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
    }
    headerVal = rawHeader[0];
  }

  if (!headerVal || headerVal.trim().length === 0) {
    return null;
  }

  const match = BEARER_HEADER_PATTERN.exec(headerVal.trim());
  const token = match?.[1];
  if (!token) {
    throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
  }

  return token;
}

export function extractUnverifiedJwtExpirationMs(rawToken: string): number | null {
  const token = rawToken.trim();
  if (token.length === 0 || token.length > MAX_BEARER_TOKEN_LENGTH) {
    return null;
  }

  const segments = token.split('.');
  if (segments.length !== 3) {
    return null;
  }

  const [headerSegment, payloadSegment, signatureSegment] = segments;
  if (
    !headerSegment ||
    !payloadSegment ||
    !signatureSegment ||
    !BASE64URL_SEGMENT_PATTERN.test(headerSegment) ||
    !BASE64URL_SEGMENT_PATTERN.test(payloadSegment) ||
    !BASE64URL_SEGMENT_PATTERN.test(signatureSegment)
  ) {
    return null;
  }

  try {
    const decoded = Buffer.from(payloadSegment, 'base64url');
    if (decoded.toString('base64url') !== payloadSegment) {
      return null;
    }
    const parsed: unknown = JSON.parse(decoded.toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const exp = (parsed as Record<string, unknown>).exp;
    if (
      typeof exp !== 'number' ||
      !Number.isFinite(exp) ||
      exp <= 0 ||
      exp > MAX_SAFE_EXP_SECONDS
    ) {
      return null;
    }
    const expiresAtMs = exp * 1000;
    return Number.isFinite(expiresAtMs) ? expiresAtMs : null;
  } catch {
    return null;
  }
}

export function createBearerTokenVerifier(
  options: BearerTokenVerifierOptions,
): BearerTokenVerifier {
  const dbClient = options.dbClient;
  const schema = options.databaseSchema ?? 'public';
  const jwtSecret = options.jwtSecret ?? process.env.JWT_SECRET ?? DEFAULT_JWT_SECRET;
  const externalTokenVerifier = options.externalTokenVerifier;

  return {
    async verifyBearerToken(rawToken: string): Promise<VerifiedBearerAuth> {
      const token = rawToken.trim();
      if (token.length === 0) {
        throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
      }

      if (token.startsWith(API_TOKEN_PREFIX)) {
        return verifyApiToken(token, dbClient, schema);
      }

      if (token.length > MAX_BEARER_TOKEN_LENGTH) {
        throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
      }

      const headerAlg = extractJwtHeaderAlg(token);
      if (headerAlg !== 'HS256') {
        if (!externalTokenVerifier) {
          throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
        }
        const externalVerified = await externalTokenVerifier.verifyExternalToken(token);
        if (!externalVerified.actor.userId) {
          throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
        }
        return externalVerified;
      }

      const verified: VerifiedAccessToken = verifyAccessToken(token, jwtSecret);

      if (!isUuid(verified.userId)) {
        throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
      }

      const userRes = await dbClient.withTimeout(async (trx) => {
        return sql<UserLookupRow>`
          SELECT
            u.id,
            u.is_admin,
            u.status,
            u.kind
          FROM ${sql.id(schema, 'system_users')} u
          WHERE u.id = ${verified.userId}::uuid
          LIMIT 1
        `.execute(trx);
      });

      const user = userRes.rows[0];
      if (!user || user.status !== 'active') {
        throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
      }

      return {
        actor: {
          userId: user.id,
          isAdmin: user.is_admin,
          roleIds: [],
          userKind: user.kind,
          ...(verified.triggerDepth !== undefined
            ? { triggerDepth: verified.triggerDepth }
            : {}),
          ...(verified.triggerChainIds
            ? { triggerChainIds: verified.triggerChainIds }
            : {}),
        },
        expiresAtMs: verified.exp * 1000,
        apiTokenId: null,
      };
    },
  };
}

async function verifyApiToken(
  token: string,
  dbClient: DatabaseClient,
  schema: string,
): Promise<VerifiedBearerAuth> {
  if (token.length < MIN_API_TOKEN_LENGTH || token.length > MAX_API_TOKEN_LENGTH) {
    throw new AppError('UNAUTHORIZED', 'Invalid, expired, or revoked API token');
  }

  const tokenHash = sha256Hex(token);
  const matched = await dbClient.withTimeout(async (trx) => {
    const lookup = await sql<ApiTokenLookupRow>`
      SELECT
        t.id AS token_id,
        t.expires_at,
        u.id AS user_id,
        u.is_admin,
        u.kind,
        (
          t.last_used_at IS NULL
          OR t.last_used_at < now() - interval '60 seconds'
        ) AS needs_touch
      FROM ${sql.id(schema, 'system_api_tokens')} t
      INNER JOIN ${sql.id(schema, 'system_users')} u
        ON u.id = t.user_id
      WHERE t.token_hash = ${tokenHash}
        AND (t.expires_at IS NULL OR t.expires_at > now())
        AND u.status = 'active'
      LIMIT 1
    `.execute(trx);

    const row = lookup.rows[0];
    if (!row) {
      return undefined;
    }

    if (row.needs_touch) {
      await sql`
        UPDATE ${sql.id(schema, 'system_api_tokens')}
        SET last_used_at = now()
        WHERE id = (
          SELECT id
          FROM ${sql.id(schema, 'system_api_tokens')}
          WHERE token_hash = ${tokenHash}
            AND (
              last_used_at IS NULL
              OR last_used_at < now() - interval '60 seconds'
            )
          FOR NO KEY UPDATE SKIP LOCKED
          LIMIT 1
        )
      `.execute(trx);
    }

    return row;
  });

  if (!matched) {
    throw new AppError('UNAUTHORIZED', 'Invalid, expired, or revoked API token');
  }

  return {
    actor: {
      userId: matched.user_id,
      isAdmin: matched.is_admin,
      roleIds: [],
      userKind: matched.kind,
    },
    expiresAtMs: parseExpirationMs(matched.expires_at),
    apiTokenId: matched.token_id,
  };
}

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

function extractJwtHeaderAlg(token: string): string | null {
  const firstDot = token.indexOf('.');
  if (firstDot <= 0) {
    return null;
  }
  const secondDot = token.indexOf('.', firstDot + 1);
  if (secondDot <= firstDot || token.indexOf('.', secondDot + 1) !== -1) {
    return null;
  }
  const headerSegment = token.slice(0, firstDot);
  if (!BASE64URL_SEGMENT_PATTERN.test(headerSegment)) {
    return null;
  }
  try {
    const decoded = Buffer.from(headerSegment, 'base64url');
    if (decoded.toString('base64url') !== headerSegment) {
      return null;
    }
    const parsed: unknown = JSON.parse(decoded.toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const alg = (parsed as Record<string, unknown>).alg;
    return typeof alg === 'string' ? alg : null;
  } catch {
    return null;
  }
}

function parseExpirationMs(raw: string | Date | null): number | null {
  if (raw === null) {
    return null;
  }
  const parsedMs = raw instanceof Date ? raw.getTime() : Date.parse(raw);
  return Number.isFinite(parsedMs) ? parsedMs : null;
}

export interface VerifiedBearerAuth {
  actor: RequestActor;
  expiresAtMs: number | null;
  apiTokenId: string | null;
}

export interface ExternalTokenVerifier {
  verifyExternalToken(rawToken: string): Promise<VerifiedBearerAuth>;
}

export interface BearerTokenVerifierOptions {
  dbClient: DatabaseClient;
  databaseSchema?: string;
  jwtSecret?: string;
  externalTokenVerifier?: ExternalTokenVerifier;
}

export interface BearerTokenVerifier {
  verifyBearerToken(rawToken: string): Promise<VerifiedBearerAuth>;
}

interface ApiTokenLookupRow {
  token_id: string;
  expires_at: string | Date | null;
  user_id: string;
  is_admin: boolean;
  kind: UserKind;
  needs_touch: boolean;
}

interface UserLookupRow {
  id: string;
  is_admin: boolean;
  status: string;
  kind: UserKind;
}
