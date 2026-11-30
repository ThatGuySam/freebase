import type { Request } from 'express';
import { sql } from 'kysely';
import {
  INTERNAL_SYSTEM_TABLES,
  type PolicyProvider,
  type PolicyRule,
  type SystemAction,
  type TableAction,
} from '../access/access-gate.js';
import {
  createAnonymousActor,
  type AuthResolver,
  type RequestActor,
} from '../auth/request-actor.js';
import type { ServerConfig } from '../config/server-config.js';
import type { DatabaseClient, KyselyExecutor } from '../db/database-types.js';
import { AppError } from '../errors/app-error.js';
import { API_TOKEN_PREFIX, sha256Hex } from './auth-service.js';
import { verifyAccessToken } from './jwt.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BEARER_HEADER_PATTERN = /^Bearer\s+(\S+)$/i;
const DEFAULT_JWT_SECRET = 'dev-jwt-secret-change-in-production';
const MIN_API_TOKEN_LENGTH = 20;
const MAX_API_TOKEN_LENGTH = 256;

export interface DatabasePolicyProviderOptions {
  schemaName?: string;
  databaseSchema?: string;
  jwtSecret?: string;
}

export interface DatabasePolicyProvider extends PolicyProvider, AuthResolver {}

interface ActorLookupRow {
  id: string;
  is_admin: boolean;
  status: string;
  kind: 'human' | 'ai';
}

interface ApiTokenActorLookupRow {
  id: string;
  is_admin: boolean;
  kind: 'human' | 'ai';
  needs_touch: boolean;
}

interface PolicyRulesRow {
  id: string;
  rules: unknown;
}

function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

function extractAuthorizationHeader(req: {
  headers?: Request['headers'];
}): string | undefined {
  const raw = req.headers?.authorization;
  if (typeof raw === 'string') {
    return raw;
  }
  if (Array.isArray(raw) && typeof raw[0] === 'string') {
    return raw[0];
  }
  return undefined;
}

