import { sql, type RawBuilder } from 'kysely';
import { INTERNAL_SYSTEM_TABLES, isWriteOnlyColumn } from '../access/access-gate.js';
import type { DatabaseClient } from '../db/database-types.js';
import { AppError } from '../errors/app-error.js';
import type {
  ColumnSchema,
  ForeignKeyMetadata,
  RelationSchema,
  SchemaRegistry,
  SchemaWarning,
  TableSchema,
} from '../schema/schema-types.js';
import {
  allocateSchemaObjectName,
  assertManagedFieldType,
  assertMutableOnDelete,
  assertPrimaryKeyKind,
  assertValidIdentifier,
  assertValidUserTableName,
  buildDefaultValueSql,
  buildManagedColumnTypeSql,
  buildMatchingFkColumnTypeSql,
  buildOnDeleteSql,
  buildPrimaryKeyColumnSql,
  buildSafeIdentifierBase,
  cleanupOrphanedEnumTypes,
  ensureManagedEnumType,
  inferManagedFieldType,
  mapPgConfDelType,
  singularizeIdentifier,
  validateEnumValues,
  type ForeignKeyDeleteAction,
  type ManagedFieldType,
  type ManagedPrimaryKeyKind,
  type MutableForeignKeyOnDelete,
} from './ddl-helpers.js';

export interface CreateFieldReferenceInput {
  table: string;
  column?: string;
  onDelete?: MutableForeignKeyOnDelete;
}

export type FieldDefaultValueInput =
  string | number | boolean | Record<string, unknown> | unknown[] | null;

export interface CreateFieldInput {
  name: string;
  type: ManagedFieldType;
  nullable?: boolean;
  defaultValue?: FieldDefaultValueInput;
  unique?: boolean;
  indexed?: boolean;
  enumValues?: string[];
  references?: CreateFieldReferenceInput;
}

export interface CreateTableRequest {
  name: string;
  primaryKey?: ManagedPrimaryKeyKind;
  timestamps?: boolean;
  fields?: CreateFieldInput[];
}

export interface RenameTableRequest {
  newName: string;
}

export interface DeleteTableOptions {
  confirmDelete?: boolean;
  cascade?: boolean;
}

export interface UpdateFieldRequest {
  newName?: string;
  type?: ManagedFieldType;
  nullable?: boolean;
  defaultValue?: FieldDefaultValueInput;
  unique?: boolean;
  indexed?: boolean;
  enumValues?: string[];
}

export interface DeleteFieldOptions {
  confirmDelete?: boolean;
}

export type CreateRelationshipRequest =
  | {
      kind: 'many-to-one';
      sourceTable: string;
      sourceColumn: string;
      targetTable: string;
      targetColumn?: string;
      nullable?: boolean;
      onDelete?: MutableForeignKeyOnDelete;
    }
  | {
      kind: 'many-to-many';
      sourceTable: string;
      targetTable: string;
      junctionTable?: string;
      sourceColumn?: string;
      targetColumn?: string;
    };

export interface DeleteRelationshipOptions {
  dropColumn?: boolean;
  confirmDelete?: boolean;
}

export interface ManagedColumnMetadata {
  name: string;
  type: string;
  dataType: string;
  udtName: string;
  jsonType: ColumnSchema['jsonType'];
  nullable: boolean;
  isNullable: boolean;
  hasDefault: boolean;
  defaultValue: string | null;
  isPrimaryKey: boolean;
  unique: boolean;
  isUnique: boolean;
  indexed: boolean;
  isIndexed: boolean;
  isEnum: boolean;
  enumValues?: string[];
  isLargeInteger: boolean;
}

export interface ManagedForeignKeyMetadata extends ForeignKeyMetadata {
  onDelete: ForeignKeyDeleteAction;
}

export interface ManagedTableMetadata {
  name: string;
  routePath: string;
  isSystem: boolean;
  isView: boolean;
  primaryKey: string[];
  columns: ManagedColumnMetadata[];
  foreignKeys: ManagedForeignKeyMetadata[];
  relations: RelationSchema[];
}

export interface ManagedSchemaSnapshot {
  schemaName: string;
  refreshedAt: string;
  tables: ManagedTableMetadata[];
  warnings: SchemaWarning[];
}

export interface DeleteTableResult {
  deleted: true;
  table: string;
}

export interface DeleteFieldResult {
  deleted: true;
  table: string;
  field: string;
}

export type CreateRelationshipResult =
  | {
      kind: 'many-to-one';
      sourceTable: string;
      sourceColumn: string;
      targetTable: string;
      targetColumn: string;
      constraintName: string;
      onDelete: MutableForeignKeyOnDelete;
      relations: RelationSchema[];
    }
  | {
      kind: 'many-to-many';
      sourceTable: string;
      targetTable: string;
      junctionTable: string;
      sourceColumn: string;
      targetColumn: string;
      relations: RelationSchema[];
    };

export interface DeleteRelationshipResult {
  deleted: true;
  table: string;
  constraintName: string;
  droppedColumn: string | null;
}

export interface InspectManagedSchemaOptions {
  enableSystemTables?: boolean;
}

export interface SchemaManagerDependencies {
  dbClient: DatabaseClient;
  getSchemaRegistry: () => SchemaRegistry;
  refreshSchema: () => Promise<SchemaRegistry>;
  enableSystemTables?: boolean;
}

export interface SchemaManager {
  inspectSchema: () => Promise<ManagedSchemaSnapshot>;
  createTable: (input: CreateTableRequest) => Promise<ManagedTableMetadata>;
  renameTable: (
    tableName: string,
    input: RenameTableRequest,
  ) => Promise<ManagedTableMetadata>;
  deleteTable: (
    tableName: string,
    options?: DeleteTableOptions,
  ) => Promise<DeleteTableResult>;
  createField: (
    tableName: string,
    input: CreateFieldInput,
  ) => Promise<ManagedColumnMetadata>;
  updateField: (
    tableName: string,
    fieldName: string,
    input: UpdateFieldRequest,
  ) => Promise<ManagedColumnMetadata>;
  deleteField: (
    tableName: string,
    fieldName: string,
    options?: DeleteFieldOptions,
  ) => Promise<DeleteFieldResult>;
  createRelationship: (
    input: CreateRelationshipRequest,
  ) => Promise<CreateRelationshipResult>;
  deleteRelationship: (
    tableName: string,
    constraintName: string,
    options?: DeleteRelationshipOptions,
  ) => Promise<DeleteRelationshipResult>;
}

interface RawDefaultRow {
  table_name: string;
  column_name: string;
  default_expr: string | null;
}

interface RawExtraConstraintRow {
  table_name: string;
  constraint_name: string;
  constraint_type: string;
  conf_del_type: string;
  key_columns: string[];
}

interface RawSingleBtreeIndexRow {
  table_name: string;
  index_name: string;
  column_name: string;
}

