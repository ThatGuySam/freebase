import {
  INTERNAL_SYSTEM_TABLES,
  isWriteOnlyColumn,
  type AccessGate,
} from '../access/access-gate.js';
import type { RequestActor } from '../auth/request-actor.js';
import type {
  ColumnSchema,
  SchemaRegistry,
  TableSchema,
} from '../schema/schema-types.js';

export type OpenApiDocument = Record<string, unknown>;

export interface OpenApiActionPermission {
  allowed: boolean;
  allowedFields: ReadonlySet<string> | '*';
}

export interface OpenApiTablePermissions {
  read: OpenApiActionPermission;
  create: OpenApiActionPermission;
  update: OpenApiActionPermission;
  delete: OpenApiActionPermission;
}

export interface OpenApiPermissionsSnapshot {
  canRefreshSchema: boolean;
  canBatch: boolean;
  tables: ReadonlyMap<string, OpenApiTablePermissions>;
}

export interface OpenApiGeneratorOptions {
  title?: string;
  version?: string;
  description?: string;
  enableSystemTables?: boolean;
  permissions?: OpenApiPermissionsSnapshot;
}

const EMPTY_FIELD_SET: ReadonlySet<string> = new Set<string>();

const DENIED_ACTION_PERMISSION: OpenApiActionPermission = {
  allowed: false,
  allowedFields: EMPTY_FIELD_SET,
};

const RESERVED_PLATFORM_PATHS: ReadonlySet<string> = new Set([
  '/system/health',
  '/system/openapi.json',
  '/system/schema/refresh',
  '/system/batch',
  '/system/login',
  '/system/refresh',
  '/system/logout',
  '/system/password-reset/request',
  '/system/password-reset/confirm',
]);

/**
 * Resolves caller-specific table, column, and system-action permissions from `AccessGate`
 * and produces a filtered OpenAPI 3.1.0 specification document for `actor`.
 */
export async function generateScopedOpenApiDocument(
  schemaRegistry: SchemaRegistry,
  accessGate: AccessGate,
  actor: RequestActor,
  options?: Omit<OpenApiGeneratorOptions, 'permissions'>,
): Promise<OpenApiDocument> {
  const includeSystemTables = options?.enableSystemTables !== false;
  const [canRefreshSchema, canBatch] = await Promise.all([
    accessGate.authorizeSystemAction(actor, 'schema:refresh'),
    accessGate.authorizeSystemAction(actor, 'batch'),
  ]);

  const tables = new Map<string, OpenApiTablePermissions>();

  for (const table of schemaRegistry.tables.values()) {
    if (
      table.isInternal ||
      INTERNAL_SYSTEM_TABLES.has(table.name) ||
      (!includeSystemTables && table.isSystem)
    ) {
      continue;
    }

    if (table.isView) {
      const read = await accessGate.authorizeTableAction(actor, table.name, 'read');
      tables.set(table.name, {
        read,
        create: DENIED_ACTION_PERMISSION,
        update: DENIED_ACTION_PERMISSION,
        delete: DENIED_ACTION_PERMISSION,
      });
    } else {
      const [read, create, update, remove] = await Promise.all([
        accessGate.authorizeTableAction(actor, table.name, 'read'),
        accessGate.authorizeTableAction(actor, table.name, 'create'),
        accessGate.authorizeTableAction(actor, table.name, 'update'),
        accessGate.authorizeTableAction(actor, table.name, 'delete'),
      ]);
      tables.set(table.name, {
        read,
        create,
        update,
        delete: remove,
      });
    }
  }

  return generateOpenApiDocument(schemaRegistry, {
    ...options,
    permissions: {
      canRefreshSchema,
      canBatch,
      tables,
    },
  });
}

/**
 * Generates a live OpenAPI 3.1.0 specification document from the introspected `SchemaRegistry`.
 * When `options.permissions` is supplied, conceals tables, operations, columns, and system routes
 * that the caller is not permitted to access.
 */
