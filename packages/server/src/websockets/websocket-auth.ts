import type { Request } from 'express';
import type { AuthResolver } from '../auth/request-actor.js';
import type { ServerConfig } from '../config/server-config.js';
import type { DatabaseClient } from '../db/database-types.js';
import { AppError } from '../errors/app-error.js';
import { API_TOKEN_PREFIX } from '../system-access/auth-service.js';
import {
  createBearerTokenVerifier,
  extractUnverifiedJwtExpirationMs,
  type BearerTokenVerifier,
  type ExternalTokenVerifier,
  type VerifiedBearerAuth,
} from '../system-access/bearer-token-verifier.js';

export { extractBearerTokenFromHeader } from '../system-access/bearer-token-verifier.js';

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

    const expiresAtMs = token.startsWith(API_TOKEN_PREFIX)
      ? null
      : extractUnverifiedJwtExpirationMs(token);

    return {
      actor,
      expiresAtMs,
      apiTokenId: null,
    };
  }

  if (!deps.config.enableSystemTables) {
    throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
  }

  const verifier =
    deps.bearerTokenVerifier ??
    createBearerTokenVerifier({
      dbClient: deps.dbClient,
      databaseSchema: deps.config.databaseSchema,
      jwtSecret: deps.config.jwtSecret,
      externalTokenVerifier: deps.externalTokenVerifier,
    });

  return verifier.verifyBearerToken(token);
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface VerifiedWebSocketAuth extends VerifiedBearerAuth {}

export interface VerifyWebSocketTokenDependencies {
  dbClient: DatabaseClient;
  config: Pick<ServerConfig, 'databaseSchema' | 'jwtSecret' | 'enableSystemTables'>;
  bearerTokenVerifier?: BearerTokenVerifier;
  externalTokenVerifier?: ExternalTokenVerifier;
  customAuthResolver?: AuthResolver;
}