export async function inspectManagedSchema(
  dbClient: DatabaseClient,
  schemaRegistry: SchemaRegistry,
  options?: InspectManagedSchemaOptions,
): Promise<ManagedSchemaSnapshot> {
  const includeSystemTables = options?.enableSystemTables !== false;
  const schemaName = schemaRegistry.schemaName;

  const extraCatalog = await dbClient.withTimeout(async (trx) => {
    const defaultsRes = await sql<RawDefaultRow>`
      SELECT
        c.relname AS table_name,
        a.attname AS column_name,
        pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS default_expr
      FROM pg_catalog.pg_attrdef d
      JOIN pg_catalog.pg_attribute a
        ON a.attrelid = d.adrelid AND a.attnum = d.adnum
      JOIN pg_catalog.pg_class c
        ON c.oid = d.adrelid
      JOIN pg_catalog.pg_namespace n
        ON n.oid = c.relnamespace
      WHERE n.nspname = ${schemaName}
        AND c.relkind IN ('r', 'p', 'v')
        AND a.attnum > 0
        AND NOT a.attisdropped
    `.execute(trx);

    const constraintsRes = await sql<RawExtraConstraintRow>`
      SELECT
        c.relname AS table_name,
        con.conname AS constraint_name,
        con.contype AS constraint_type,
        con.confdeltype AS conf_del_type,
        ARRAY(
          SELECT a.attname::text
          FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
          JOIN pg_catalog.pg_attribute a
            ON a.attrelid = con.conrelid AND a.attnum = k.attnum
          ORDER BY k.ord
        ) AS key_columns
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = ${schemaName}
        AND c.relkind IN ('r', 'p', 'v')
        AND con.contype IN ('u', 'f')
    `.execute(trx);

    const indexesRes = await sql<RawSingleBtreeIndexRow>`
      SELECT
        c.relname AS table_name,
        ic.relname AS index_name,
        a.attname::text AS column_name
      FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class c ON c.oid = i.indrelid
      JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
      JOIN pg_catalog.pg_am am ON am.oid = ic.relam
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
      JOIN pg_catalog.pg_attribute a
        ON a.attrelid = i.indrelid AND a.attnum = k.attnum
      WHERE n.nspname = ${schemaName}
        AND c.relkind IN ('r', 'p')
        AND am.amname = 'btree'
        AND i.indisvalid
        AND i.indisready
        AND i.indpred IS NULL
        AND i.indnkeyatts = 1
        AND k.ord = 1
        AND k.attnum > 0
        AND NOT i.indisprimary
        AND NOT EXISTS (
          SELECT 1
          FROM pg_catalog.pg_constraint con
          WHERE con.conindid = i.indexrelid
            AND con.contype IN ('p', 'u')
        )
    `.execute(trx);

    return {
      defaults: defaultsRes.rows,
      constraints: constraintsRes.rows,
      indexes: indexesRes.rows,
    };
  });

  const defaultsMap = new Map<string, string | null>();
  for (const row of extraCatalog.defaults) {
    defaultsMap.set(`${row.table_name}.${row.column_name}`, row.default_expr);
  }

  const singleUniqueColumns = new Set<string>();
  const fkOnDeleteMap = new Map<string, ForeignKeyDeleteAction>();
  for (const row of extraCatalog.constraints) {
    if (row.constraint_type === 'u' && row.key_columns.length === 1) {
      const col = row.key_columns[0];
      if (col) {
        singleUniqueColumns.add(`${row.table_name}.${col}`);
      }
    } else if (row.constraint_type === 'f') {
      fkOnDeleteMap.set(
        `${row.table_name}.${row.constraint_name}`,
        mapPgConfDelType(row.conf_del_type),
      );
    }
  }

  const singleIndexedColumns = new Set<string>();
  for (const row of extraCatalog.indexes) {
    singleIndexedColumns.add(`${row.table_name}.${row.column_name}`);
  }

  const isTableVisible = (tableName: string): boolean => {
    const t = schemaRegistry.tables.get(tableName);
    if (!t) {
      return false;
    }
    if (t.isInternal || INTERNAL_SYSTEM_TABLES.has(t.name)) {
      return false;
    }
    if (!includeSystemTables && t.isSystem) {
      return false;
    }
    return true;
  };

  const tables: ManagedTableMetadata[] = [];

  for (const table of schemaRegistry.tables.values()) {
    if (!isTableVisible(table.name)) {
      continue;
    }

    const columns: ManagedColumnMetadata[] = [];
    for (const col of table.columns.values()) {
      if (isWriteOnlyColumn(table.name, col.name)) {
        continue;
      }

      const key = `${table.name}.${col.name}`;
      const defaultExpr = defaultsMap.get(key) ?? null;
      const isUnique = singleUniqueColumns.has(key);
      const isIndexed = singleIndexedColumns.has(key);
      const inferredType = inferManagedFieldType(col);

      columns.push({
        name: col.name,
        type: inferredType ?? col.udtName,
        dataType: col.dataType,
        udtName: col.udtName,
        jsonType: col.jsonType,
        nullable: col.isNullable,
        isNullable: col.isNullable,
        hasDefault: col.hasDefault,
        defaultValue: defaultExpr,
        isPrimaryKey: col.isPrimaryKey,
        unique: isUnique,
        isUnique,
        indexed: isIndexed,
        isIndexed,
        isEnum: col.isEnum,
        ...(col.enumValues !== undefined ? { enumValues: [...col.enumValues] } : {}),
        isLargeInteger: col.isLargeInteger,
      });
    }

    const foreignKeys: ManagedForeignKeyMetadata[] = table.foreignKeys
      .filter((fk) => isTableVisible(fk.referencedTable))
      .map((fk) => ({
        ...fk,
        columns: [...fk.columns],
        referencedColumns: [...fk.referencedColumns],
        onDelete: fkOnDeleteMap.get(`${table.name}.${fk.constraintName}`) ?? 'no_action',
      }));

    const relations: RelationSchema[] = [];
    for (const rel of table.relations.values()) {
      if (!isTableVisible(rel.targetTable)) {
        continue;
      }
      if (rel.kind === 'many-to-many' && !isTableVisible(rel.junctionTable)) {
        continue;
      }
      relations.push(rel);
    }

    tables.push({
      name: table.name,
      routePath: table.routePath,
      isSystem: table.isSystem,
      isView: table.isView,
      primaryKey: [...table.primaryKey],
      columns,
      foreignKeys,
      relations,
    });
  }

  const warnings = schemaRegistry.warnings.filter(
    (w) => isTableVisible(w.table) && isTableVisible(w.referencedTable),
  );

  return {
    schemaName,
    refreshedAt: schemaRegistry.refreshedAt,
    tables,
    warnings,
  };
}

interface NormalizedFieldSpec {
  name: string;
  type: ManagedFieldType;
  nullable: boolean;
  hasExplicitDefault: boolean;
  defaultValue: unknown;
  unique: boolean;
  indexed: boolean;
  enumValues?: string[];
  reference?: {
    targetTable: string;
    targetColumn: string;
    onDelete: MutableForeignKeyOnDelete;
  };
}