export function generateOpenApiDocument(
  schemaRegistry: SchemaRegistry,
  options?: OpenApiGeneratorOptions,
): OpenApiDocument {
  const schemas: Record<string, unknown> = buildPlatformComponentSchemas();
  const includeSystemTables = options?.enableSystemTables !== false;
  const permissions = options?.permissions;
  const platformPaths = buildPlatformPaths(includeSystemTables, permissions);
  const paths: Record<string, unknown> = {};

  const exposedTables = Array.from(schemaRegistry.tables.values())
    .filter(
      (table) =>
        !table.isInternal &&
        !INTERNAL_SYSTEM_TABLES.has(table.name) &&
        (includeSystemTables || !table.isSystem),
    )
    .sort((a, b) => a.routePath.localeCompare(b.routePath));

  const usedNames = new Set<string>(Object.keys(schemas));

  for (const table of exposedTables) {
    if (RESERVED_PLATFORM_PATHS.has(table.routePath)) {
      continue;
    }

    const tablePerms = permissions?.tables.get(table.name);
    const canRead = permissions ? tablePerms?.read.allowed === true : true;
    const canCreate =
      !table.isView && (permissions ? tablePerms?.create.allowed === true : true);
    const canUpdate =
      !table.isView && (permissions ? tablePerms?.update.allowed === true : true);
    const canDelete =
      !table.isView && (permissions ? tablePerms?.delete.allowed === true : true);

    if (!canRead && !canCreate && !canUpdate && !canDelete) {
      continue;
    }

    const baseName = allocateUniqueBaseName(toPascalCase(table.name), usedNames);
    const rowSchemaName = `${baseName}Row`;
    const writeSchemaName = `${baseName}WriteInput`;

    const readAllowedFields: ReadonlySet<string> | '*' = permissions
      ? (tablePerms?.read.allowedFields ?? EMPTY_FIELD_SET)
      : '*';

    usedNames.add(rowSchemaName);
    schemas[rowSchemaName] = buildTableRowSchema(table, canRead, readAllowedFields);

    if (canCreate || canUpdate) {
      const writeAllowedFields = resolveWriteAllowedFields(
        permissions,
        tablePerms,
        canCreate,
        canUpdate,
      );
      usedNames.add(writeSchemaName);
      schemas[writeSchemaName] = buildTableWriteInputSchema(table, writeAllowedFields);
    }

    const collectionPathItem = buildCollectionPathItem(
      table,
      rowSchemaName,
      writeSchemaName,
      {
        canRead,
        canCreate,
        canDelete,
      },
    );
    if (Object.keys(collectionPathItem).length > 0) {
      paths[table.routePath] = collectionPathItem;
    }

    if (table.primaryKey.length === 1) {
      const singleRecordPath = `${table.routePath}/{id}`;
      if (!RESERVED_PLATFORM_PATHS.has(singleRecordPath)) {
        const singleRecordPathItem = buildSingleRecordPathItem(
          table,
          rowSchemaName,
          writeSchemaName,
          {
            canRead,
            canUpdate,
            canDelete,
          },
        );
        if (Object.keys(singleRecordPathItem).length > 0) {
          paths[singleRecordPath] = singleRecordPathItem;
        }
      }
    }
  }

  Object.assign(paths, platformPaths);

  return {
    openapi: '3.1.0',
    info: {
      title: options?.title ?? 'Backend-in-a-Box API',
      version: options?.version ?? '0.1.0',
      description:
        options?.description ??
        `Auto-generated OpenAPI 3.1.0 specification for PostgreSQL schema "${schemaRegistry.schemaName}"`,
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
      schemas,
    },
    security: [{ bearerAuth: [] }, {}],
    paths,
  };
}

function resolveWriteAllowedFields(
  permissions: OpenApiPermissionsSnapshot | undefined,
  tablePerms: OpenApiTablePermissions | undefined,
  canCreate: boolean,
  canUpdate: boolean,
): ReadonlySet<string> | '*' {
  if (!permissions) {
    return '*';
  }

  const createFields = canCreate ? tablePerms?.create.allowedFields : undefined;
  const updateFields = canUpdate ? tablePerms?.update.allowedFields : undefined;

  if (createFields === '*' || updateFields === '*') {
    return '*';
  }

  const merged = new Set<string>();
  if (createFields) {
    for (const field of createFields) {
      merged.add(field);
    }
  }
  if (updateFields) {
    for (const field of updateFields) {
      merged.add(field);
    }
  }
  return merged;
}

function buildTableRowSchema(
  table: TableSchema,
  canRead: boolean,
  allowedFields: ReadonlySet<string> | '*',
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  if (canRead) {
    for (const [colName, colSchema] of table.columns.entries()) {
      if (isWriteOnlyColumn(table.name, colName)) {
        continue;
      }
      if (allowedFields !== '*' && !allowedFields.has(colName)) {
        continue;
      }
      properties[colName] = buildColumnJsonSchema(colSchema);
      required.push(colName);
    }
  }

  return {
    type: 'object',
    description: table.isView
      ? `Read-only view "${table.name}" record`
      : `Table "${table.name}" record`,
    properties,
    required,
    additionalProperties: true,
  };
}

