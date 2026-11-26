import { Router as createExpressRouter, type Router } from 'express';
import type { AccessGate } from '../access/access-gate.js';
import type { RequestActor } from '../auth/request-actor.js';
import type { ServerConfig } from '../config/server-config.js';
import type { DatabaseClient } from '../db/database-types.js';
import { AppError } from '../errors/app-error.js';
import type { ServerPlugin } from '../plugins/server-plugin.js';
import { compileFilterToSql } from '../query-engine/index.js';
import type { SchemaRegistry, TableSchema } from '../schema/schema-types.js';
import type { AuthService } from '../system-access/index.js';
import { executeBatchWrites, type BatchWriteRequest } from '../write-engine/index.js';
import type { TableHandlers } from './table-routes.js';

export function createSystemRouter(deps: SystemRouteDependencies): Router {
  const router = createExpressRouter();

  router.get('/health', async (req, res) => {
    const allowed = await deps.accessGate.authorizeSystemAction(req.actor, 'health');
    if (!allowed) {
      throw new AppError('NOT_FOUND');
    }

    await deps.dbClient.ping();
    res.status(200).json({
      data: {
        status: 'ok',
        database: 'connected',
        timestamp: new Date().toISOString(),
      },
    });
  });

  router.get('/openapi.json', async (req, res) => {
    const allowed = await deps.accessGate.authorizeSystemAction(req.actor, 'openapi');
    if (!allowed) {
      throw new AppError('NOT_FOUND');
    }

    const doc = await deps.getOpenApiDocument(req.actor);
    res.status(200).json(doc);
  });

  router.post('/schema/refresh', async (req, res) => {
    const allowed = await deps.accessGate.authorizeSystemAction(
      req.actor,
      'schema:refresh',
    );
    if (!allowed) {
      throw new AppError('NOT_FOUND');
    }

    const refreshed = await deps.refreshSchema();
    res.status(200).json({
      data: {
        refreshed_at: refreshed.refreshedAt,
        table_count: refreshed.tables.size,
        warnings: refreshed.warnings,
      },
    });
  });

  router.post('/batch', async (req, res) => {
    const writeCtx = {
      schemaRegistry: deps.getSchemaRegistry(),
      accessGate: deps.accessGate,
      actor: req.actor,
      compileFilter: compileFilterToSql,
      maxNestingDepth: deps.config.maxNestingDepth,
    };
    const results = await executeBatchWrites(
      deps.dbClient,
      req.body as BatchWriteRequest,
      writeCtx,
      { plugins: deps.plugins },
    );

    res.status(200).json({ data: results });
  });

  router.post('/login', async (req, res) => {
    if (!deps.authService) {
      throw new AppError('NOT_FOUND');
    }
    const body = ensureObjectBody(req.body);
    const provider =
      typeof body.provider === 'string' && body.provider.trim().length > 0
        ? body.provider.trim()
        : 'password';
    const result = await deps.authService.login(provider, body);
    res.status(200).json({ data: result });
  });

  router.post('/refresh', async (req, res) => {
    if (!deps.authService) {
      throw new AppError('NOT_FOUND');
    }
    const body = ensureObjectBody(req.body);
    if (typeof body.refresh_token !== 'string' || body.refresh_token.length === 0) {
      throw new AppError('BAD_REQUEST', 'refresh_token is required');
    }
    const result = await deps.authService.refresh(body.refresh_token);
    res.status(200).json({ data: result });
  });

  router.post('/logout', async (req, res) => {
    if (!deps.authService) {
      throw new AppError('NOT_FOUND');
    }
    const body = ensureObjectBody(req.body);
    if (typeof body.refresh_token !== 'string' || body.refresh_token.length === 0) {
      throw new AppError('BAD_REQUEST', 'refresh_token is required');
    }
    const result = await deps.authService.logout(body.refresh_token);
    res.status(200).json({ data: result });
  });

  router.post('/password-reset/request', async (req, res) => {
    if (!deps.authService) {
      throw new AppError('NOT_FOUND');
    }
    const body = ensureObjectBody(req.body);
    if (typeof body.email !== 'string' || body.email.trim().length === 0) {
      throw new AppError('BAD_REQUEST', 'email is required');
    }
    const result = await deps.authService.requestPasswordReset(body.email);
    res.status(200).json({ data: result });
  });

  router.post('/password-reset/confirm', async (req, res) => {
    if (!deps.authService) {
      throw new AppError('NOT_FOUND');
    }
    const body = ensureObjectBody(req.body);
    if (typeof body.token !== 'string' || body.token.length === 0) {
      throw new AppError('BAD_REQUEST', 'token is required');
    }
    if (typeof body.new_password !== 'string' || body.new_password.length === 0) {
      throw new AppError('BAD_REQUEST', 'new_password is required');
    }
    const result = await deps.authService.confirmPasswordReset(
      body.token,
      body.new_password,
    );
    res.status(200).json({ data: result });
  });

  const resolveSystemTable = (slug: string): TableSchema => {
    if (!deps.config.enableSystemTables) {
      throw new AppError('NOT_FOUND');
    }
    const table = deps.getSchemaRegistry().systemRouteMap.get(slug);
    if (!table || table.isInternal) {
      throw new AppError('NOT_FOUND');
    }
    return table;
  };

  router.get('/:slug', async (req, res) => {
    const table = resolveSystemTable(req.params.slug);
    await deps.tableHandlers.listOrAggregate(req, res, table);
  });

  router.post('/:slug', async (req, res) => {
    const table = resolveSystemTable(req.params.slug);
    await deps.tableHandlers.create(req, res, table);
  });

  router.delete('/:slug', async (req, res) => {
    const table = resolveSystemTable(req.params.slug);
    await deps.tableHandlers.removeByFilter(req, res, table);
  });

  router.get('/:slug/:id', async (req, res) => {
    const table = resolveSystemTable(req.params.slug);
    await deps.tableHandlers.getById(req, res, table, req.params.id);
  });

  router.patch('/:slug/:id', async (req, res) => {
    const table = resolveSystemTable(req.params.slug);
    await deps.tableHandlers.update(req, res, table, req.params.id);
  });

  router.delete('/:slug/:id', async (req, res) => {
    const table = resolveSystemTable(req.params.slug);
    await deps.tableHandlers.remove(req, res, table, req.params.id);
  });

  return router;
}

function ensureObjectBody(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError('BAD_REQUEST', 'Request body must be a JSON object');
  }
  const proto: unknown = Object.getPrototypeOf(body);
  if (proto !== Object.prototype && proto !== null) {
    throw new AppError('BAD_REQUEST', 'Request body must be a JSON object');
  }
  return body as Record<string, unknown>;
}

export interface SystemRouteDependencies {
  dbClient: DatabaseClient;
  accessGate: AccessGate;
  config: ServerConfig;
  authService?: AuthService;
  getSchemaRegistry: () => SchemaRegistry;
  getOpenApiDocument: (
    actor: RequestActor,
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
  refreshSchema: () => Promise<SchemaRegistry>;
  tableHandlers: TableHandlers;
  plugins: ServerPlugin[];
}