function normalizeCreateFieldSpec(
  rawInput: unknown,
  schemaRegistry: SchemaRegistry,
  enableSystemTables: boolean,
  selfTableContext?: { name: string },
): NormalizedFieldSpec {
  const input = assertPlainObject(rawInput, 'Field definition');
  const name = assertValidIdentifier(input.name, 'Field name');
  const type = assertManagedFieldType(input.type);

  if (input.nullable !== undefined && typeof input.nullable !== 'boolean') {
    throw new AppError('BAD_REQUEST', 'nullable must be a boolean');
  }
  const nullable = input.nullable !== false;

  if (input.unique !== undefined && typeof input.unique !== 'boolean') {
    throw new AppError('BAD_REQUEST', 'unique must be a boolean');
  }
  const unique = input.unique === true;

  if (input.indexed !== undefined && typeof input.indexed !== 'boolean') {
    throw new AppError('BAD_REQUEST', 'indexed must be a boolean');
  }
  const indexed = input.indexed === true;

  let enumValues: string[] | undefined;
  if (type === 'enum') {
    enumValues = validateEnumValues(input.enumValues);
  } else if (input.enumValues !== undefined) {
    throw new AppError('BAD_REQUEST', 'enumValues is only allowed when type is "enum"');
  }

  const hasExplicitDefault = input.defaultValue !== undefined;
  const defaultValue = input.defaultValue;

  if (hasExplicitDefault) {
    if (defaultValue === null && !nullable) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Cannot set null default on non-nullable field "${name}"`,
      );
    }
    buildDefaultValueSql(defaultValue, type, { enumValues });
  }

  let reference: NormalizedFieldSpec['reference'];
  if (input.references !== undefined) {
    const rawRef = assertPlainObject(input.references, 'Field references');
    const targetTableName = assertValidIdentifier(rawRef.table, 'Referenced table');
    const onDelete = assertMutableOnDelete(rawRef.onDelete);

    if (onDelete === 'set_null' && !nullable) {
      throw new AppError(
        'BAD_REQUEST',
        `Field "${name}" must be nullable when onDelete is "set_null"`,
      );
    }

    if (selfTableContext && targetTableName === selfTableContext.name) {
      const targetColumn =
        rawRef.column !== undefined
          ? assertValidIdentifier(rawRef.column, 'Referenced column')
          : 'id';
      if (targetColumn !== 'id') {
        throw new AppError(
          'BAD_REQUEST',
          `Self-referencing foreign key on new table "${selfTableContext.name}" must reference primary key "id"`,
        );
      }
      reference = {
        targetTable: targetTableName,
        targetColumn,
        onDelete,
      };
    } else {
      const targetTable = resolveReferencableTargetTable(
        schemaRegistry,
        targetTableName,
        enableSystemTables,
      );
      const targetColumn = resolveTargetColumnName(targetTable, rawRef.column);
      reference = {
        targetTable: targetTable.name,
        targetColumn,
        onDelete,
      };
    }
  }

  return {
    name,
    type,
    nullable,
    hasExplicitDefault,
    defaultValue,
    unique,
    indexed: indexed || reference !== undefined,
    ...(enumValues !== undefined ? { enumValues } : {}),
    ...(reference !== undefined ? { reference } : {}),
  };
}

function resolveWritableUserTable(
  schemaRegistry: SchemaRegistry,
  rawTableName: unknown,
): TableSchema {
  const tableName = assertValidUserTableName(rawTableName, 'Table name');
  const table = schemaRegistry.tables.get(tableName);
  if (!table || table.isInternal || INTERNAL_SYSTEM_TABLES.has(table.name)) {
    throw new AppError('NOT_FOUND', `Table "${tableName}" not found`, {
      table: tableName,
    });
  }
  if (table.isView) {
    throw new AppError('READ_ONLY_VIEW', `View "${tableName}" is read-only`, {
      table: tableName,
    });
  }
  return table;
}

function resolveReferencableTargetTable(
  schemaRegistry: SchemaRegistry,
  targetTableName: string,
  enableSystemTables: boolean,
): TableSchema {
  const target = schemaRegistry.tables.get(targetTableName);
  if (
    !target ||
    target.isInternal ||
    INTERNAL_SYSTEM_TABLES.has(target.name) ||
    (!enableSystemTables && target.isSystem)
  ) {
    throw new AppError('NOT_FOUND', `Referenced table "${targetTableName}" not found`, {
      table: targetTableName,
    });
  }
  if (target.isView) {
    throw new AppError(
      'BAD_REQUEST',
      `Cannot reference view "${targetTableName}" in a foreign key`,
      { table: targetTableName },
    );
  }
  return target;
}

function resolveTargetColumnName(targetTable: TableSchema, rawColumn: unknown): string {
  let colName: string;
  if (rawColumn !== undefined) {
    colName = assertValidIdentifier(rawColumn, 'Target column');
  } else {
    if (targetTable.primaryKey.length !== 1) {
      throw new AppError(
        'BAD_REQUEST',
        `Table "${targetTable.name}" does not have a single-column primary key; specify target column explicitly`,
        { table: targetTable.name },
      );
    }
    const pk = targetTable.primaryKey[0];
    if (!pk) {
      throw new AppError(
        'BAD_REQUEST',
        `Table "${targetTable.name}" has no primary key`,
        { table: targetTable.name },
      );
    }
    colName = pk;
  }

  if (!targetTable.columns.has(colName) || isWriteOnlyColumn(targetTable.name, colName)) {
    throw new AppError(
      'NOT_FOUND',
      `Column "${colName}" not found on table "${targetTable.name}"`,
      { table: targetTable.name, column: colName },
    );
  }

  return colName;
}

function assertPlainObject(
  value: unknown,
  label = 'Request body',
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new AppError('BAD_REQUEST', `${label} must be a JSON object`);
  }
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new AppError('BAD_REQUEST', `${label} must be a JSON object`);
  }
  return value as Record<string, unknown>;
}

export function createSchemaManager(deps: SchemaManagerDependencies): SchemaManager {
  const enableSystemTables = deps.enableSystemTables !== false;

  const findTableInSnapshot = (
    snapshot: ManagedSchemaSnapshot,
    tableName: string,
  ): ManagedTableMetadata => {
    const found = snapshot.tables.find((t) => t.name === tableName);
    if (!found) {
      throw new AppError(
        'INTERNAL_ERROR',
        `Table "${tableName}" missing after schema refresh`,
      );
    }
    return found;
  };

  const findColumnInSnapshot = (
    snapshot: ManagedSchemaSnapshot,
    tableName: string,
    columnName: string,
  ): ManagedColumnMetadata => {
    const table = findTableInSnapshot(snapshot, tableName);
    const col = table.columns.find((c) => c.name === columnName);
    if (!col) {
      throw new AppError(
        'INTERNAL_ERROR',
        `Column "${tableName}.${columnName}" missing after schema refresh`,
      );
    }
    return col;
  };

  return {
    inspectSchema(): Promise<ManagedSchemaSnapshot> {
      return inspectManagedSchema(deps.dbClient, deps.getSchemaRegistry(), {
        enableSystemTables,
      });
    },

    async createTable(rawInput: CreateTableRequest): Promise<ManagedTableMetadata> {
      const input = assertPlainObject(rawInput);
      const schemaRegistry = deps.getSchemaRegistry();
      const schemaName = schemaRegistry.schemaName;

      const tableName = assertValidUserTableName(input.name, 'Table name');
      if (schemaRegistry.tables.has(tableName)) {
        throw new AppError('CONFLICT', `Table "${tableName}" already exists`, {
          table: tableName,
        });
      }

      const pkKind = assertPrimaryKeyKind(input.primaryKey);

      if (input.timestamps !== undefined && typeof input.timestamps !== 'boolean') {
        throw new AppError('BAD_REQUEST', 'timestamps must be a boolean');
      }
      const includeTimestamps = input.timestamps !== false;

      if (input.fields !== undefined && !Array.isArray(input.fields)) {
        throw new AppError('BAD_REQUEST', 'fields must be an array');
      }
      const rawFields: unknown[] = input.fields ?? [];

      const seenColumns = new Set<string>(['id']);
      if (includeTimestamps) {
        seenColumns.add('created_at');
        seenColumns.add('updated_at');
      }

      const normalizedFields: NormalizedFieldSpec[] = [];
      for (const rawField of rawFields) {
        const spec = normalizeCreateFieldSpec(
          rawField,
          schemaRegistry,
          enableSystemTables,
          { name: tableName },
        );
        if (seenColumns.has(spec.name)) {
          throw new AppError(
            'BAD_REQUEST',
            `Duplicate or reserved column name "${spec.name}" in table "${tableName}"`,
            { table: tableName, field: spec.name },
          );
        }
        seenColumns.add(spec.name);
        normalizedFields.push(spec);
      }

      await deps.dbClient.withTimeout(async (trx) => {
        const existsCheck = await sql<{ found: number }>`
          SELECT 1 AS found
          FROM pg_catalog.pg_class c
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = ${schemaName}
            AND c.relname = ${tableName}
          LIMIT 1
        `.execute(trx);

        if (existsCheck.rows.length > 0) {
          throw new AppError('CONFLICT', `Table "${tableName}" already exists`, {
            table: tableName,
          });
        }

        const tableElements: RawBuilder<unknown>[] = [buildPrimaryKeyColumnSql(pkKind)];
        const fieldsToIndex: string[] = [];

        for (const field of normalizedFields) {
          let enumRef: { schemaName: string; enumTypeName: string } | undefined;
          if (field.type === 'enum' && field.enumValues) {
            const enumTypeName = await ensureManagedEnumType(
              trx,
              schemaName,
              tableName,
              field.name,
              field.enumValues,
            );
            enumRef = { schemaName, enumTypeName };
          }

          const colTypeSql = buildManagedColumnTypeSql(field.type, enumRef);
          const nullabilitySql = field.nullable ? sql`NULL` : sql`NOT NULL`;
          const defaultClauseSql = field.hasExplicitDefault
            ? sql` DEFAULT ${buildDefaultValueSql(field.defaultValue, field.type, {
                enumValues: field.enumValues,
                enumRef,
              })}`
            : sql``;

          tableElements.push(
            sql`${sql.id(field.name)} ${colTypeSql} ${nullabilitySql}${defaultClauseSql}`,
          );

          if (field.unique) {
            const uniqueConName = await allocateSchemaObjectName(
              trx,
              schemaName,
              buildSafeIdentifierBase([tableName, field.name, 'key']),
            );
            tableElements.push(
              sql`CONSTRAINT ${sql.id(uniqueConName)} UNIQUE (${sql.id(field.name)})`,
            );
          }

          if (field.reference) {
            const fkConName = await allocateSchemaObjectName(
              trx,
              schemaName,
              buildSafeIdentifierBase([tableName, field.name, 'fkey']),
            );
            const onDeleteSql = buildOnDeleteSql(field.reference.onDelete);
            tableElements.push(
              sql`CONSTRAINT ${sql.id(fkConName)} FOREIGN KEY (${sql.id(
                field.name,
              )}) REFERENCES ${sql.id(
                schemaName,
                field.reference.targetTable,
              )}(${sql.id(field.reference.targetColumn)}) ON DELETE ${onDeleteSql}`,
            );
          }

          if (field.indexed) {
            fieldsToIndex.push(field.name);
          }
        }

        if (includeTimestamps) {
          tableElements.push(
            sql`${sql.id('created_at')} TIMESTAMPTZ NOT NULL DEFAULT now()`,
          );
          tableElements.push(
            sql`${sql.id('updated_at')} TIMESTAMPTZ NOT NULL DEFAULT now()`,
          );
        }

        await sql`
          CREATE TABLE ${sql.id(schemaName, tableName)} (
            ${sql.join(tableElements, sql`, `)}
          )
        `.execute(trx);

        for (const colName of fieldsToIndex) {
          const indexName = await allocateSchemaObjectName(
            trx,
            schemaName,
            buildSafeIdentifierBase(['idx', tableName, colName]),
          );
          await sql`
            CREATE INDEX ${sql.id(indexName)}
            ON ${sql.id(schemaName, tableName)} (${sql.id(colName)})
          `.execute(trx);
        }
      });

      const refreshed = await deps.refreshSchema();
      const snapshot = await inspectManagedSchema(deps.dbClient, refreshed, {
        enableSystemTables,
      });
      return findTableInSnapshot(snapshot, tableName);
    },

    async renameTable(
      rawTableName: string,
      rawInput: RenameTableRequest,
    ): Promise<ManagedTableMetadata> {
      const input = assertPlainObject(rawInput);
      const schemaRegistry = deps.getSchemaRegistry();
      const schemaName = schemaRegistry.schemaName;

      const existingTable = resolveWritableUserTable(schemaRegistry, rawTableName);
      const newName = assertValidUserTableName(input.newName, 'New table name');

      if (schemaRegistry.tables.has(newName)) {
        throw new AppError('CONFLICT', `Table "${newName}" already exists`, {
          table: newName,
        });
      }

      await deps.dbClient.withTimeout(async (trx) => {
        await sql`
          ALTER TABLE ${sql.id(schemaName, existingTable.name)}
          RENAME TO ${sql.id(newName)}
        `.execute(trx);
      });

      const refreshed = await deps.refreshSchema();
      const snapshot = await inspectManagedSchema(deps.dbClient, refreshed, {
        enableSystemTables,
      });
      return findTableInSnapshot(snapshot, newName);
    },

    async deleteTable(
      rawTableName: string,
      options?: DeleteTableOptions,
    ): Promise<DeleteTableResult> {
      const schemaRegistry = deps.getSchemaRegistry();
      const schemaName = schemaRegistry.schemaName;
      const existingTable = resolveWritableUserTable(schemaRegistry, rawTableName);
      const tableName = existingTable.name;

      const enumTypesUsed: string[] = [];
      for (const col of existingTable.columns.values()) {
        if (col.isEnum) {
          enumTypesUsed.push(col.udtName);
        }
      }

      await deps.dbClient.withTimeout(async (trx) => {
        const countRes = await sql<{ cnt: string }>`
          SELECT count(*)::bigint AS cnt
          FROM ${sql.id(schemaName, tableName)}
        `.execute(trx);

        const cnt = countRes.rows[0]?.cnt ?? '0';
        if (BigInt(cnt) > 0n && options?.confirmDelete !== true) {
          throw new AppError(
            'CONFLICT',
            `Table "${tableName}" contains ${cnt} row(s); pass confirmDelete: true to delete it`,
            { table: tableName, rowCount: Number(cnt) },
          );
        }

        if (options?.cascade === true) {
          await sql`DROP TABLE ${sql.id(schemaName, tableName)} CASCADE`.execute(trx);
        } else {
          await sql`DROP TABLE ${sql.id(schemaName, tableName)}`.execute(trx);
        }

        await cleanupOrphanedEnumTypes(trx, schemaName, enumTypesUsed);
      });

      await deps.refreshSchema();
      return {
        deleted: true,
        table: tableName,
      };
    },

    async createField(
      rawTableName: string,
      rawInput: CreateFieldInput,
    ): Promise<ManagedColumnMetadata> {
      const schemaRegistry = deps.getSchemaRegistry();
      const schemaName = schemaRegistry.schemaName;
      const table = resolveWritableUserTable(schemaRegistry, rawTableName);
      const spec = normalizeCreateFieldSpec(rawInput, schemaRegistry, enableSystemTables);

      if (table.columns.has(spec.name)) {
        throw new AppError(
          'CONFLICT',
          `Field "${spec.name}" already exists on table "${table.name}"`,
          { table: table.name, field: spec.name },
        );
      }

      await deps.dbClient.withTimeout(async (trx) => {
        let enumRef: { schemaName: string; enumTypeName: string } | undefined;
        if (spec.type === 'enum' && spec.enumValues) {
          const enumTypeName = await ensureManagedEnumType(
            trx,
            schemaName,
            table.name,
            spec.name,
            spec.enumValues,
          );
          enumRef = { schemaName, enumTypeName };
        }

        const colTypeSql = buildManagedColumnTypeSql(spec.type, enumRef);
        const nullabilitySql = spec.nullable ? sql`NULL` : sql`NOT NULL`;
        const defaultClauseSql = spec.hasExplicitDefault
          ? sql` DEFAULT ${buildDefaultValueSql(spec.defaultValue, spec.type, {
              enumValues: spec.enumValues,
              enumRef,
            })}`
          : sql``;

        await sql`
          ALTER TABLE ${sql.id(schemaName, table.name)}
          ADD COLUMN ${sql.id(spec.name)} ${colTypeSql} ${nullabilitySql}${defaultClauseSql}
        `.execute(trx);

        if (spec.unique) {
          const uniqueConName = await allocateSchemaObjectName(
            trx,
            schemaName,
            buildSafeIdentifierBase([table.name, spec.name, 'key']),
          );
          await sql`
            ALTER TABLE ${sql.id(schemaName, table.name)}
            ADD CONSTRAINT ${sql.id(uniqueConName)} UNIQUE (${sql.id(spec.name)})
          `.execute(trx);
        }

        if (spec.reference) {
          const fkConName = await allocateSchemaObjectName(
            trx,
            schemaName,
            buildSafeIdentifierBase([table.name, spec.name, 'fkey']),
          );
          const onDeleteSql = buildOnDeleteSql(spec.reference.onDelete);
          await sql`
            ALTER TABLE ${sql.id(schemaName, table.name)}
            ADD CONSTRAINT ${sql.id(fkConName)}
            FOREIGN KEY (${sql.id(spec.name)})
            REFERENCES ${sql.id(
              schemaName,
              spec.reference.targetTable,
            )}(${sql.id(spec.reference.targetColumn)})
            ON DELETE ${onDeleteSql}
          `.execute(trx);
        }

        if (spec.indexed) {
          const indexName = await allocateSchemaObjectName(
            trx,
            schemaName,
            buildSafeIdentifierBase(['idx', table.name, spec.name]),
          );
          await sql`
            CREATE INDEX ${sql.id(indexName)}
            ON ${sql.id(schemaName, table.name)} (${sql.id(spec.name)})
          `.execute(trx);
        }
      });

      const refreshed = await deps.refreshSchema();
      const snapshot = await inspectManagedSchema(deps.dbClient, refreshed, {
        enableSystemTables,
      });
      return findColumnInSnapshot(snapshot, table.name, spec.name);
    },

    async updateField(
      rawTableName: string,
      rawFieldName: string,
      rawInput: UpdateFieldRequest,
    ): Promise<ManagedColumnMetadata> {
      const input = assertPlainObject(rawInput);
      const schemaRegistry = deps.getSchemaRegistry();
      const schemaName = schemaRegistry.schemaName;

      const table = resolveWritableUserTable(schemaRegistry, rawTableName);
      const fieldName = assertValidIdentifier(rawFieldName, 'Field name');
      const existingCol = table.columns.get(fieldName);
      if (!existingCol) {
        throw new AppError(
          'NOT_FOUND',
          `Field "${fieldName}" not found on table "${table.name}"`,
          { table: table.name, field: fieldName },
        );
      }

      if (existingCol.isPrimaryKey || table.primaryKey.includes(fieldName)) {
        throw new AppError(
          'BAD_REQUEST',
          `Cannot alter primary key column "${fieldName}"`,
          { table: table.name, field: fieldName },
        );
      }

      const hasNewName = input.newName !== undefined;
      const hasType = input.type !== undefined;
      const hasNullable = input.nullable !== undefined;
      const hasDefaultValue =
        Object.prototype.hasOwnProperty.call(input, 'defaultValue') &&
        input.defaultValue !== undefined;
      const shouldDropDefault =
        Object.prototype.hasOwnProperty.call(input, 'defaultValue') &&
        input.defaultValue === null;
      const hasUnique = input.unique !== undefined;
      const hasIndexed = input.indexed !== undefined;

      if (
        !hasNewName &&
        !hasType &&
        !hasNullable &&
        !hasDefaultValue &&
        !shouldDropDefault &&
        !hasUnique &&
        !hasIndexed
      ) {
        throw new AppError(
          'BAD_REQUEST',
          'Update payload must specify at least one field change',
        );
      }

      let finalFieldName = fieldName;
      if (hasNewName) {
        finalFieldName = assertValidIdentifier(input.newName, 'New field name');
        if (finalFieldName !== fieldName && table.columns.has(finalFieldName)) {
          throw new AppError(
            'CONFLICT',
            `Field "${finalFieldName}" already exists on table "${table.name}"`,
            { table: table.name, field: finalFieldName },
          );
        }
      }

      let nextType: ManagedFieldType | undefined;
      let nextEnumValues: string[] | undefined;
      if (hasType) {
        nextType = assertManagedFieldType(input.type);
        if (nextType === 'enum') {
          nextEnumValues = validateEnumValues(input.enumValues);
        } else if (input.enumValues !== undefined) {
          throw new AppError(
            'BAD_REQUEST',
            'enumValues is only allowed when type is "enum"',
          );
        }
      } else if (input.enumValues !== undefined) {
        throw new AppError(
          'BAD_REQUEST',
          'Specify type: "enum" when updating enumValues',
        );
      }

      if (hasNullable && typeof input.nullable !== 'boolean') {
        throw new AppError('BAD_REQUEST', 'nullable must be a boolean');
      }
      if (hasUnique && typeof input.unique !== 'boolean') {
        throw new AppError('BAD_REQUEST', 'unique must be a boolean');
      }
      if (hasIndexed && typeof input.indexed !== 'boolean') {
        throw new AppError('BAD_REQUEST', 'indexed must be a boolean');
      }

      const effectiveTypeForDefault: ManagedFieldType | null =
        nextType ?? inferManagedFieldType(existingCol);
      const effectiveEnumValuesForDefault: readonly string[] | undefined =
        nextType === 'enum'
          ? nextEnumValues
          : nextType === undefined && existingCol.isEnum
            ? existingCol.enumValues
            : undefined;

      if (hasDefaultValue) {
        if (!effectiveTypeForDefault) {
          throw new AppError(
            'BAD_REQUEST',
            `Cannot set default value on column "${fieldName}" of unsupported type "${existingCol.udtName}"`,
          );
        }
        buildDefaultValueSql(input.defaultValue, effectiveTypeForDefault, {
          enumValues: effectiveEnumValuesForDefault,
        });
      }

      await deps.dbClient.withTimeout(async (trx) => {
        if (finalFieldName !== fieldName) {
          await sql`
            ALTER TABLE ${sql.id(schemaName, table.name)}
            RENAME COLUMN ${sql.id(fieldName)} TO ${sql.id(finalFieldName)}
          `.execute(trx);
        }

        if (shouldDropDefault || (hasType && hasDefaultValue)) {
          await sql`
            ALTER TABLE ${sql.id(schemaName, table.name)}
            ALTER COLUMN ${sql.id(finalFieldName)} DROP DEFAULT
          `.execute(trx);
        }

        let createdEnumRef: { schemaName: string; enumTypeName: string } | undefined;
        if (nextType !== undefined) {
          const previousEnumName = existingCol.isEnum ? existingCol.udtName : undefined;

          if (nextType === 'enum' && nextEnumValues) {
            const enumBaseName =
              previousEnumName === `${table.name}_${finalFieldName}_enum`
                ? `${table.name}_${finalFieldName}_enum_next`
                : `${table.name}_${finalFieldName}_enum`;
            const enumTypeName = await ensureManagedEnumType(
              trx,
              schemaName,
              table.name,
              enumBaseName === `${table.name}_${finalFieldName}_enum`
                ? finalFieldName
                : `${finalFieldName}_v2`,
              nextEnumValues,
            );
            createdEnumRef = { schemaName, enumTypeName };
          }

          const pgTypeSql = buildManagedColumnTypeSql(nextType, createdEnumRef);
          const usingExprSql =
            existingCol.isEnum && nextType === 'enum'
              ? sql`${sql.id(finalFieldName)}::text::${pgTypeSql}`
              : sql`${sql.id(finalFieldName)}::${pgTypeSql}`;

          await sql`
            ALTER TABLE ${sql.id(schemaName, table.name)}
            ALTER COLUMN ${sql.id(finalFieldName)}
            TYPE ${pgTypeSql}
            USING ${usingExprSql}
          `.execute(trx);

          if (previousEnumName) {
            await cleanupOrphanedEnumTypes(trx, schemaName, [previousEnumName]);
          }
        }

        if (hasNullable) {
          if (input.nullable === false) {
            await sql`
              ALTER TABLE ${sql.id(schemaName, table.name)}
              ALTER COLUMN ${sql.id(finalFieldName)} SET NOT NULL
            `.execute(trx);
          } else {
            await sql`
              ALTER TABLE ${sql.id(schemaName, table.name)}
              ALTER COLUMN ${sql.id(finalFieldName)} DROP NOT NULL
            `.execute(trx);
          }
        }

        if (hasDefaultValue && effectiveTypeForDefault) {
          const enumRef =
            createdEnumRef ??
            (effectiveTypeForDefault === 'enum' && existingCol.isEnum
              ? {
                  schemaName,
                  enumTypeName: assertValidIdentifier(existingCol.udtName),
                }
              : undefined);
          const defaultSql = buildDefaultValueSql(
            input.defaultValue,
            effectiveTypeForDefault,
            {
              enumValues: effectiveEnumValuesForDefault,
              enumRef,
            },
          );
          await sql`
            ALTER TABLE ${sql.id(schemaName, table.name)}
            ALTER COLUMN ${sql.id(finalFieldName)} SET DEFAULT ${defaultSql}
          `.execute(trx);
        }

        if (hasUnique) {
          const existingUniques = await sql<{ conname: string }>`
            SELECT con.conname AS conname
            FROM pg_catalog.pg_constraint con
            JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            CROSS JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
            JOIN pg_catalog.pg_attribute a
              ON a.attrelid = c.oid AND a.attnum = k.attnum
            WHERE n.nspname = ${schemaName}
              AND c.relname = ${table.name}
              AND con.contype = 'u'
              AND cardinality(con.conkey) = 1
              AND k.ord = 1
              AND a.attname = ${finalFieldName}
          `.execute(trx);

          if (input.unique === true) {
            if (existingUniques.rows.length === 0) {
              const conName = await allocateSchemaObjectName(
                trx,
                schemaName,
                buildSafeIdentifierBase([table.name, finalFieldName, 'key']),
              );
              await sql`
                ALTER TABLE ${sql.id(schemaName, table.name)}
                ADD CONSTRAINT ${sql.id(conName)} UNIQUE (${sql.id(finalFieldName)})
              `.execute(trx);
            }
          } else {
            for (const uRow of existingUniques.rows) {
              const validCon = assertValidIdentifier(uRow.conname);
              await sql`
                ALTER TABLE ${sql.id(schemaName, table.name)}
                DROP CONSTRAINT ${sql.id(validCon)}
              `.execute(trx);
            }
          }
        }

        if (hasIndexed) {
          const existingIndexes = await sql<{ index_name: string }>`
            SELECT ic.relname AS index_name
            FROM pg_catalog.pg_index i
            JOIN pg_catalog.pg_class c ON c.oid = i.indrelid
            JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
            JOIN pg_catalog.pg_am am ON am.oid = ic.relam
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
            JOIN pg_catalog.pg_attribute a
              ON a.attrelid = i.indrelid AND a.attnum = k.attnum
            WHERE n.nspname = ${schemaName}
              AND c.relname = ${table.name}
              AND am.amname = 'btree'
              AND i.indisvalid
              AND i.indisready
              AND i.indpred IS NULL
              AND i.indnkeyatts = 1
              AND k.ord = 1
              AND k.attnum > 0
              AND a.attname = ${finalFieldName}
              AND NOT i.indisprimary
              AND NOT EXISTS (
                SELECT 1
                FROM pg_catalog.pg_constraint con
                WHERE con.conindid = i.indexrelid
                  AND con.contype IN ('p', 'u')
              )
          `.execute(trx);

          if (input.indexed === true) {
            if (existingIndexes.rows.length === 0) {
              const idxName = await allocateSchemaObjectName(
                trx,
                schemaName,
                buildSafeIdentifierBase(['idx', table.name, finalFieldName]),
              );
              await sql`
                CREATE INDEX ${sql.id(idxName)}
                ON ${sql.id(schemaName, table.name)} (${sql.id(finalFieldName)})
              `.execute(trx);
            }
          } else {
            for (const idxRow of existingIndexes.rows) {
              const validIdx = assertValidIdentifier(idxRow.index_name);
              await sql`DROP INDEX ${sql.id(schemaName, validIdx)}`.execute(trx);
            }
          }
        }
      });

      const refreshed = await deps.refreshSchema();
      const snapshot = await inspectManagedSchema(deps.dbClient, refreshed, {
        enableSystemTables,
      });
      return findColumnInSnapshot(snapshot, table.name, finalFieldName);
    },

    async deleteField(
      rawTableName: string,
      rawFieldName: string,
      options?: DeleteFieldOptions,
    ): Promise<DeleteFieldResult> {
      const schemaRegistry = deps.getSchemaRegistry();
      const schemaName = schemaRegistry.schemaName;
      const table = resolveWritableUserTable(schemaRegistry, rawTableName);
      const fieldName = assertValidIdentifier(rawFieldName, 'Field name');
      const existingCol = table.columns.get(fieldName);

      if (!existingCol) {
        throw new AppError(
          'NOT_FOUND',
          `Field "${fieldName}" not found on table "${table.name}"`,
          { table: table.name, field: fieldName },
        );
      }

      if (existingCol.isPrimaryKey || table.primaryKey.includes(fieldName)) {
        throw new AppError(
          'BAD_REQUEST',
          `Cannot drop primary key column "${fieldName}"`,
          { table: table.name, field: fieldName },
        );
      }

      await deps.dbClient.withTimeout(async (trx) => {
        const countRes = await sql<{ cnt: string }>`
          SELECT count(*)::bigint AS cnt
          FROM ${sql.id(schemaName, table.name)}
        `.execute(trx);

        const cnt = countRes.rows[0]?.cnt ?? '0';
        if (BigInt(cnt) > 0n && options?.confirmDelete !== true) {
          throw new AppError(
            'CONFLICT',
            `Table "${table.name}" contains ${cnt} row(s); pass confirmDelete: true to delete field "${fieldName}"`,
            {
              table: table.name,
              field: fieldName,
              rowCount: Number(cnt),
            },
          );
        }

        await sql`
          ALTER TABLE ${sql.id(schemaName, table.name)}
          DROP COLUMN ${sql.id(fieldName)}
        `.execute(trx);

        if (existingCol.isEnum) {
          await cleanupOrphanedEnumTypes(trx, schemaName, [existingCol.udtName]);
        }
      });

      await deps.refreshSchema();
      return {
        deleted: true,
        table: table.name,
        field: fieldName,
      };
    },

    async createRelationship(
      rawInput: CreateRelationshipRequest,
    ): Promise<CreateRelationshipResult> {
      const input = assertPlainObject(rawInput);
      const schemaRegistry = deps.getSchemaRegistry();
      const schemaName = schemaRegistry.schemaName;

      if (input.kind === 'many-to-one') {
        const srcTable = resolveWritableUserTable(schemaRegistry, input.sourceTable);
        const sourceColumn = assertValidIdentifier(input.sourceColumn, 'Source column');
        const targetTableName = assertValidIdentifier(input.targetTable, 'Target table');
        const dstTable = resolveReferencableTargetTable(
          schemaRegistry,
          targetTableName,
          enableSystemTables,
        );
        const targetColumn = resolveTargetColumnName(dstTable, input.targetColumn);
        const targetColSchema = dstTable.columns.get(targetColumn);
        if (!targetColSchema) {
          throw new AppError(
            'NOT_FOUND',
            `Column "${targetColumn}" not found on table "${dstTable.name}"`,
          );
        }

        if (input.nullable !== undefined && typeof input.nullable !== 'boolean') {
          throw new AppError('BAD_REQUEST', 'nullable must be a boolean');
        }
        const nullable = input.nullable !== false;
        const onDelete = assertMutableOnDelete(input.onDelete);

        if (onDelete === 'set_null' && !nullable) {
          throw new AppError(
            'BAD_REQUEST',
            'onDelete: "set_null" requires nullable !== false',
          );
        }

        const existingSrcCol = srcTable.columns.get(sourceColumn);
        if (existingSrcCol && onDelete === 'set_null' && !existingSrcCol.isNullable) {
          throw new AppError(
            'BAD_REQUEST',
            `Existing column "${srcTable.name}.${sourceColumn}" is NOT NULL and cannot use onDelete: "set_null"`,
          );
        }

        const duplicateFk = srcTable.foreignKeys.find(
          (fk) =>
            fk.columns.length === 1 &&
            fk.columns[0] === sourceColumn &&
            fk.referencedTable === dstTable.name &&
            fk.referencedColumns.length === 1 &&
            fk.referencedColumns[0] === targetColumn,
        );
        if (duplicateFk) {
          throw new AppError(
            'CONFLICT',
            `Foreign key on "${srcTable.name}.${sourceColumn}" referencing "${dstTable.name}.${targetColumn}" already exists`,
            {
              table: srcTable.name,
              column: sourceColumn,
              constraintName: duplicateFk.constraintName,
            },
          );
        }

        const createdConstraintName = await deps.dbClient.withTimeout(async (trx) => {
          if (!existingSrcCol) {
            const fkColTypeSql = buildMatchingFkColumnTypeSql(
              schemaName,
              targetColSchema,
            );
            const nullabilitySql = nullable ? sql`NULL` : sql`NOT NULL`;
            await sql`
              ALTER TABLE ${sql.id(schemaName, srcTable.name)}
              ADD COLUMN ${sql.id(sourceColumn)} ${fkColTypeSql} ${nullabilitySql}
            `.execute(trx);
          }

          const fkConName = await allocateSchemaObjectName(
            trx,
            schemaName,
            buildSafeIdentifierBase([srcTable.name, sourceColumn, 'fkey']),
          );
          const onDeleteSql = buildOnDeleteSql(onDelete);

          await sql`
            ALTER TABLE ${sql.id(schemaName, srcTable.name)}
            ADD CONSTRAINT ${sql.id(fkConName)}
            FOREIGN KEY (${sql.id(sourceColumn)})
            REFERENCES ${sql.id(schemaName, dstTable.name)}(${sql.id(targetColumn)})
            ON DELETE ${onDeleteSql}
          `.execute(trx);

          const coveringCheck = await sql<{ found: number }>`
            SELECT 1 AS found
            FROM pg_catalog.pg_index i
            JOIN pg_catalog.pg_class c ON c.oid = i.indrelid
            JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
            JOIN pg_catalog.pg_am am ON am.oid = ic.relam
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
            JOIN pg_catalog.pg_attribute a
              ON a.attrelid = i.indrelid AND a.attnum = k.attnum
            WHERE n.nspname = ${schemaName}
              AND c.relname = ${srcTable.name}
              AND am.amname = 'btree'
              AND i.indisvalid
              AND i.indisready
              AND i.indpred IS NULL
              AND i.indnkeyatts >= 1
              AND k.ord = 1
              AND k.attnum > 0
              AND a.attname = ${sourceColumn}
            LIMIT 1
          `.execute(trx);

          if (coveringCheck.rows.length === 0) {
            const indexName = await allocateSchemaObjectName(
              trx,
              schemaName,
              buildSafeIdentifierBase(['idx', srcTable.name, sourceColumn]),
            );
            await sql`
              CREATE INDEX ${sql.id(indexName)}
              ON ${sql.id(schemaName, srcTable.name)} (${sql.id(sourceColumn)})
            `.execute(trx);
          }

          return fkConName;
        });

        const refreshed = await deps.refreshSchema();
        const refreshedSrc = refreshed.tables.get(srcTable.name);
        const relations = refreshedSrc
          ? Array.from(refreshedSrc.relations.values()).filter(
              (rel) =>
                rel.kind === 'many-to-one' &&
                rel.sourceColumn === sourceColumn &&
                rel.targetTable === dstTable.name,
            )
          : [];

        return {
          kind: 'many-to-one',
          sourceTable: srcTable.name,
          sourceColumn,
          targetTable: dstTable.name,
          targetColumn,
          constraintName: createdConstraintName,
          onDelete,
          relations,
        };
      }

      if (input.kind === 'many-to-many') {
        const srcTableName = assertValidIdentifier(input.sourceTable, 'Source table');
        const dstTableName = assertValidIdentifier(input.targetTable, 'Target table');

        const srcTable = resolveReferencableTargetTable(
          schemaRegistry,
          srcTableName,
          enableSystemTables,
        );
        const dstTable = resolveReferencableTargetTable(
          schemaRegistry,
          dstTableName,
          enableSystemTables,
        );

        const srcPkName = resolveTargetColumnName(srcTable, undefined);
        const dstPkName = resolveTargetColumnName(dstTable, undefined);
        const srcPkCol = srcTable.columns.get(srcPkName);
        const dstPkCol = dstTable.columns.get(dstPkName);
        if (!srcPkCol || !dstPkCol) {
          throw new AppError('BAD_REQUEST', 'Primary key metadata missing');
        }

        const rawJunctionName =
          input.junctionTable !== undefined
            ? input.junctionTable
            : `${srcTable.name}_${dstTable.name}`;
        const junctionTable = assertValidUserTableName(rawJunctionName, 'Junction table');

        if (schemaRegistry.tables.has(junctionTable)) {
          throw new AppError(
            'CONFLICT',
            `Junction table "${junctionTable}" already exists`,
            { table: junctionTable },
          );
        }

        const isSelfM2M = srcTable.name === dstTable.name;
        const singularSrc = singularizeIdentifier(srcTable.name);
        const singularDst = singularizeIdentifier(dstTable.name);

        let defaultSrcCol = isSelfM2M ? `source_${singularSrc}_id` : `${singularSrc}_id`;
        let defaultDstCol = isSelfM2M ? `target_${singularDst}_id` : `${singularDst}_id`;

        if (defaultSrcCol === defaultDstCol) {
          defaultSrcCol = `source_${defaultSrcCol}`;
          defaultDstCol = `target_${defaultDstCol}`;
        }

        const sourceColumn = assertValidIdentifier(
          input.sourceColumn ?? defaultSrcCol,
          'Source column',
        );
        const targetColumn = assertValidIdentifier(
          input.targetColumn ?? defaultDstCol,
          'Target column',
        );

        if (sourceColumn === targetColumn) {
          throw new AppError(
            'BAD_REQUEST',
            'sourceColumn and targetColumn on junction table must be distinct',
          );
        }

        await deps.dbClient.withTimeout(async (trx) => {
          const existsCheck = await sql<{ found: number }>`
            SELECT 1 AS found
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = ${schemaName}
              AND c.relname = ${junctionTable}
            LIMIT 1
          `.execute(trx);

          if (existsCheck.rows.length > 0) {
            throw new AppError(
              'CONFLICT',
              `Junction table "${junctionTable}" already exists`,
              { table: junctionTable },
            );
          }

          const srcFkTypeSql = buildMatchingFkColumnTypeSql(schemaName, srcPkCol);
          const dstFkTypeSql = buildMatchingFkColumnTypeSql(schemaName, dstPkCol);

          const srcConName = await allocateSchemaObjectName(
            trx,
            schemaName,
            buildSafeIdentifierBase([junctionTable, sourceColumn, 'fkey']),
          );
          const dstConName = await allocateSchemaObjectName(
            trx,
            schemaName,
            buildSafeIdentifierBase([junctionTable, targetColumn, 'fkey']),
          );

          await sql`
            CREATE TABLE ${sql.id(schemaName, junctionTable)} (
              ${sql.id(sourceColumn)} ${srcFkTypeSql} NOT NULL,
              ${sql.id(targetColumn)} ${dstFkTypeSql} NOT NULL,
              PRIMARY KEY (${sql.id(sourceColumn)}, ${sql.id(targetColumn)}),
              CONSTRAINT ${sql.id(srcConName)}
                FOREIGN KEY (${sql.id(sourceColumn)})
                REFERENCES ${sql.id(schemaName, srcTable.name)}(${sql.id(srcPkName)})
                ON DELETE CASCADE,
              CONSTRAINT ${sql.id(dstConName)}
                FOREIGN KEY (${sql.id(targetColumn)})
                REFERENCES ${sql.id(schemaName, dstTable.name)}(${sql.id(dstPkName)})
                ON DELETE CASCADE
            )
          `.execute(trx);

          const targetIndexName = await allocateSchemaObjectName(
            trx,
            schemaName,
            buildSafeIdentifierBase(['idx', junctionTable, targetColumn]),
          );
          await sql`
            CREATE INDEX ${sql.id(targetIndexName)}
            ON ${sql.id(schemaName, junctionTable)} (${sql.id(targetColumn)})
          `.execute(trx);
        });

        const refreshed = await deps.refreshSchema();
        const relations: RelationSchema[] = [];
        const refreshedSrc = refreshed.tables.get(srcTable.name);
        if (refreshedSrc) {
          for (const rel of refreshedSrc.relations.values()) {
            if (rel.kind === 'many-to-many' && rel.junctionTable === junctionTable) {
              relations.push(rel);
            }
          }
        }
        if (dstTable.name !== srcTable.name) {
          const refreshedDst = refreshed.tables.get(dstTable.name);
          if (refreshedDst) {
            for (const rel of refreshedDst.relations.values()) {
              if (rel.kind === 'many-to-many' && rel.junctionTable === junctionTable) {
                relations.push(rel);
              }
            }
          }
        }

        return {
          kind: 'many-to-many',
          sourceTable: srcTable.name,
          targetTable: dstTable.name,
          junctionTable,
          sourceColumn,
          targetColumn,
          relations,
        };
      }

      throw new AppError(
        'BAD_REQUEST',
        'Relationship kind must be "many-to-one" or "many-to-many"',
        { kind: input.kind },
      );
    },

    async deleteRelationship(
      rawTableName: string,
      rawConstraintName: string,
      options?: DeleteRelationshipOptions,
    ): Promise<DeleteRelationshipResult> {
      const schemaRegistry = deps.getSchemaRegistry();
      const schemaName = schemaRegistry.schemaName;
      const table = resolveWritableUserTable(schemaRegistry, rawTableName);
      const constraintName = assertValidIdentifier(rawConstraintName, 'Constraint name');

      const fk = table.foreignKeys.find((f) => f.constraintName === constraintName);
      if (!fk) {
        throw new AppError(
          'NOT_FOUND',
          `Foreign key constraint "${constraintName}" not found on table "${table.name}"`,
          { table: table.name, constraintName },
        );
      }

      const singleFkCol =
        options?.dropColumn === true && fk.columns.length === 1
          ? fk.columns[0]
          : undefined;

      if (singleFkCol && table.primaryKey.includes(singleFkCol)) {
        throw new AppError(
          'BAD_REQUEST',
          `Cannot drop primary key column "${singleFkCol}"`,
          { table: table.name, field: singleFkCol },
        );
      }

      await deps.dbClient.withTimeout(async (trx) => {
        if (singleFkCol) {
          const countRes = await sql<{ cnt: string }>`
            SELECT count(*)::bigint AS cnt
            FROM ${sql.id(schemaName, table.name)}
          `.execute(trx);
          const cnt = countRes.rows[0]?.cnt ?? '0';
          if (BigInt(cnt) > 0n && options?.confirmDelete !== true) {
            throw new AppError(
              'CONFLICT',
              `Table "${table.name}" contains ${cnt} row(s); pass confirmDelete: true to drop column "${singleFkCol}"`,
              {
                table: table.name,
                constraintName,
                field: singleFkCol,
                rowCount: Number(cnt),
              },
            );
          }
        }

        await sql`
          ALTER TABLE ${sql.id(schemaName, table.name)}
          DROP CONSTRAINT ${sql.id(constraintName)}
        `.execute(trx);

        if (singleFkCol) {
          await sql`
            ALTER TABLE ${sql.id(schemaName, table.name)}
            DROP COLUMN ${sql.id(singleFkCol)}
          `.execute(trx);
        }
      });

      await deps.refreshSchema();
      return {
        deleted: true,
        table: table.name,
        constraintName,
        droppedColumn: singleFkCol ?? null,
      };
    },
  };
}
