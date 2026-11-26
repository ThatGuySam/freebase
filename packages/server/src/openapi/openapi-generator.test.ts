import { describe, expect, it } from 'vitest';
import { createAccessGate } from '../access/access-gate.js';
import { createAnonymousActor, type RequestActor } from '../auth/request-actor.js';
import type {
  ColumnSchema,
  SchemaRegistry,
  TableSchema,
} from '../schema/schema-types.js';
import {
  generateOpenApiDocument,
  generateScopedOpenApiDocument,
} from './openapi-generator.js';

function createColumn(
  overrides: Partial<ColumnSchema> & Pick<ColumnSchema, 'name'>,
): ColumnSchema {
  return {
    name: overrides.name,
    dataType: overrides.dataType ?? 'text',
    udtName: overrides.udtName ?? 'text',
    jsonType: overrides.jsonType ?? 'string',
    isNullable: overrides.isNullable ?? false,
    hasDefault: overrides.hasDefault ?? false,
    isPrimaryKey: overrides.isPrimaryKey ?? false,
    isEnum: overrides.isEnum ?? false,
    enumValues: overrides.enumValues,
    isLargeInteger: overrides.isLargeInteger ?? false,
  };
}

function createTable(
  overrides: Partial<TableSchema> & Pick<TableSchema, 'name' | 'routePath' | 'routeSlug'>,
  columns: ColumnSchema[],
): TableSchema {
  return {
    name: overrides.name,
    schemaName: overrides.schemaName ?? 'public',
    routePath: overrides.routePath,
    routeSlug: overrides.routeSlug,
    isSystem: overrides.isSystem ?? false,
    isView: overrides.isView ?? false,
    isInternal: overrides.isInternal ?? false,
    primaryKey: overrides.primaryKey ?? [],
    columns: new Map(columns.map((c) => [c.name, c])),
    foreignKeys: overrides.foreignKeys ?? [],
    relations: overrides.relations ?? new Map(),
  };
}