function buildTableWriteInputSchema(
  table: TableSchema,
  allowedFields: ReadonlySet<string> | '*',
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};

  for (const [colName, colSchema] of table.columns.entries()) {
    if (allowedFields !== '*' && !allowedFields.has(colName)) {
      continue;
    }
    properties[colName] = buildColumnJsonSchema(colSchema);
  }

  if (
    table.name === 'system_users' &&
    (allowedFields === '*' ||
      allowedFields.has('password') ||
      allowedFields.has('password_hash'))
  ) {
    properties.password = {
      type: ['string', 'null'],
      minLength: 8,
      maxLength: 256,
      description: 'Plaintext password hashed server-side before saving',
    };
  }

  return {
    type: 'object',
    description: `Write payload for table "${table.name}"`,
    properties,
    additionalProperties: false,
  };
}

function buildColumnJsonSchema(column: ColumnSchema): Record<string, unknown> {
  const baseType = column.isLargeInteger ? 'string' : column.jsonType;
  const schema: Record<string, unknown> = {
    type: column.isNullable ? [baseType, 'null'] : baseType,
  };

  const format = inferColumnFormat(column);
  if (format) {
    schema.format = format;
  }

  if (column.isEnum && column.enumValues && column.enumValues.length > 0) {
    schema.enum = column.isNullable
      ? [...column.enumValues, null]
      : [...column.enumValues];
  }

  if (baseType === 'array') {
    schema.items = inferArrayItemsSchema(column);
  }

  if (column.isLargeInteger) {
    schema.description =
      '64-bit integer (int8) serialized as string to preserve precision';
  }

  return schema;
}

function inferColumnFormat(column: ColumnSchema): string | undefined {
  const udt = column.udtName.toLowerCase();
  const dt = column.dataType.toLowerCase();

  if (udt === 'timestamptz' || udt === 'timestamp' || dt.startsWith('timestamp')) {
    return 'date-time';
  }

  if (udt === 'date' || dt === 'date') {
    return 'date';
  }

  if (udt === 'time' || udt === 'timetz' || dt.startsWith('time')) {
    return 'time';
  }

  if (udt === 'uuid' || dt === 'uuid') {
    return 'uuid';
  }

  return undefined;
}

function inferArrayItemsSchema(column: ColumnSchema): Record<string, unknown> {
  switch (column.udtName.toLowerCase()) {
    case '_int8':
    case '_numeric':
      return {
        type: 'string',
        description: '64-bit integer (int8) serialized as string',
      };
    case '_int4':
    case '_int2':
      return { type: 'integer' };
    case '_float4':
    case '_float8':
      return { type: 'number' };
    case '_bool':
      return { type: 'boolean' };
    case '_uuid':
      return { type: 'string', format: 'uuid' };
    case '_timestamptz':
    case '_timestamp':
      return { type: 'string', format: 'date-time' };
    case '_text':
    case '_varchar':
    case '_bpchar':
      return { type: 'string' };
    default:
      return {};
  }
}

interface CollectionOperationFlags {
  canRead: boolean;
  canCreate: boolean;
  canDelete: boolean;
}

