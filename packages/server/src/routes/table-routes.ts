import type { Request, Response, Router } from 'express';
import { Router as createExpressRouter } from 'express';
import type { AccessGate } from '../access/access-gate.js';
import type { ServerConfig } from '../config/server-config.js';
import type { DatabaseClient } from '../db/database-types.js';
import { AppError } from '../errors/app-error.js';
import type { ServerPlugin } from '../plugins/server-plugin.js';
import {
  compileFilterToSql,
  executeAggregateQuery,
  executeGetByIdQuery,
  executeListQuery,
} from '../query-engine/index.js';
import type { SchemaRegistry, TableSchema } from '../schema/schema-types.js';
import { executeSingleWrite } from '../write-engine/index.js';

export function createDynamicTableHandlers(deps: TableRouteDependencies): TableHandlers {
  const resolveQueryParams = (req: Request) => {
    const fields = readStringOrArrayQuery(req.query.fields);
    const filter = readSingleStringQuery(req.query.filter);
    const sort = readCommaJoinedQuery(req.query.sort);
    const limit = readOptionalIntQuery(req.query.limit, 'limit');
    const offset = readOptionalIntQuery(req.query.offset, 'offset');
    const after = readSingleStringQuery(req.query.after);
    const deep = readSingleStringQuery(req.query.deep);
    const meta = readStringOrArrayQuery(req.query.meta);
    const aggregate = readSingleStringQuery(req.query.aggregate);
    const groupBy = readStringOrArrayQuery(req.query.groupBy);

    return {
      fields,
      filter,
      sort,
      limit,
      offset,
      after,
      deep,
      meta,
      aggregate,
      groupBy,
    };
  };

  return {
    async listOrAggregate(
      req: Request,
      res: Response,
      table: TableSchema,
    ): Promise<void> {
      const accessDecision = await deps.accessGate.authorizeTableAction(
        req.actor,
        table.name,
        'read',
      );
      if (!accessDecision.allowed) {
        throw new AppError('NOT_FOUND');
      }

      const params = resolveQueryParams(req);
      const schemaRegistry = deps.getSchemaRegistry();

      if (params.aggregate !== undefined) {
        const result = await deps.dbClient.withTimeout((trx) =>
          executeAggregateQuery({
            db: trx,
            schemaRegistry,
            accessGate: deps.accessGate,
            config: deps.config,
            actor: req.actor,
            table,
            accessDecision,
            aggregate: params.aggregate ?? '{}',
            groupBy: params.groupBy,
            filter: params.filter,
            limit: params.limit,
            offset: params.offset,
          }),
        );
        res.status(200).json(result);
        return;
      }

      const result = await deps.dbClient.withTimeout((trx) =>
        executeListQuery({
          db: trx,
          schemaRegistry,
          accessGate: deps.accessGate,
          config: deps.config,
          actor: req.actor,
          table,
          accessDecision,
          fields: params.fields,
          filter: params.filter,
          sort: params.sort,
          limit: params.limit,
          offset: params.offset,
          after: params.after,
          deep: params.deep,
          meta: params.meta,
        }),
      );

      res.status(200).json(result);
    },

    async getById(
      req: Request,
      res: Response,
      table: TableSchema,
      id: string,
    ): Promise<void> {
      const accessDecision = await deps.accessGate.authorizeTableAction(
        req.actor,
        table.name,
        'read',
      );
      if (!accessDecision.allowed) {
        throw new AppError('NOT_FOUND');
      }

      const fields = readStringOrArrayQuery(req.query.fields);
      const deep = readSingleStringQuery(req.query.deep);
      const schemaRegistry = deps.getSchemaRegistry();

      const record = await deps.dbClient.withTimeout((trx) =>
        executeGetByIdQuery({
          db: trx,
          schemaRegistry,
          accessGate: deps.accessGate,
          config: deps.config,
          actor: req.actor,
          table,
          accessDecision,
          id,
          fields,
          deep,
        }),
      );

      res.status(200).json({ data: record });
    },

    async create(req: Request, res: Response, table: TableSchema): Promise<void> {
      const body = ensurePlainObjectBody(req.body);
      const record = await executeSingleWrite(
        deps.dbClient,
        {
          action: 'create',
          table: table.name,
          data: body,
        },
        {
          schemaRegistry: deps.getSchemaRegistry(),
          accessGate: deps.accessGate,
          actor: req.actor,
          compileFilter: compileFilterToSql,
        },
        deps.plugins,
      );

      res.status(201).json({ data: record });
    },

    async update(
      req: Request,
      res: Response,
      table: TableSchema,
      id: string,
    ): Promise<void> {
      const body = ensurePlainObjectBody(req.body);
      const record = await executeSingleWrite(
        deps.dbClient,
        {
          action: 'update',
          table: table.name,
          id,
          data: body,
        },
        {
          schemaRegistry: deps.getSchemaRegistry(),
          accessGate: deps.accessGate,
          actor: req.actor,
          compileFilter: compileFilterToSql,
        },
        deps.plugins,
      );

      res.status(200).json({ data: record });
    },

    async remove(
      req: Request,
      res: Response,
      table: TableSchema,
      id: string,
    ): Promise<void> {
      const record = await executeSingleWrite(
        deps.dbClient,
        {
          action: 'delete',
          table: table.name,
          id,
        },
        {
          schemaRegistry: deps.getSchemaRegistry(),
          accessGate: deps.accessGate,
          actor: req.actor,
          compileFilter: compileFilterToSql,
        },
        deps.plugins,
      );

      res.status(200).json({ data: record });
    },
  };
}