function createFixtureRegistry(): SchemaRegistry {
  const postsTable = createTable(
    {
      name: 'posts',
      routePath: '/posts',
      routeSlug: 'posts',
      primaryKey: ['id'],
    },
    [
      createColumn({
        name: 'id',
        dataType: 'bigint',
        udtName: 'int8',
        jsonType: 'string',
        isPrimaryKey: true,
        hasDefault: true,
        isLargeInteger: true,
      }),
      createColumn({
        name: 'title',
        dataType: 'text',
        udtName: 'text',
        jsonType: 'string',
      }),
      createColumn({
        name: 'status',
        dataType: 'USER-DEFINED',
        udtName: 'post_status',
        jsonType: 'string',
        isEnum: true,
        enumValues: ['draft', 'published', 'archived'],
      }),
      createColumn({
        name: 'subtitle',
        dataType: 'text',
        udtName: 'text',
        jsonType: 'string',
        isNullable: true,
      }),
      createColumn({
        name: 'published_at',
        dataType: 'timestamp with time zone',
        udtName: 'timestamptz',
        jsonType: 'string',
        isNullable: true,
      }),
    ],
  );

  const systemUsersTable = createTable(
    {
      name: 'system_users',
      routePath: '/system/users',
      routeSlug: 'users',
      isSystem: true,
      primaryKey: ['id'],
    },
    [
      createColumn({
        name: 'id',
        dataType: 'uuid',
        udtName: 'uuid',
        jsonType: 'string',
        isPrimaryKey: true,
        hasDefault: true,
      }),
      createColumn({
        name: 'email',
        dataType: 'text',
        udtName: 'text',
        jsonType: 'string',
      }),
      createColumn({
        name: 'password_hash',
        dataType: 'text',
        udtName: 'text',
        jsonType: 'string',
        isNullable: true,
      }),
    ],
  );

  const systemUserRolesTable = createTable(
    {
      name: 'system_user_roles',
      routePath: '/system/user_roles',
      routeSlug: 'user_roles',
      isSystem: true,
      primaryKey: ['id'],
    },
    [
      createColumn({
        name: 'id',
        dataType: 'uuid',
        udtName: 'uuid',
        jsonType: 'string',
        isPrimaryKey: true,
        hasDefault: true,
      }),
      createColumn({
        name: 'user_id',
        dataType: 'uuid',
        udtName: 'uuid',
        jsonType: 'string',
      }),
      createColumn({
        name: 'role_id',
        dataType: 'uuid',
        udtName: 'uuid',
        jsonType: 'string',
      }),
    ],
  );

  const publishedPostsView = createTable(
    {
      name: 'published_posts_summary',
      routePath: '/published_posts_summary',
      routeSlug: 'published_posts_summary',
      isView: true,
      primaryKey: ['id'],
    },
    [
      createColumn({
        name: 'id',
        dataType: 'bigint',
        udtName: 'int8',
        jsonType: 'string',
        isLargeInteger: true,
      }),
      createColumn({
        name: 'title',
        dataType: 'text',
        udtName: 'text',
        jsonType: 'string',
      }),
    ],
  );

  const systemSessionsInternal = createTable(
    {
      name: 'system_sessions',
      routePath: '/system/sessions',
      routeSlug: 'sessions',
      isSystem: true,
      isInternal: true,
      primaryKey: ['id'],
    },
    [
      createColumn({
        name: 'id',
        dataType: 'uuid',
        udtName: 'uuid',
        jsonType: 'string',
        isPrimaryKey: true,
      }),
      createColumn({
        name: 'token_hash',
        dataType: 'text',
        udtName: 'text',
        jsonType: 'string',
      }),
    ],
  );

  const compositeJunctionTable = createTable(
    {
      name: 'post_tags',
      routePath: '/post_tags',
      routeSlug: 'post_tags',
      primaryKey: ['post_id', 'tag_id'],
    },
    [
      createColumn({
        name: 'post_id',
        dataType: 'bigint',
        udtName: 'int8',
        jsonType: 'string',
        isPrimaryKey: true,
        isLargeInteger: true,
      }),
      createColumn({
        name: 'tag_id',
        dataType: 'integer',
        udtName: 'int4',
        jsonType: 'integer',
        isPrimaryKey: true,
      }),
    ],
  );

  const allTables = [
    postsTable,
    systemUsersTable,
    systemUserRolesTable,
    publishedPostsView,
    systemSessionsInternal,
    compositeJunctionTable,
  ];

  return {
    schemaName: 'public',
    tables: new Map(allTables.map((t) => [t.name, t])),
    userRouteMap: new Map([
      ['posts', postsTable],
      ['published_posts_summary', publishedPostsView],
      ['post_tags', compositeJunctionTable],
    ]),
    systemRouteMap: new Map([
      ['users', systemUsersTable],
      ['user_roles', systemUserRolesTable],
    ]),
    warnings: [],
    refreshedAt: '2026-11-25T00:00:00.000Z',
  };
}