function parsePolicyRulesJson(raw: unknown): unknown[] {
  if (Array.isArray(raw)) {
    return raw;
  }
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function toMatchingPolicyRule(
  rawRule: unknown,
  targetTable: string,
  targetAction: TableAction,
): PolicyRule | null {
  if (typeof rawRule !== 'object' || rawRule === null || Array.isArray(rawRule)) {
    return null;
  }

  const candidate = rawRule as Record<string, unknown>;
  const ruleTable = candidate.table;
  const ruleAction = candidate.action;

  if (typeof ruleTable !== 'string' || (ruleTable !== targetTable && ruleTable !== '*')) {
    return null;
  }

  if (ruleTable === '*' && targetTable.toLowerCase().startsWith('system_')) {
    return null;
  }

  if (
    typeof ruleAction !== 'string' ||
    (ruleAction !== targetAction && ruleAction !== '*')
  ) {
    return null;
  }

  let fields: '*' | string[];
  if (candidate.fields === '*') {
    fields = '*';
  } else if (Array.isArray(candidate.fields)) {
    fields = candidate.fields.filter(
      (item): item is string => typeof item === 'string' && item.length > 0,
    );
  } else {
    return null;
  }

  if (Array.isArray(fields) && fields.length === 0) {
    return null;
  }

  if (
    candidate.rowFilter !== undefined &&
    candidate.rowFilter !== null &&
    !isRuleFilterValue(candidate.rowFilter)
  ) {
    return null;
  }

  if (
    candidate.checkFilter !== undefined &&
    candidate.checkFilter !== null &&
    !isRuleFilterValue(candidate.checkFilter)
  ) {
    return null;
  }

  const rowFilter = isRuleFilterValue(candidate.rowFilter)
    ? candidate.rowFilter
    : undefined;
  const explicitCheckFilter = isRuleFilterValue(candidate.checkFilter)
    ? candidate.checkFilter
    : undefined;
  const checkFilter =
    ruleAction === '*' &&
    targetAction === 'create' &&
    candidate.checkFilter === undefined &&
    rowFilter !== undefined
      ? rowFilter
      : explicitCheckFilter;

  return {
    table: targetTable,
    action: targetAction,
    fields,
    ...(rowFilter !== undefined ? { rowFilter } : {}),
    ...(checkFilter !== undefined ? { checkFilter } : {}),
  };
}

function isRuleFilterValue(value: unknown): value is Record<string, unknown> | null {
  if (value === null) {
    return true;
  }
  return typeof value === 'object' && !Array.isArray(value);
}

export function createJwtAuthResolver(
  dbClient: DatabaseClient,
  config: Pick<ServerConfig, 'databaseSchema' | 'jwtSecret'>,
): AuthResolver {
  const schema = config.databaseSchema;
  const jwtSecret = config.jwtSecret;

  return {
    async resolveActor(req: Request): Promise<RequestActor> {
      const authHeader = extractAuthorizationHeader(req);
      if (!authHeader || authHeader.trim().length === 0) {
        return createAnonymousActor();
      }

      const match = BEARER_HEADER_PATTERN.exec(authHeader.trim());
      const token = match?.[1];
      if (!token) {
        throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
      }

      if (token.startsWith(API_TOKEN_PREFIX)) {
        if (token.length < MIN_API_TOKEN_LENGTH || token.length > MAX_API_TOKEN_LENGTH) {
          throw new AppError('UNAUTHORIZED', 'Invalid, expired, or revoked API token');
        }

        const tokenHash = sha256Hex(token);
        const matchedActor = await dbClient.withTimeout(async (trx) => {
          const lookup = await sql<ApiTokenActorLookupRow>`
            SELECT
              u.id,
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

          const actorRow = lookup.rows[0];
          if (!actorRow) {
            return undefined;
          }

          if (actorRow.needs_touch) {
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

          return actorRow;
        });

        if (!matchedActor) {
          throw new AppError('UNAUTHORIZED', 'Invalid, expired, or revoked API token');
        }

        return {
          userId: matchedActor.id,
          isAdmin: matchedActor.is_admin,
          roleIds: [],
          userKind: matchedActor.kind,
        };
      }

      // Signature and expiry verified strictly in memory with zero DB lookup.
      const verified = verifyAccessToken(token, jwtSecret);
      if (!isUuid(verified.userId)) {
        throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
      }

      const result = await dbClient.withTimeout(async (trx) => {
        return sql<ActorLookupRow>`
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

      const user = result.rows[0];
      if (!user || user.status !== 'active') {
        throw new AppError('UNAUTHORIZED', 'Invalid or expired access token');
      }

      return {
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
      };
    },
  };
}

export function createDatabasePolicyProvider(
  dbClient: DatabaseClient,
  schemaOrOptions: string | DatabasePolicyProviderOptions = 'public',
): DatabasePolicyProvider {
  const schema =
    typeof schemaOrOptions === 'string'
      ? schemaOrOptions
      : (schemaOrOptions.schemaName ?? schemaOrOptions.databaseSchema ?? 'public');
  const jwtSecret =
    typeof schemaOrOptions === 'string'
      ? (process.env.JWT_SECRET ?? DEFAULT_JWT_SECRET)
      : (schemaOrOptions.jwtSecret ?? process.env.JWT_SECRET ?? DEFAULT_JWT_SECRET);

  const authResolver = createJwtAuthResolver(dbClient, {
    databaseSchema: schema,
    jwtSecret,
  });

  return {
    resolveActor(req: Request) {
      return authResolver.resolveActor(req);
    },

    async getRulesForActor(
      actor: RequestActor,
      table: string,
      action: TableAction,
      executor?: KyselyExecutor,
    ): Promise<PolicyRule[]> {
      if (INTERNAL_SYSTEM_TABLES.has(table.toLowerCase())) {
        return [];
      }

      const runQuery = <T>(fn: (exec: KyselyExecutor) => Promise<T>): Promise<T> =>
        executor ? fn(executor) : dbClient.withTimeout((trx) => fn(trx));

      let rows: PolicyRulesRow[];

      if (!actor.userId) {
        const publicPolicies = await runQuery((exec) => {
          return sql<PolicyRulesRow>`
            SELECT DISTINCT p.id, p.rules
            FROM ${sql.id(schema, 'system_roles')} r
            INNER JOIN ${sql.id(schema, 'system_role_policies')} rp
              ON rp.role_id = r.id
            INNER JOIN ${sql.id(schema, 'system_policies')} p
              ON p.id = rp.policy_id
            WHERE r.name = 'public'
          `.execute(exec);
        });
        rows = publicPolicies.rows;
      } else {
        if (!isUuid(actor.userId)) {
          return [];
        }

        const userPolicies = await runQuery((exec) => {
          return sql<PolicyRulesRow>`
            SELECT DISTINCT p.id, p.rules
            FROM ${sql.id(schema, 'system_users')} u
            INNER JOIN (
              SELECT ur.user_id, rp.policy_id
              FROM ${sql.id(schema, 'system_user_roles')} ur
              INNER JOIN ${sql.id(schema, 'system_role_policies')} rp
                ON rp.role_id = ur.role_id
              UNION
              SELECT up.user_id, up.policy_id
              FROM ${sql.id(schema, 'system_user_policies')} up
              UNION
              SELECT ${actor.userId}::uuid AS user_id, rp.policy_id
              FROM ${sql.id(schema, 'system_roles')} r
              INNER JOIN ${sql.id(schema, 'system_role_policies')} rp
                ON rp.role_id = r.id
              WHERE r.name = 'public'
            ) grants ON grants.user_id = u.id
            INNER JOIN ${sql.id(schema, 'system_policies')} p
              ON p.id = grants.policy_id
            WHERE u.id = ${actor.userId}::uuid
              AND u.status = 'active'
          `.execute(exec);
        });
        rows = userPolicies.rows;
      }

      const matchedRules: PolicyRule[] = [];
      for (const row of rows) {
        const rawEntries = parsePolicyRulesJson(row.rules);
        for (const entry of rawEntries) {
          const mapped = toMatchingPolicyRule(entry, table, action);
          if (mapped) {
            matchedRules.push(mapped);
          }
        }
      }

      return matchedRules;
    },

    async canPerformSystemAction(
      actor: RequestActor,
      action: SystemAction,
      executor?: KyselyExecutor,
    ): Promise<boolean> {
      if (action === 'health' || action === 'openapi') {
        return true;
      }

      if (actor.isAdmin) {
        return true;
      }

      if (action === 'schema:refresh' || action === 'schema:manage') {
        return false;
      }

      const actionName: string = action;
      if (actionName !== 'batch') {
        return false;
      }

      const runQuery = <T>(fn: (exec: KyselyExecutor) => Promise<T>): Promise<T> =>
        executor ? fn(executor) : dbClient.withTimeout((trx) => fn(trx));

      if (actor.userId) {
        if (!isUuid(actor.userId)) {
          return false;
        }
        const activeCheck = await runQuery((exec) => {
          return sql<{ id: string }>`
            SELECT id
            FROM ${sql.id(schema, 'system_users')}
            WHERE id = ${actor.userId}::uuid
              AND status = 'active'
            LIMIT 1
          `.execute(exec);
        });
        return activeCheck.rows.length > 0;
      }

      const publicRoleCheck = await runQuery((exec) => {
        return sql<{ id: string }>`
          SELECT r.id
          FROM ${sql.id(schema, 'system_roles')} r
          INNER JOIN ${sql.id(schema, 'system_role_policies')} rp
            ON rp.role_id = r.id
          WHERE r.name = 'public'
          LIMIT 1
        `.execute(exec);
      });
      return publicRoleCheck.rows.length > 0;
    },
  };
}