function buildCollectionPathItem(
  table: TableSchema,
  rowSchemaName: string,
  writeSchemaName: string,
  ops: CollectionOperationFlags,
): Record<string, unknown> {
  const tag = table.isSystem ? 'System Tables' : 'Tables';
  const rowRef = { $ref: `#/components/schemas/${rowSchemaName}` };
  const pathItem: Record<string, unknown> = {};

  if (ops.canRead) {
    pathItem.get = {
      tags: [tag],
      summary: `List ${table.name} records`,
      parameters: buildCollectionQueryParameters(),
      responses: {
        '200': {
          description: `List of ${table.name} records`,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['data'],
                properties: {
                  data: {
                    type: 'array',
                    items: rowRef,
                  },
                  meta: {
                    $ref: '#/components/schemas/PaginationMeta',
                  },
                },
              },
            },
          },
        },
        '400': errorResponseRef('Invalid query parameters'),
        '404': errorResponseRef('Table not found or access denied'),
      },
    };
  }

  if (ops.canCreate) {
    pathItem.post = {
      tags: [tag],
      summary: `Create a ${table.name} record`,
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              $ref: `#/components/schemas/${writeSchemaName}`,
            },
          },
        },
      },
      responses: {
        '201': {
          description: `Created ${table.name} record`,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['data'],
                properties: {
                  data: rowRef,
                },
              },
            },
          },
        },
        '400': errorResponseRef('Unknown field or malformed payload'),
        '404': errorResponseRef('Table not found or access denied'),
        '409': errorResponseRef('Unique constraint conflict'),
        '422': errorResponseRef('Validation or policy check failure'),
      },
    };
  }

  if (ops.canDelete) {
    pathItem.delete = {
      tags: [tag],
      summary: `Delete ${table.name} records matching filter`,
      parameters: [
        {
          name: 'filter',
          in: 'query',
          required: true,
          description: 'Non-empty JSON-encoded filter selecting rows to delete',
          schema: { type: 'string' },
        },
      ],
      responses: {
        '200': {
          description: `Deleted ${table.name} records`,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['data', 'meta'],
                properties: {
                  data: {
                    type: 'array',
                    items: rowRef,
                  },
                  meta: {
                    type: 'object',
                    required: ['deleted_count'],
                    properties: {
                      deleted_count: { type: 'integer' },
                    },
                  },
                },
              },
            },
          },
        },
        '400': errorResponseRef('Missing or invalid filter query parameter'),
        '404': errorResponseRef('Table not found or access denied'),
        '422': errorResponseRef('Record is still referenced by foreign key'),
      },
    };
  }

  return pathItem;
}

interface SingleRecordOperationFlags {
  canRead: boolean;
  canUpdate: boolean;
  canDelete: boolean;
}

function buildSingleRecordPathItem(
  table: TableSchema,
  rowSchemaName: string,
  writeSchemaName: string,
  ops: SingleRecordOperationFlags,
): Record<string, unknown> {
  const tag = table.isSystem ? 'System Tables' : 'Tables';
  const pkName = table.primaryKey[0] ?? 'id';
  const rowRef = { $ref: `#/components/schemas/${rowSchemaName}` };
  const idParameter = {
    name: 'id',
    in: 'path',
    required: true,
    description: `Primary key (${pkName}) of the ${table.name} record`,
    schema: { type: 'string' },
  };

  const singleDataResponse = (description: string) => ({
    description,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          required: ['data'],
          properties: {
            data: rowRef,
          },
        },
      },
    },
  });

  const pathItem: Record<string, unknown> = {};

  if (ops.canRead) {
    pathItem.get = {
      tags: [tag],
      summary: `Get a single ${table.name} record by ID`,
      parameters: [
        idParameter,
        {
          name: 'fields',
          in: 'query',
          required: false,
          description: 'Comma-separated list of fields and nested relation paths',
          schema: { type: 'string' },
        },
        {
          name: 'deep',
          in: 'query',
          required: false,
          description: 'JSON object configuring nested relation options',
          schema: { type: 'string' },
        },
      ],
      responses: {
        '200': singleDataResponse(`${table.name} record`),
        '400': errorResponseRef('Invalid query parameters'),
        '404': errorResponseRef('Record not found or access denied'),
      },
    };
  }

  if (ops.canUpdate) {
    pathItem.patch = {
      tags: [tag],
      summary: `Update a ${table.name} record by ID`,
      parameters: [idParameter],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              $ref: `#/components/schemas/${writeSchemaName}`,
            },
          },
        },
      },
      responses: {
        '200': singleDataResponse(`Updated ${table.name} record`),
        '400': errorResponseRef('Unknown field or empty update payload'),
        '404': errorResponseRef('Record not found or access denied'),
        '409': errorResponseRef('Unique constraint conflict'),
        '422': errorResponseRef('Validation or policy check failure'),
      },
    };
  }

  if (ops.canDelete) {
    pathItem.delete = {
      tags: [tag],
      summary: `Delete a ${table.name} record by ID`,
      parameters: [idParameter],
      responses: {
        '200': singleDataResponse(`Deleted ${table.name} record`),
        '404': errorResponseRef('Record not found or access denied'),
        '422': errorResponseRef('Record is still referenced by foreign key'),
      },
    };
  }

  return pathItem;
}