describe('generateOpenApiDocument', () => {
  it('produces an OpenAPI 3.1.0 specification with custom info and platform endpoints', () => {
    const registry = createFixtureRegistry();
    const doc = generateOpenApiDocument(registry, {
      title: 'Test BaaS API',
      version: '1.2.3',
    });

    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info).toMatchObject({
      title: 'Test BaaS API',
      version: '1.2.3',
    });

    const paths = doc.paths as Record<string, Record<string, unknown>>;
    expect(paths['/system/health']?.get).toBeDefined();
    expect(paths['/system/schema/refresh']?.post).toBeDefined();
    expect(paths['/system/batch']?.post).toBeDefined();
    expect(paths['/system/openapi.json']?.get).toBeDefined();
    expect(paths['/system/login']?.post).toBeDefined();
    expect(paths['/system/refresh']?.post).toBeDefined();
    expect(paths['/system/logout']?.post).toBeDefined();
    expect(paths['/system/password-reset/request']?.post).toBeDefined();
    expect(paths['/system/password-reset/confirm']?.post).toBeDefined();
  });

  it('generates full CRUD routes and query parameters for user tables (/posts)', () => {
    const doc = generateOpenApiDocument(createFixtureRegistry());
    const paths = doc.paths as Record<string, Record<string, unknown>>;

    const collectionPath = paths['/posts'];
    expect(collectionPath).toBeDefined();
    expect(collectionPath?.get).toBeDefined();
    expect(collectionPath?.post).toBeDefined();

    const getParams = (
      collectionPath?.get as { parameters: Array<{ name: string }> }
    ).parameters.map((p) => p.name);
    expect(getParams).toEqual([
      'fields',
      'filter',
      'sort',
      'limit',
      'offset',
      'after',
      'deep',
      'meta',
      'aggregate',
      'groupBy',
    ]);

    const itemPath = paths['/posts/{id}'];
    expect(itemPath).toBeDefined();
    expect(itemPath?.get).toBeDefined();
    expect(itemPath?.patch).toBeDefined();
    expect(itemPath?.delete).toBeDefined();

    // Composite PK tables get collection routes but no single-ID item route
    expect(paths['/post_tags']?.get).toBeDefined();
    expect(paths['/post_tags']?.post).toBeDefined();
    expect(paths['/post_tags/{id}']).toBeUndefined();
  });

  it('generates exposed system table routes (/system/user_roles)', () => {
    const doc = generateOpenApiDocument(createFixtureRegistry());
    const paths = doc.paths as Record<string, Record<string, unknown>>;

    expect(paths['/system/user_roles']?.get).toBeDefined();
    expect(paths['/system/user_roles']?.post).toBeDefined();
    expect(paths['/system/user_roles/{id}']?.get).toBeDefined();
    expect(paths['/system/user_roles/{id}']?.patch).toBeDefined();
    expect(paths['/system/user_roles/{id}']?.delete).toBeDefined();

    const schemas = (
      doc.components as { schemas: Record<string, Record<string, unknown>> }
    ).schemas;
    expect(schemas.SystemUserRolesRow).toBeDefined();
    expect(schemas.SystemUserRolesWriteInput).toBeDefined();
  });

  it('exposes only GET routes (no POST, PATCH, or DELETE) for read-only views', () => {
    const doc = generateOpenApiDocument(createFixtureRegistry());
    const paths = doc.paths as Record<string, Record<string, unknown>>;

    const viewCollection = paths['/published_posts_summary'];
    expect(viewCollection?.get).toBeDefined();
    expect(viewCollection?.post).toBeUndefined();

    const viewItem = paths['/published_posts_summary/{id}'];
    expect(viewItem?.get).toBeDefined();
    expect(viewItem?.patch).toBeUndefined();
    expect(viewItem?.delete).toBeUndefined();

    const schemas = (
      doc.components as { schemas: Record<string, Record<string, unknown>> }
    ).schemas;
    expect(schemas.PublishedPostsSummaryRow).toBeDefined();
    expect(schemas.PublishedPostsSummaryWriteInput).toBeUndefined();
  });

  it('excludes internal system tables (system_sessions) from paths and schemas', () => {
    const doc = generateOpenApiDocument(createFixtureRegistry());
    const paths = doc.paths as Record<string, unknown>;
    const schemas = (doc.components as { schemas: Record<string, unknown> }).schemas;

    expect(paths['/system/sessions']).toBeUndefined();
    expect(paths['/system/sessions/{id}']).toBeUndefined();
    expect(paths['/system_sessions']).toBeUndefined();
    expect(schemas.SystemSessionsRow).toBeUndefined();
    expect(schemas.SystemSessionsWriteInput).toBeUndefined();
  });

  it('maps enum values, nullable 3.1 types, timestamps, and int8 string descriptions accurately', () => {
    const doc = generateOpenApiDocument(createFixtureRegistry());
    const schemas = (
      doc.components as {
        schemas: Record<string, { properties: Record<string, Record<string, unknown>> }>;
      }
    ).schemas;

    const postsRow = schemas.PostsRow;
    expect(postsRow).toBeDefined();
    if (!postsRow) {
      throw new Error('Expected PostsRow schema');
    }
    const postsProps = postsRow.properties;

    // int8 / bigint serialized as string with explicit description
    expect(postsProps.id).toMatchObject({
      type: 'string',
    });
    expect(String(postsProps.id?.description)).toContain('int8');
    expect(String(postsProps.id?.description)).toContain('string');

    // Postgres ENUM values preserved
    expect(postsProps.status).toEqual({
      type: 'string',
      enum: ['draft', 'published', 'archived'],
    });

    // OpenAPI 3.1 nullable type array
    expect(postsProps.subtitle).toEqual({
      type: ['string', 'null'],
    });

    // Nullable timestamptz with ISO date-time format
    expect(postsProps.published_at).toEqual({
      type: ['string', 'null'],
      format: 'date-time',
    });
  });

  it('redacts write-only password_hash from SystemUsersRow while keeping it in SystemUsersWriteInput', () => {
    const doc = generateOpenApiDocument(createFixtureRegistry());
    const schemas = (
      doc.components as {
        schemas: Record<
          string,
          { properties: Record<string, unknown>; required?: string[] }
        >;
      }
    ).schemas;

    const rowSchema = schemas.SystemUsersRow;
    const writeSchema = schemas.SystemUsersWriteInput;

    expect(rowSchema).toBeDefined();
    expect(rowSchema?.properties.id).toBeDefined();
    expect(rowSchema?.properties.email).toBeDefined();
    expect(rowSchema?.properties.password_hash).toBeUndefined();
    expect(rowSchema?.required).not.toContain('password_hash');

    expect(writeSchema).toBeDefined();
    expect(writeSchema?.properties.password_hash).toEqual({
      type: ['string', 'null'],
    });
  });

  it('describes /system/health { data } envelope, optional /system/login provider, required /system/logout body, and enableSystemTables: false', () => {
    const registry = createFixtureRegistry();
    const doc = generateOpenApiDocument(registry);
    const paths = doc.paths as Record<string, Record<string, unknown>>;

    // 1. /system/health wraps payload inside { data: { status, database, timestamp } }
    const healthGet = paths['/system/health']?.get as {
      responses: {
        '200': {
          content: {
            'application/json': {
              schema: Record<string, unknown>;
            };
          };
        };
      };
    };
    expect(healthGet.responses['200'].content['application/json'].schema).toEqual({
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
    });

    // 2. /system/login defines optional `provider` alongside required `email` and `password`
    const loginPost = paths['/system/login']?.post as {
      requestBody: {
        required: boolean;
        content: {
          'application/json': {
            schema: {
              required: string[];
              properties: Record<string, unknown>;
            };
          };
        };
      };
    };
    const loginSchema = loginPost.requestBody.content['application/json'].schema;
    expect(loginPost.requestBody.required).toBe(true);
    expect(loginSchema.required).toEqual(['email', 'password']);
    expect(loginSchema.properties.provider).toEqual({ type: 'string' });

    // 3. /system/logout requires requestBody with `refresh_token`
    const logoutPost = paths['/system/logout']?.post as {
      requestBody: {
        required: boolean;
        content: {
          'application/json': {
            schema: {
              required: string[];
              properties: Record<string, unknown>;
            };
          };
        };
      };
    };
    const logoutSchema = logoutPost.requestBody.content['application/json'].schema;
    expect(logoutPost.requestBody.required).toBe(true);
    expect(logoutSchema.required).toEqual(['refresh_token']);
    expect(logoutSchema.properties.refresh_token).toEqual({ type: 'string' });

    // 4. enableSystemTables: false omits exposed system tables such as /system/user_roles
    const disabledSystemDoc = generateOpenApiDocument(registry, {
      enableSystemTables: false,
    });
    const disabledPaths = disabledSystemDoc.paths as Record<string, unknown>;
    const disabledSchemas = (
      disabledSystemDoc.components as { schemas: Record<string, unknown> }
    ).schemas;

    expect(disabledPaths['/system/user_roles']).toBeUndefined();
    expect(disabledPaths['/system/user_roles/{id}']).toBeUndefined();
    expect(disabledPaths['/system/users']).toBeUndefined();
    expect(disabledPaths['/system/users/{id}']).toBeUndefined();
    expect(disabledSchemas.SystemUserRolesRow).toBeUndefined();
    expect(disabledSchemas.SystemUserRolesWriteInput).toBeUndefined();
    expect(disabledPaths['/posts']).toBeDefined();
  });

  it('includes Schema Builder routes for admins/unscoped docs and omits them when canRefreshSchema is false', () => {
    const registry = createFixtureRegistry();

    // Unscoped / admin OpenAPI document includes all Schema Builder endpoints
    const adminDoc = generateOpenApiDocument(registry);
    const adminPaths = adminDoc.paths as Record<string, Record<string, unknown>>;

    expect(adminPaths['/system/schema']?.get).toBeDefined();
    expect(adminPaths['/system/schema/tables']?.post).toBeDefined();
    expect(adminPaths['/system/schema/tables/{table}']?.patch).toBeDefined();
    expect(adminPaths['/system/schema/tables/{table}']?.delete).toBeDefined();
    expect(adminPaths['/system/schema/tables/{table}/fields']?.post).toBeDefined();
    expect(
      adminPaths['/system/schema/tables/{table}/fields/{field}']?.patch,
    ).toBeDefined();
    expect(
      adminPaths['/system/schema/tables/{table}/fields/{field}']?.delete,
    ).toBeDefined();
    expect(adminPaths['/system/schema/relationships']?.post).toBeDefined();
    expect(
      adminPaths['/system/schema/relationships/{table}/{constraintName}']?.delete,
    ).toBeDefined();

    // Explicit permissions snapshot with canRefreshSchema: true exposes Schema Builder routes
    const permittedDoc = generateOpenApiDocument(registry, {
      permissions: {
        canRefreshSchema: true,
        canBatch: true,
        tables: new Map(),
      },
    });
    const permittedPaths = permittedDoc.paths as Record<string, Record<string, unknown>>;
    expect(permittedPaths['/system/schema']?.get).toBeDefined();
    expect(permittedPaths['/system/schema/tables']?.post).toBeDefined();
    expect(permittedPaths['/system/schema/relationships']?.post).toBeDefined();

    // When canRefreshSchema: false (and canManageSchema is not true), Schema Builder routes are omitted
    const restrictedDoc = generateOpenApiDocument(registry, {
      permissions: {
        canRefreshSchema: false,
        canBatch: true,
        tables: new Map(),
      },
    });
    const restrictedPaths = restrictedDoc.paths as Record<string, unknown>;

    expect(restrictedPaths['/system/schema']).toBeUndefined();
    expect(restrictedPaths['/system/schema/tables']).toBeUndefined();
    expect(restrictedPaths['/system/schema/tables/{table}']).toBeUndefined();
    expect(restrictedPaths['/system/schema/tables/{table}/fields']).toBeUndefined();
    expect(
      restrictedPaths['/system/schema/tables/{table}/fields/{field}'],
    ).toBeUndefined();
    expect(restrictedPaths['/system/schema/relationships']).toBeUndefined();
    expect(
      restrictedPaths['/system/schema/relationships/{table}/{constraintName}'],
    ).toBeUndefined();
    expect(restrictedPaths['/system/schema/refresh']).toBeUndefined();
    expect(restrictedPaths['/system/batch']).toBeDefined();
  });

  it('documents collection DELETE /post_tags (?filter=...) on composite-PK post_tags and password on SystemUsersWriteInput', () => {
    const doc = generateOpenApiDocument(createFixtureRegistry());
    const paths = doc.paths as Record<string, Record<string, unknown>>;
    const schemas = (
      doc.components as {
        schemas: Record<
          string,
          { properties: Record<string, unknown>; required?: string[] }
        >;
      }
    ).schemas;

    const postTagsCollection = paths['/post_tags'];
    expect(postTagsCollection?.delete).toBeDefined();
    expect(paths['/post_tags/{id}']).toBeUndefined();

    const deleteOp = postTagsCollection?.delete as {
      parameters: Array<{
        name: string;
        in: string;
        required: boolean;
        schema: Record<string, unknown>;
      }>;
      responses: {
        '200': {
          content: {
            'application/json': {
              schema: {
                required: string[];
                properties: {
                  meta: {
                    required: string[];
                    properties: Record<string, unknown>;
                  };
                };
              };
            };
          };
        };
      };
    };

    expect(deleteOp.parameters).toEqual([
      expect.objectContaining({
        name: 'filter',
        in: 'query',
        required: true,
        schema: { type: 'string' },
      }),
    ]);
    expect(deleteOp.responses['200'].content['application/json'].schema.required).toEqual(
      ['data', 'meta'],
    );
    expect(
      deleteOp.responses['200'].content['application/json'].schema.properties.meta,
    ).toMatchObject({
      required: ['deleted_count'],
      properties: {
        deleted_count: { type: 'integer' },
      },
    });

    const systemUsersWrite = schemas.SystemUsersWriteInput;
    expect(systemUsersWrite?.properties.password).toEqual({
      type: ['string', 'null'],
      minLength: 8,
      maxLength: 256,
      description: 'Plaintext password hashed server-side before saving',
    });
    expect(schemas.SystemUsersRow?.properties.password).toBeUndefined();
    expect(schemas.SystemUsersRow?.properties.password_hash).toBeUndefined();
  });
});

