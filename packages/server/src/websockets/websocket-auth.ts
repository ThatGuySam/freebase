import type { Request } from 'express';
import { sql } from 'kysely';
import type { AuthResolver, RequestActor, UserKind } from '../auth/request-actor.js';
import type { ServerConfig } from '../config/server-config.js';
import type { DatabaseClient } from '../db/database-types.js';
import { AppError } from '../errors/app-error.js';
import { API_TOKEN_PREFIX, sha256Hex } from '../system-access/auth-service.js';
import { verifyAccessToken } from '../system-access/jwt.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BEARER_HEADER_PATTERN = /^Bearer\s+(\S+)$/i;
const MIN_API_TOKEN_LENGTH = 20;
const MAX_API_TOKEN_LENGTH = 256;

export interface VerifiedWebSocketAuth {
  actor: RequestActor;
  expiresAtMs: number | null;
  apiTokenId: string | null;
}

export interface VerifyWebSocketTokenDependencies {
  dbClient: DatabaseClient;
  config: Pick<ServerConfig, 'databaseSchema' | 'jwtSecret' | 'enableSystemTables'>;
  customAuthResolver?: AuthResolver;
}

interface ApiTokenLookupRow {
  token_id: string;
  expires_at: string | null;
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

export function extractBearerTokenFromHeader(
  rawHeader: string | string[] | undefined,
): string | null {
  const headerVal =
    typeof rawHeader === 'string'
      ? rawHeader
      : Array.isArray(rawHeader) && typeof rawHeader[0] === 'string'
        ? rawHeader[0]
        : undefined;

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

export async function verifyWebSocketBearerToken(
  rawToken: string,
  deps: VerifyWebSocketTokenDependencies,
): Promise<VerifiedWebSocketAuth> {
  const token = rawToken.trim();
  if (token.length === 0) {
    throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
  }

  if (deps.customAuthResolver) {
    const fakeReq = {
      headers: {
        authorization: `Bearer ${token}`,
      },
    } as unknown as Request;

    const actor = await deps.customAuthResolver.resolveActor(fakeReq);
    if (!actor.userId) {
      throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
    }

    let expiresAtMs: number | null = null;
    if (!token.startsWith(API_TOKEN_PREFIX) && token.split('.').length === 3) {
      try {
        const verified = verifyAccessToken(token, deps.config.jwtSecret);
        expiresAtMs = verified.exp * 1000;
      } catch {
        expiresAtMs = null;
      }
    }

    return {
      actor,
      expiresAtMs,
      apiTokenId: null,
    };
  }

  if (!deps.config.enableSystemTables) {
    throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
  }

  const schema = deps.config.databaseSchema;

  if (token.startsWith(API_TOKEN_PREFIX)) {
    if (token.length < MIN_API_TOKEN_LENGTH || token.length > MAX_API_TOKEN_LENGTH) {
      throw new AppError('UNAUTHORIZED', 'Invalid, expired, or revoked API token');
    }

    const tokenHash = sha256Hex(token);
    const matched = await deps.dbClient.withTimeout(async (trx) => {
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

    let expiresAtMs: number | null = null;
    if (matched.expires_at !== null) {
      const parsedMs = Date.parse(matched.expires_at);
      if (Number.isFinite(parsedMs)) {
        expiresAtMs = parsedMs;
      }
    }

    return {
      actor: {
        userId: matched.user_id,
        isAdmin: matched.is_admin,
        roleIds: [],
        userKind: matched.kind,
      },
      expiresAtMs,
      apiTokenId: matched.token_id,
    };
  }

  const verified = verifyAccessToken(token, deps.config.jwtSecret);
  if (!UUID_PATTERN.test(verified.userId)) {
    throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
  }

  const userRes = await deps.dbClient.withTimeout(async (trx) => {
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
      ...(verified.triggerChainIds ? { triggerChainIds: verified.triggerChainIds } : {}),
    },
    expiresAtMs: verified.exp * 1000,
    apiTokenId: null,
  };
}