function buildCollectionQueryParameters(): Array<Record<string, unknown>> {
  return [
    {
      name: 'fields',
      in: 'query',
      required: false,
      description:
        'Comma-separated scalar fields and nested relation paths (e.g. id,title,author.name)',
      schema: { type: 'string' },
    },
    {
      name: 'filter',
      in: 'query',
      required: false,
      description:
        'JSON-encoded filter expression (e.g. {"status":{"_equals":"published"}})',
      schema: { type: 'string' },
    },
    {
      name: 'sort',
      in: 'query',
      required: false,
      description: 'Comma-separated sort fields; prefix with "-" for DESC',
      schema: { type: 'string' },
    },
    {
      name: 'limit',
      in: 'query',
      required: false,
      description: 'Maximum number of rows to return',
      schema: { type: 'integer', minimum: 0 },
    },
    {
      name: 'offset',
      in: 'query',
      required: false,
      description: 'Row offset for offset pagination',
      schema: { type: 'integer', minimum: 0 },
    },
    {
      name: 'after',
      in: 'query',
      required: false,
      description: 'Signed cursor bookmark from meta.next_cursor',
      schema: { type: 'string' },
    },
    {
      name: 'deep',
      in: 'query',
      required: false,
      description: 'JSON-encoded per-relation query options (_filter, _sort, _limit)',
      schema: { type: 'string' },
    },
    {
      name: 'meta',
      in: 'query',
      required: false,
      description: 'Comma-separated metadata flags (total_count, cursor)',
      schema: { type: 'string' },
    },
    {
      name: 'aggregate',
      in: 'query',
      required: false,
      description: 'JSON-encoded aggregate specification (count, sum, avg, min, max)',
      schema: { type: 'string' },
    },
    {
      name: 'groupBy',
      in: 'query',
      required: false,
      description: 'Comma-separated fields for grouped aggregations',
      schema: { type: 'string' },
    },
  ];
}

function buildPlatformComponentSchemas(): Record<string, unknown> {
  return {
    ApiError: {
      type: 'object',
      required: ['error'],
      properties: {
        error: {
          type: 'object',
          required: ['code', 'message'],
          properties: {
            code: { type: 'string' },
            message: { type: 'string' },
            details: {
              type: 'object',
              additionalProperties: true,
            },
          },
        },
      },
    },
    PaginationMeta: {
      type: 'object',
      properties: {
        total_count: { type: 'integer' },
        next_cursor: { type: ['string', 'null'] },
      },
    },
    BatchOperationInput: {
      type: 'object',
      required: ['action', 'table'],
      properties: {
        action: {
          type: 'string',
          enum: ['create', 'update', 'delete'],
        },
        table: { type: 'string' },
        id: {
          oneOf: [
            { type: 'string' },
            { type: 'integer' },
            {
              type: 'object',
              required: ['$ref'],
              properties: { $ref: { type: 'string' } },
              additionalProperties: false,
            },
          ],
        },
        filter: {
          type: 'object',
          additionalProperties: true,
        },
        data: {
          type: 'object',
          additionalProperties: true,
        },
      },
    },
    BatchWriteRequest: {
      type: 'object',
      required: ['operations'],
      properties: {
        operations: {
          type: 'array',
          minItems: 1,
          items: { $ref: '#/components/schemas/BatchOperationInput' },
        },
      },
    },
    BatchWriteResponse: {
      type: 'object',
      required: ['data'],
      properties: {
        data: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: true,
          },
        },
      },
    },
  };
}