describe('generateScopedOpenApiDocument', () => {
  it('conceals all unpermitted user/system tables, component schemas, /system/schema/refresh, and /system/batch for a zero-grant caller', async () => {
    const registry = createFixtureRegistry();
    const accessGate = createAccessGate({
      bootstrapOpenAccess: false,
      policyProvider: {
        getRulesForActor: () => [],
        canPerformSystemAction: (_actor, action) =>
          action === 'health' || action === 'openapi',
      },
    });

    const doc = await generateScopedOpenApiDocument(
      registry,
      accessGate,
      createAnonymousActor(),
    );

    expect(doc.openapi).toBe('3.1.0');

    const paths = doc.paths as Record<string, Record<string, unknown>>;
    expect(paths['/system/health']?.get).toBeDefined();
    expect(paths['/system/openapi.json']?.get).toBeDefined();
    expect(paths['/system/login']?.post).toBeDefined();
    expect(paths['/system/refresh']?.post).toBeDefined();
    expect(paths['/system/logout']?.post).toBeDefined();
    expect(paths['/system/password-reset/request']?.post).toBeDefined();
    expect(paths['/system/password-reset/confirm']?.post).toBeDefined();

    // Hidden user/system tables and restricted platform actions
    expect(paths['/posts']).toBeUndefined();
    expect(paths['/posts/{id}']).toBeUndefined();
    expect(paths['/post_tags']).toBeUndefined();
    expect(paths['/published_posts_summary']).toBeUndefined();
    expect(paths['/published_posts_summary/{id}']).toBeUndefined();
    expect(paths['/system/users']).toBeUndefined();
    expect(paths['/system/users/{id}']).toBeUndefined();
    expect(paths['/system/user_roles']).toBeUndefined();
    expect(paths['/system/user_roles/{id}']).toBeUndefined();
    expect(paths['/system/schema/refresh']).toBeUndefined();
    expect(paths['/system/batch']).toBeUndefined();

    // Zero table component schemas leaked
    const schemas = (doc.components as { schemas: Record<string, unknown> }).schemas;
    expect(schemas.PostsRow).toBeUndefined();
    expect(schemas.PostsWriteInput).toBeUndefined();
    expect(schemas.PostTagsRow).toBeUndefined();
    expect(schemas.PostTagsWriteInput).toBeUndefined();
    expect(schemas.PublishedPostsSummaryRow).toBeUndefined();
    expect(schemas.SystemUsersRow).toBeUndefined();
    expect(schemas.SystemUsersWriteInput).toBeUndefined();
    expect(schemas.SystemUserRolesRow).toBeUndefined();
    expect(schemas.SystemUserRolesWriteInput).toBeUndefined();
  });

  it('exposes only GET /posts and GET /posts/{id} with PostsRow restricted to ["id", "title"] for a read-only scoped caller', async () => {
    const registry = createFixtureRegistry();
    const readerActor: RequestActor = {
      userId: '00000000-0000-0000-0000-000000000042',
      isAdmin: false,
      roleIds: [],
    };

    const accessGate = createAccessGate({
      bootstrapOpenAccess: false,
      policyProvider: {
        getRulesForActor: (_actor, table, action) => {
          if (table === 'posts' && action === 'read') {
            return [{ table: 'posts', action: 'read', fields: ['id', 'title'] }];
          }
          return [];
        },
        canPerformSystemAction: (_actor, action) =>
          action === 'health' || action === 'openapi' || action === 'batch',
      },
    });

    const doc = await generateScopedOpenApiDocument(registry, accessGate, readerActor);
    const paths = doc.paths as Record<string, Record<string, unknown>>;
    const schemas = (
      doc.components as {
        schemas: Record<
          string,
          { properties: Record<string, unknown>; required?: string[] }
        >;
      }
    ).schemas;

    expect(paths['/posts']?.get).toBeDefined();
    expect(paths['/posts']?.post).toBeUndefined();
    expect(paths['/posts']?.delete).toBeUndefined();

    expect(paths['/posts/{id}']?.get).toBeDefined();
    expect(paths['/posts/{id}']?.patch).toBeUndefined();
    expect(paths['/posts/{id}']?.delete).toBeUndefined();

    const postsRow = schemas.PostsRow;
    expect(postsRow).toBeDefined();
    expect(Object.keys(postsRow?.properties ?? {})).toEqual(['id', 'title']);
    expect(postsRow?.required).toEqual(['id', 'title']);
    expect(schemas.PostsWriteInput).toBeUndefined();

    // Unpermitted tables and schema refresh remain concealed
    expect(paths['/post_tags']).toBeUndefined();
    expect(paths['/system/users']).toBeUndefined();
    expect(paths['/system/user_roles']).toBeUndefined();
    expect(paths['/system/schema/refresh']).toBeUndefined();
  });

  it('documents DELETE /post_tags (?filter=...) and SystemUsersWriteInput.password for authorized callers', async () => {
    const registry = createFixtureRegistry();
    const scopedUserCreator: RequestActor = {
      userId: '00000000-0000-0000-0000-000000000099',
      isAdmin: false,
      roleIds: [],
    };

    const accessGate = createAccessGate({
      bootstrapOpenAccess: false,
      policyProvider: {
        getRulesForActor: (_actor, table, action) => {
          if (table === 'post_tags' && (action === 'read' || action === 'delete')) {
            return [{ table: 'post_tags', action, fields: '*' }];
          }
          if (table === 'system_users' && action === 'create') {
            return [
              {
                table: 'system_users',
                action: 'create',
                fields: ['email', 'password'],
              },
            ];
          }
          return [];
        },
      },
    });

    const doc = await generateScopedOpenApiDocument(
      registry,
      accessGate,
      scopedUserCreator,
    );
    const paths = doc.paths as Record<string, Record<string, unknown>>;
    const schemas = (
      doc.components as {
        schemas: Record<
          string,
          { properties: Record<string, unknown>; required?: string[] }
        >;
      }
    ).schemas;

    expect(paths['/post_tags']?.get).toBeDefined();
    expect(paths['/post_tags']?.delete).toBeDefined();
    expect(paths['/post_tags']?.post).toBeUndefined();
    expect(paths['/post_tags/{id}']).toBeUndefined();

    expect(paths['/system/users']?.post).toBeDefined();
    expect(paths['/system/users']?.get).toBeUndefined();
    expect(Object.keys(schemas.SystemUsersWriteInput?.properties ?? {}).sort()).toEqual([
      'email',
      'password',
    ]);
    expect(schemas.SystemUsersRow?.properties).toEqual({});
  });

  it('exposes Schema Builder endpoints in scoped OpenAPI for admins and conceals them from non-admins', async () => {
    const registry = createFixtureRegistry();
    const accessGate = createAccessGate({
      bootstrapOpenAccess: false,
      policyProvider: {
        getRulesForActor: () => [],
        canPerformSystemAction: (_actor, action) =>
          action === 'health' || action === 'openapi',
      },
    });

    const adminActor: RequestActor = {
      userId: '00000000-0000-0000-0000-000000000001',
      isAdmin: true,
      roleIds: [],
    };
    const memberActor: RequestActor = {
      userId: '00000000-0000-0000-0000-000000000002',
      isAdmin: false,
      roleIds: [],
    };

    const adminDoc = await generateScopedOpenApiDocument(
      registry,
      accessGate,
      adminActor,
    );
    const adminPaths = adminDoc.paths as Record<string, Record<string, unknown>>;
    expect(adminPaths['/system/schema']?.get).toBeDefined();
    expect(adminPaths['/system/schema/tables']?.post).toBeDefined();
    expect(adminPaths['/system/schema/tables/{table}']?.patch).toBeDefined();
    expect(adminPaths['/system/schema/tables/{table}']?.delete).toBeDefined();
    expect(adminPaths['/system/schema/tables/{table}/fields']?.post).toBeDefined();
    expect(
      adminPaths['/system/schema/tables/{table}/fields/{field}']?.patch,
    ).toBeDefined();
    expect(
      adminPaths['/system/schema/tables/{table}/fields/{field}']?.delete,
    ).toBeDefined();
    expect(adminPaths['/system/schema/relationships']?.post).toBeDefined();
    expect(
      adminPaths['/system/schema/relationships/{table}/{constraintName}']?.delete,
    ).toBeDefined();

    const memberDoc = await generateScopedOpenApiDocument(
      registry,
      accessGate,
      memberActor,
    );
    const memberPaths = memberDoc.paths as Record<string, unknown>;
    expect(memberPaths['/system/schema']).toBeUndefined();
    expect(memberPaths['/system/schema/tables']).toBeUndefined();
    expect(memberPaths['/system/schema/tables/{table}']).toBeUndefined();
    expect(memberPaths['/system/schema/tables/{table}/fields']).toBeUndefined();
    expect(memberPaths['/system/schema/tables/{table}/fields/{field}']).toBeUndefined();
    expect(memberPaths['/system/schema/relationships']).toBeUndefined();
    expect(
      memberPaths['/system/schema/relationships/{table}/{constraintName}'],
    ).toBeUndefined();
  });
});