export function createUserTableRouter(
  deps: TableRouteDependencies,
  handlers: TableHandlers,
): Router {
  const router = createExpressRouter();

  const resolveUserTable = (slug: string, method: string): TableSchema => {
    if (slug.startsWith('system_')) {
      if (method !== 'GET') {
        throw new AppError(
          'RESERVED_TABLE',
          'system_ tables are reserved by the platform and mounted under /system',
        );
      }
      throw new AppError('NOT_FOUND');
    }

    const table = deps.getSchemaRegistry().userRouteMap.get(slug);
    if (!table) {
      throw new AppError('NOT_FOUND');
    }
    return table;
  };

  router.get('/:table', async (req, res) => {
    const table = resolveUserTable(req.params.table, req.method);
    await handlers.listOrAggregate(req, res, table);
  });

  router.post('/:table', async (req, res) => {
    const table = resolveUserTable(req.params.table, req.method);
    await handlers.create(req, res, table);
  });

  router.get('/:table/:id', async (req, res) => {
    const table = resolveUserTable(req.params.table, req.method);
    await handlers.getById(req, res, table, req.params.id);
  });

  router.patch('/:table/:id', async (req, res) => {
    const table = resolveUserTable(req.params.table, req.method);
    await handlers.update(req, res, table, req.params.id);
  });

  router.delete('/:table/:id', async (req, res) => {
    const table = resolveUserTable(req.params.table, req.method);
    await handlers.remove(req, res, table, req.params.id);
  });

  return router;
}

function ensurePlainObjectBody(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError('BAD_REQUEST', 'Request body must be a JSON object');
  }
  return body as Record<string, unknown>;
}

function readSingleStringQuery(raw: unknown): string | undefined {
  if (typeof raw === 'string') {
    return raw;
  }
  if (Array.isArray(raw) && typeof raw[0] === 'string') {
    return raw[0];
  }
  return undefined;
}

function readStringOrArrayQuery(raw: unknown): string | string[] | undefined {
  if (typeof raw === 'string') {
    return raw;
  }
  if (Array.isArray(raw)) {
    const strings = raw.filter((item): item is string => typeof item === 'string');
    return strings.length > 0 ? strings : undefined;
  }
  return undefined;
}

function readCommaJoinedQuery(raw: unknown): string | undefined {
  if (typeof raw === 'string') {
    return raw;
  }
  if (Array.isArray(raw)) {
    const strings = raw.filter((item): item is string => typeof item === 'string');
    return strings.length > 0 ? strings.join(',') : undefined;
  }
  return undefined;
}

function readOptionalIntQuery(raw: unknown, paramName: string): number | undefined {
  const str = readSingleStringQuery(raw);
  if (str === undefined || str === '') {
    return undefined;
  }
  if (!/^-?\d+$/.test(str.trim())) {
    throw new AppError(
      'BAD_REQUEST',
      `Query parameter "${paramName}" must be an integer`,
    );
  }
  return Number.parseInt(str, 10);
}

export interface TableRouteDependencies {
  dbClient: DatabaseClient;
  accessGate: AccessGate;
  config: ServerConfig;
  getSchemaRegistry: () => SchemaRegistry;
  plugins: ServerPlugin[];
}

export interface TableHandlers {
  listOrAggregate: (req: Request, res: Response, table: TableSchema) => Promise<void>;
  getById: (req: Request, res: Response, table: TableSchema, id: string) => Promise<void>;
  create: (req: Request, res: Response, table: TableSchema) => Promise<void>;
  update: (req: Request, res: Response, table: TableSchema, id: string) => Promise<void>;
  remove: (req: Request, res: Response, table: TableSchema, id: string) => Promise<void>;
}