function buildPlatformPaths(
  includeSystemTables: boolean,
  permissions?: OpenApiPermissionsSnapshot,
): Record<string, unknown> {
  const paths: Record<string, unknown> = {
    '/system/health': {
      get: {
        tags: ['Platform'],
        summary: 'Database and server health check',
        responses: {
          '200': {
            description: 'Server and database are healthy',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['data'],
                  properties: {
                    data: {
                      type: 'object',
                      required: ['status', 'database', 'timestamp'],
                      properties: {
                        status: { type: 'string', enum: ['ok'] },
                        database: { type: 'string', enum: ['connected'] },
                        timestamp: { type: 'string', format: 'date-time' },
                      },
                      additionalProperties: false,
                    },
                  },
                  additionalProperties: false,
                },
              },
            },
          },
          '503': errorResponseRef('Database unavailable'),
        },
      },
    },
    '/system/openapi.json': {
      get: {
        tags: ['Platform'],
        summary: 'Live OpenAPI 3.1.0 specification',
        responses: {
          '200': {
            description: 'OpenAPI 3.1.0 JSON document',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  additionalProperties: true,
                },
              },
            },
          },
          '404': errorResponseRef('Access denied'),
        },
      },
    },
  };

  if (!permissions || permissions.canRefreshSchema) {
    paths['/system/schema/refresh'] = {
      post: {
        tags: ['Platform'],
        summary: 'Re-introspect PostgreSQL schema and refresh routes/OpenAPI',
        responses: {
          '200': {
            description: 'Schema refreshed successfully',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  additionalProperties: true,
                },
              },
            },
          },
          '404': errorResponseRef('Access denied'),
        },
      },
    };
  }

  if (!permissions || permissions.canBatch) {
    paths['/system/batch'] = {
      post: {
        tags: ['Platform'],
        summary:
          'Execute multiple writes atomically in one transaction with step output references',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                $ref: '#/components/schemas/BatchWriteRequest',
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'All batch operations committed',
            content: {
              'application/json': {
                schema: {
                  $ref: '#/components/schemas/BatchWriteResponse',
                },
              },
            },
          },
          '400': errorResponseRef('Invalid batch payload or step reference'),
          '404': errorResponseRef('Access denied or target not found'),
          '409': errorResponseRef('Unique constraint conflict'),
          '422': errorResponseRef('Validation or policy check failure'),
        },
      },
    };
  }

  if (includeSystemTables) {
    paths['/system/login'] = {
      post: {
        tags: ['Auth'],
        summary: 'Authenticate with email and password',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  provider: { type: 'string' },
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string' },
                },
                additionalProperties: false,
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Access and refresh token pair',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  additionalProperties: true,
                },
              },
            },
          },
          '401': errorResponseRef('Invalid credentials'),
        },
      },
    };

    paths['/system/refresh'] = {
      post: {
        tags: ['Auth'],
        summary: 'Rotate refresh token and issue a new access token',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['refresh_token'],
                properties: {
                  refresh_token: { type: 'string' },
                },
                additionalProperties: false,
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Refreshed token pair',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  additionalProperties: true,
                },
              },
            },
          },
          '401': errorResponseRef('Invalid or expired refresh token'),
        },
      },
    };

    paths['/system/logout'] = {
      post: {
        tags: ['Auth'],
        summary: 'Revoke refresh token session',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['refresh_token'],
                properties: {
                  refresh_token: { type: 'string' },
                },
                additionalProperties: false,
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Session revoked',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  additionalProperties: true,
                },
              },
            },
          },
        },
      },
    };

    paths['/system/password-reset/request'] = {
      post: {
        tags: ['Auth'],
        summary: 'Request a password reset link by email',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email'],
                properties: {
                  email: { type: 'string', format: 'email' },
                },
                additionalProperties: false,
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Password reset request accepted',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  additionalProperties: true,
                },
              },
            },
          },
        },
      },
    };

    paths['/system/password-reset/confirm'] = {
      post: {
        tags: ['Auth'],
        summary: 'Reset password using a valid reset token',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['token', 'new_password'],
                properties: {
                  token: { type: 'string' },
                  new_password: { type: 'string' },
                },
                additionalProperties: false,
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Password updated successfully',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  additionalProperties: true,
                },
              },
            },
          },
          '400': errorResponseRef('Invalid or expired reset token'),
          '422': errorResponseRef('Password validation error'),
        },
      },
    };
  }

  return paths;
}

function errorResponseRef(description: string): Record<string, unknown> {
  return {
    description,
    content: {
      'application/json': {
        schema: {
          $ref: '#/components/schemas/ApiError',
        },
      },
    },
  };
}

function toPascalCase(identifier: string): string {
  const parts = identifier.split(/[^a-zA-Z0-9]+/).filter((segment) => segment.length > 0);

  if (parts.length === 0) {
    return 'Table';
  }

  const joined = parts
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');

  return /^[0-9]/.test(joined) ? `T${joined}` : joined;
}

function allocateUniqueBaseName(
  candidate: string,
  usedNames: ReadonlySet<string>,
): string {
  if (!usedNames.has(`${candidate}Row`) && !usedNames.has(`${candidate}WriteInput`)) {
    return candidate;
  }

  let suffix = 2;
  while (
    usedNames.has(`${candidate}${suffix}Row`) ||
    usedNames.has(`${candidate}${suffix}WriteInput`)
  ) {
    suffix += 1;
  }
  return `${candidate}${suffix}`;
}
