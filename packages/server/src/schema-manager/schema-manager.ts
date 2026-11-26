import { sql, type RawBuilder, type Transaction } from 'kysely';
import { INTERNAL_SYSTEM_TABLES, isWriteOnlyColumn } from '../access/access-gate.js';
import type { DatabaseClient, DynamicDatabase } from '../db/database-types.js';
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

const SYSTEM_PREFIX = 'system_';
const SCHEMA_DDL_LOCK_TIMEOUT = '3000ms';
const SCHEMA_DDL_LOCK_NAMESPACE = 'baas_schema_ddl';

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

interface RawFkActionRow {
  table_name: string;
  constraint_name: string;
  conf_del_type: string;
}

interface RawSingleBtreeIndexRow {
  table_name: string;
  index_name: string;
  column_name: string;
}

interface RawSingleUniqueObjectRow {
  table_name: string;
  column_name: string;
  object_name: string;
  kind: 'constraint' | 'index';
}

interface ColumnLookupFilter {
  tableName: string;
  columnName: string;
}

async function querySingleColumnNonUniqueBtreeIndexes(
  trx: Transaction<DynamicDatabase>,
  schemaName: string,
  filter?: ColumnLookupFilter,
): Promise<RawSingleBtreeIndexRow[]> {
  const columnPredicate = filter
    ? sql`AND c.relname = ${filter.tableName} AND a.attname = ${filter.columnName}`
    : sql``;

  const res = await sql<RawSingleBtreeIndexRow>`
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
      AND NOT i.indisunique
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint con
        WHERE con.conindid = i.indexrelid
      )
      ${columnPredicate}
  `.execute(trx);

  return res.rows;
}

async function querySingleColumnUniqueObjects(
  trx: Transaction<DynamicDatabase>,
  schemaName: string,
  filter?: ColumnLookupFilter,
): Promise<RawSingleUniqueObjectRow[]> {
  const columnPredicate = filter
    ? sql`AND c.relname = ${filter.tableName} AND a.attname = ${filter.columnName}`
    : sql``;

  const res = await sql<RawSingleUniqueObjectRow>`
    SELECT
      c.relname AS table_name,
      a.attname::text AS column_name,
      con.conname AS object_name,
      'constraint'::text AS kind
    FROM pg_catalog.pg_constraint con
    JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_catalog.pg_attribute a
      ON a.attrelid = c.oid AND a.attnum = k.attnum
    WHERE n.nspname = ${schemaName}
      AND c.relkind IN ('r', 'p', 'v')
      AND con.contype = 'u'
      AND cardinality(con.conkey) = 1
      AND k.ord = 1
      ${columnPredicate}

    UNION ALL

    SELECT
      c.relname AS table_name,
      a.attname::text AS column_name,
      ic.relname AS object_name,
      'index'::text AS kind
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
      AND i.indisunique
      AND NOT i.indisprimary
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint con
        WHERE con.conindid = i.indexrelid
      )
      ${columnPredicate}
  `.execute(trx);

  return res.rows;
}

async function acquireSchemaDdlLock(
  trx: Transaction<DynamicDatabase>,
  schemaName: string,
): Promise<void> {
  await sql`SELECT set_config('lock_timeout', ${SCHEMA_DDL_LOCK_TIMEOUT}, true)`.execute(
    trx,
  );
  await sql`SELECT pg_advisory_xact_lock(hashtext(${SCHEMA_DDL_LOCK_NAMESPACE}), hashtext(${schemaName}))`.execute(
    trx,
  );
}

interface LiveSchemaState {
  registry: SchemaRegistry;
  singleUniqueColumns: ReadonlySet<string>;
  allRelationNames: ReadonlySet<string>;
}

interface LiveClassRow {
  relname: string;
  relkind: string;
}

interface LiveColumnRow {
  table_name: string;
  column_name: string;
  not_null: boolean;
  has_def: boolean;
  att_identity: string;
  type_oid: string;
  udt_name: string;
  typ_type: string;
  typ_category: string;
  data_type: string;
  has_attrdef: boolean;
}

interface LiveEnumRow {
  type_oid: string;
  enum_label: string;
}

interface LiveConstraintRow {
  constraint_name: string;
  constraint_type: string;
  table_name: string;
  key_columns: string[];
  ref_table_name: string | null;
  ref_columns: string[];
}

function mapLiveColumnJsonType(
  udtName: string,
  typCategory: string,
): { jsonType: ColumnSchema['jsonType']; isLargeInteger: boolean } {
  if (udtName.startsWith('_') || typCategory === 'A') {
    return { jsonType: 'array', isLargeInteger: false };
  }

  switch (udtName) {
    case 'int2':
    case 'int4':
      return { jsonType: 'integer', isLargeInteger: false };
    case 'int8':
      return { jsonType: 'string', isLargeInteger: true };
    case 'float4':
    case 'float8':
    case 'numeric':
      return { jsonType: 'number', isLargeInteger: false };
    case 'bool':
      return { jsonType: 'boolean', isLargeInteger: false };
    case 'json':
    case 'jsonb':
      return { jsonType: 'object', isLargeInteger: false };
    default:
      return { jsonType: 'string', isLargeInteger: false };
  }
}

async function loadLiveSchemaState(
  trx: Transaction<DynamicDatabase>,
  schemaName: string,
): Promise<LiveSchemaState> {
  const classesRes = await sql<LiveClassRow>`
    SELECT c.relname AS relname, c.relkind AS relkind
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ${schemaName}
    ORDER BY c.relname ASC
  `.execute(trx);

  const columnsRes = await sql<LiveColumnRow>`
    SELECT
      c.relname AS table_name,
      a.attname AS column_name,
      a.attnotnull AS not_null,
      a.atthasdef AS has_def,
      a.attidentity AS att_identity,
      COALESCE(bt.oid, t.oid)::text AS type_oid,
      COALESCE(bt.typname, t.typname) AS udt_name,
      COALESCE(bt.typtype, t.typtype) AS typ_type,
      COALESCE(bt.typcategory, t.typcategory) AS typ_category,
      CASE
        WHEN COALESCE(bt.typtype, t.typtype) = 'e' THEN 'USER-DEFINED'
        WHEN COALESCE(bt.typcategory, t.typcategory) = 'A' THEN 'ARRAY'
        WHEN tn.nspname <> 'pg_catalog' THEN 'USER-DEFINED'
        ELSE pg_catalog.format_type(COALESCE(bt.oid, a.atttypid), NULL)
      END AS data_type,
      (d.oid IS NOT NULL) AS has_attrdef
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
    JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
    LEFT JOIN pg_catalog.pg_type bt
      ON bt.oid = CASE WHEN t.typtype = 'd' THEN t.typbasetype ELSE NULL END
    JOIN pg_catalog.pg_namespace tn
      ON tn.oid = COALESCE(bt.typnamespace, t.typnamespace)
    LEFT JOIN pg_catalog.pg_attrdef d
      ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE n.nspname = ${schemaName}
      AND c.relkind IN ('r', 'p', 'v')
      AND a.attnum > 0
      AND NOT a.attisdropped
    ORDER BY c.relname ASC, a.attnum ASC
  `.execute(trx);

  const enumsRes = await sql<LiveEnumRow>`
    SELECT
      e.enumtypid::text AS type_oid,
      e.enumlabel AS enum_label
    FROM pg_catalog.pg_enum e
    JOIN pg_catalog.pg_type t ON t.oid = e.enumtypid
    JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = ${schemaName}
    ORDER BY e.enumtypid, e.enumsortorder ASC
  `.execute(trx);

  const constraintsRes = await sql<LiveConstraintRow>`
    SELECT
      con.conname AS constraint_name,
      con.contype AS constraint_type,
      c.relname AS table_name,
      ARRAY(
        SELECT a.attname::text
        FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_catalog.pg_attribute a
          ON a.attrelid = con.conrelid AND a.attnum = k.attnum
        ORDER BY k.ord
      ) AS key_columns,
      fc.relname AS ref_table_name,
      CASE
        WHEN con.contype = 'f' THEN ARRAY(
          SELECT a.attname::text
          FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord)
          JOIN pg_catalog.pg_attribute a
            ON a.attrelid = con.confrelid AND a.attnum = k.attnum
          ORDER BY k.ord
        )
        ELSE ARRAY[]::text[]
      END AS ref_columns
    FROM pg_catalog.pg_constraint con
    JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_catalog.pg_class fc ON fc.oid = con.confrelid
    WHERE n.nspname = ${schemaName}
      AND c.relkind IN ('r', 'p', 'v')
      AND con.contype IN ('p', 'f')
    ORDER BY c.relname ASC, con.conname ASC
  `.execute(trx);

  const uniqueObjects = await querySingleColumnUniqueObjects(trx, schemaName);

  const allRelationNames = new Set<string>();
  const tableRows: LiveClassRow[] = [];
  for (const row of classesRes.rows) {
    allRelationNames.add(row.relname);
    if (row.relkind === 'r' || row.relkind === 'p' || row.relkind === 'v') {
      tableRows.push(row);
    }
  }

  const enumMap = new Map<string, string[]>();
  for (const row of enumsRes.rows) {
    let list = enumMap.get(row.type_oid);
    if (!list) {
      list = [];
      enumMap.set(row.type_oid, list);
    }
    list.push(row.enum_label);
  }

  const pkMap = new Map<string, string[]>();
  for (const row of constraintsRes.rows) {
    if (row.constraint_type === 'p') {
      pkMap.set(row.table_name, row.key_columns);
    }
  }

  const columnsByTable = new Map<string, Map<string, ColumnSchema>>();
  for (const row of columnsRes.rows) {
    let colMap = columnsByTable.get(row.table_name);
    if (!colMap) {
      colMap = new Map<string, ColumnSchema>();
      columnsByTable.set(row.table_name, colMap);
    }

    const tablePk = pkMap.get(row.table_name) ?? [];
    const isPrimaryKey = tablePk.includes(row.column_name);
    const isEnum = row.typ_type === 'e';
    const enumValues = isEnum ? (enumMap.get(row.type_oid) ?? []) : undefined;
    const { jsonType, isLargeInteger } = mapLiveColumnJsonType(
      row.udt_name,
      row.typ_category,
    );
    const hasDefault =
      (row.has_def && row.has_attrdef) ||
      row.att_identity === 'a' ||
      row.att_identity === 'd';

    colMap.set(row.column_name, {
      name: row.column_name,
      dataType: row.data_type,
      udtName: row.udt_name,
      jsonType,
      isNullable: !row.not_null,
      hasDefault,
      isPrimaryKey,
      isEnum,
      ...(enumValues !== undefined ? { enumValues } : {}),
      isLargeInteger,
    });
  }

  const tables = new Map<string, TableSchema>();
  const userRouteMap = new Map<string, TableSchema>();
  const systemRouteMap = new Map<string, TableSchema>();

  for (const row of tableRows) {
    const name = row.relname;
    const isSystem = name.startsWith(SYSTEM_PREFIX);
    const isInternal = INTERNAL_SYSTEM_TABLES.has(name);
    const isView = row.relkind === 'v';
    const routeSlug = isSystem ? name.slice(SYSTEM_PREFIX.length) : name;
    const routePath = isSystem ? `/system/${routeSlug}` : `/${routeSlug}`;

    const tableSchema: TableSchema = {
      name,
      schemaName,
      routePath,
      routeSlug,
      isSystem,
      isView,
      isInternal,
      primaryKey: pkMap.get(name) ?? [],
      columns: columnsByTable.get(name) ?? new Map<string, ColumnSchema>(),
      foreignKeys: [],
      relations: new Map<string, RelationSchema>(),
    };

    tables.set(name, tableSchema);
    if (!isInternal) {
      if (isSystem) {
        systemRouteMap.set(routeSlug, tableSchema);
      } else {
        userRouteMap.set(routeSlug, tableSchema);
      }
    }
  }

  for (const row of constraintsRes.rows) {
    if (row.constraint_type !== 'f' || !row.ref_table_name) {
      continue;
    }
    const sourceTable = tables.get(row.table_name);
    if (!sourceTable) {
      continue;
    }
    sourceTable.foreignKeys.push({
      constraintName: row.constraint_name,
      columns: row.key_columns,
      referencedTable: row.ref_table_name,
      referencedColumns: row.ref_columns,
      hasCoveringIndex: true,
    });
  }

  const singleUniqueColumns = new Set<string>();
  for (const uRow of uniqueObjects) {
    singleUniqueColumns.add(`${uRow.table_name}.${uRow.column_name}`);
  }

  return {
    registry: {
      schemaName,
      tables,
      userRouteMap,
      systemRouteMap,
      warnings: [],
      refreshedAt: new Date().toISOString(),
    },
    singleUniqueColumns,
    allRelationNames,
  };
}

interface PolicyRulesUpdateRow {
  id: string;
  rules: unknown;
}

function parseRulesJsonArray(raw: unknown): unknown[] {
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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function syncSystemPoliciesForTableChange(
  trx: Transaction<DynamicDatabase>,
  schemaName: string,
  liveRegistry: SchemaRegistry,
  enableSystemTables: boolean,
  targetTableName: string,
  replacementTableName: string | null,
): Promise<void> {
  if (!enableSystemTables) {
    return;
  }

  const policiesTable = liveRegistry.tables.get('system_policies');
  if (
    !policiesTable ||
    policiesTable.isView ||
    !policiesTable.columns.has('id') ||
    !policiesTable.columns.has('rules')
  ) {
    return;
  }

  const matchingRes = await sql<PolicyRulesUpdateRow>`
    SELECT id::text AS id, rules
    FROM ${sql.id(schemaName, 'system_policies')}
    WHERE jsonb_typeof(rules) = 'array'
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements(rules) AS elem
        WHERE jsonb_typeof(elem) = 'object'
          AND elem->>'table' = ${targetTableName}
      )
    FOR UPDATE
  `.execute(trx);

  for (const row of matchingRes.rows) {
    const currentRules = parseRulesJsonArray(row.rules);
    const nextRules =
      replacementTableName === null
        ? currentRules.filter(
            (entry) => !(isPlainRecord(entry) && entry.table === targetTableName),
          )
        : currentRules.map((entry) =>
            isPlainRecord(entry) && entry.table === targetTableName
              ? { ...entry, table: replacementTableName }
              : entry,
          );

    await sql`
      UPDATE ${sql.id(schemaName, 'system_policies')}
      SET rules = ${JSON.stringify(nextRules)}::jsonb
      WHERE id::text = ${row.id}
    `.execute(trx);
  }
}

function extractPgEnumDefaultLabel(defaultExpr: string): string | null {
  let trimmed = defaultExpr.trim();
  while (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    const inner = trimmed.slice(1, -1).trim();
    if (inner.length === 0) {
      break;
    }
    trimmed = inner;
  }

  const isEscapeString = trimmed.startsWith("E'") || trimmed.startsWith("e'");
  if (!trimmed.startsWith("'") && !isEscapeString) {
    return null;
  }

  let idx = isEscapeString ? 2 : 1;
  let label = '';
  let closed = false;

  while (idx < trimmed.length) {
    const ch = trimmed[idx];
    if (isEscapeString && ch === '\\') {
      const next = trimmed[idx + 1];
      if (next === undefined) {
        return null;
      }
      label += next;
      idx += 2;
      continue;
    }
    if (ch === "'") {
      if (trimmed[idx + 1] === "'") {
        label += "'";
        idx += 2;
        continue;
      }
      idx += 1;
      closed = true;
      break;
    }
    if (ch !== undefined) {
      label += ch;
    }
    idx += 1;
  }

  if (!closed) {
    return null;
  }

  const remainder = trimmed.slice(idx).trim();
  if (remainder.length > 0 && !/^::[a-zA-Z0-9_."]+$/.test(remainder)) {
    return null;
  }

  return label;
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

    const fkActionsRes = await sql<RawFkActionRow>`
      SELECT
        c.relname AS table_name,
        con.conname AS constraint_name,
        con.confdeltype AS conf_del_type
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = ${schemaName}
        AND c.relkind IN ('r', 'p', 'v')
        AND con.contype = 'f'
    `.execute(trx);

    const uniqueObjects = await querySingleColumnUniqueObjects(trx, schemaName);
    const nonUniqueIndexes = await querySingleColumnNonUniqueBtreeIndexes(
      trx,
      schemaName,
    );

    return {
      defaults: defaultsRes.rows,
      fkActions: fkActionsRes.rows,
      uniqueObjects,
      indexes: nonUniqueIndexes,
    };
  });

  const defaultsMap = new Map<string, string | null>();
  for (const row of extraCatalog.defaults) {
    defaultsMap.set(`${row.table_name}.${row.column_name}`, row.default_expr);
  }

  const singleUniqueColumns = new Set<string>();
  for (const uRow of extraCatalog.uniqueObjects) {
    singleUniqueColumns.add(`${uRow.table_name}.${uRow.column_name}`);
  }

  const fkOnDeleteMap = new Map<string, ForeignKeyDeleteAction>();
  for (const row of extraCatalog.fkActions) {
    fkOnDeleteMap.set(
      `${row.table_name}.${row.constraint_name}`,
      mapPgConfDelType(row.conf_del_type),
    );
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

function resolveForeignKeyOnDelete(
  rawOnDelete: unknown,
  targetTableName: string,
  isSourceColumnNullable: boolean,
  fieldLabel?: string,
): MutableForeignKeyOnDelete {
  if (targetTableName === 'system_users') {
    if (rawOnDelete === undefined) {
      return isSourceColumnNullable ? 'set_null' : 'cascade';
    }
    const parsed = assertMutableOnDelete(rawOnDelete);
    if (parsed === 'restrict') {
      throw new AppError(
        'BAD_REQUEST',
        'Foreign keys referencing "system_users" cannot use onDelete: "restrict"; use "cascade" or "set_null"',
        { targetTable: targetTableName, onDelete: parsed },
      );
    }
    if (parsed === 'set_null' && !isSourceColumnNullable) {
      throw new AppError(
        'BAD_REQUEST',
        fieldLabel
          ? `Field "${fieldLabel}" must be nullable when onDelete is "set_null"`
          : 'onDelete: "set_null" requires nullable !== false',
      );
    }
    return parsed;
  }

  const parsed = assertMutableOnDelete(rawOnDelete);
  if (parsed === 'set_null' && !isSourceColumnNullable) {
    throw new AppError(
      'BAD_REQUEST',
      fieldLabel
        ? `Field "${fieldLabel}" must be nullable when onDelete is "set_null"`
        : 'onDelete: "set_null" requires nullable !== false',
    );
  }
  return parsed;
}

function assertTargetColumnIsUnique(
  targetTable: TableSchema,
  targetColumn: string,
  singleUniqueColumns: ReadonlySet<string>,
): void {
  const isSinglePk =
    targetTable.primaryKey.length === 1 && targetTable.primaryKey[0] === targetColumn;
  const isSingleUnique = singleUniqueColumns.has(`${targetTable.name}.${targetColumn}`);

  if (!isSinglePk && !isSingleUnique) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Referenced column "${targetTable.name}.${targetColumn}" must have a primary key or unique constraint`,
      { table: targetTable.name, column: targetColumn },
    );
  }
}

function normalizeCreateFieldSpec(
  rawInput: unknown,
  schemaRegistry: SchemaRegistry,
  enableSystemTables: boolean,
  singleUniqueColumns: ReadonlySet<string>,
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

    if (selfTableContext && targetTableName === selfTableContext.name) {
      const onDelete = resolveForeignKeyOnDelete(
        rawRef.onDelete,
        targetTableName,
        nullable,
        name,
      );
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
      const onDelete = resolveForeignKeyOnDelete(
        rawRef.onDelete,
        targetTable.name,
        nullable,
        name,
      );
      const targetColumn = resolveTargetColumnName(targetTable, rawRef.column);
      assertTargetColumnIsUnique(targetTable, targetColumn, singleUniqueColumns);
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
    indexed: !unique && (indexed || reference !== undefined),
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
  if (
    targetTableName.toLowerCase().startsWith(SYSTEM_PREFIX) &&
    targetTableName !== 'system_users'
  ) {
    throw new AppError(
      'RESERVED_TABLE',
      `Cannot reference reserved system table "${targetTableName}"; only "system_users" may be referenced`,
      { table: targetTableName },
    );
  }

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

function buildDefaultManyToManyJunctionName(
  srcTableName: string,
  cleanDstTableName: string,
): string {
  if (srcTableName.length + 1 + cleanDstTableName.length <= 63) {
    return buildSafeIdentifierBase([srcTableName, cleanDstTableName], 63);
  }
  return buildSafeIdentifierBase(
    [srcTableName.slice(0, 31), cleanDstTableName.slice(0, 31)],
    63,
  );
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
      const schemaName = deps.getSchemaRegistry().schemaName;

      const tableName = assertValidUserTableName(input.name, 'Table name');
      const pkKind = assertPrimaryKeyKind(input.primaryKey);

      if (input.timestamps !== undefined && typeof input.timestamps !== 'boolean') {
        throw new AppError('BAD_REQUEST', 'timestamps must be a boolean');
      }
      const includeTimestamps = input.timestamps !== false;

      if (input.fields !== undefined && !Array.isArray(input.fields)) {
        throw new AppError('BAD_REQUEST', 'fields must be an array');
      }
      const rawFields: unknown[] = input.fields ?? [];

      await deps.dbClient.withTimeout(async (trx) => {
        await acquireSchemaDdlLock(trx, schemaName);
        const {
          registry: liveRegistry,
          singleUniqueColumns,
          allRelationNames,
        } = await loadLiveSchemaState(trx, schemaName);

        if (liveRegistry.tables.has(tableName) || allRelationNames.has(tableName)) {
          throw new AppError('CONFLICT', `Table "${tableName}" already exists`, {
            table: tableName,
          });
        }

        const seenColumns = new Set<string>(['id']);
        if (includeTimestamps) {
          seenColumns.add('created_at');
          seenColumns.add('updated_at');
        }

        const normalizedFields: NormalizedFieldSpec[] = [];
        for (const rawField of rawFields) {
          const spec = normalizeCreateFieldSpec(
            rawField,
            liveRegistry,
            enableSystemTables,
            singleUniqueColumns,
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

        const reservedInBatch = new Set<string>([tableName]);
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
              reservedInBatch,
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
              reservedInBatch,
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
              reservedInBatch,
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
            reservedInBatch,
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
      const schemaName = deps.getSchemaRegistry().schemaName;

      const validatedOldName = assertValidUserTableName(rawTableName, 'Table name');
      const newName = assertValidUserTableName(input.newName, 'New table name');

      await deps.dbClient.withTimeout(async (trx) => {
        await acquireSchemaDdlLock(trx, schemaName);
        const { registry: liveRegistry, allRelationNames } = await loadLiveSchemaState(
          trx,
          schemaName,
        );

        const existingTable = resolveWritableUserTable(liveRegistry, validatedOldName);

        if (liveRegistry.tables.has(newName) || allRelationNames.has(newName)) {
          throw new AppError('CONFLICT', `Table "${newName}" already exists`, {
            table: newName,
          });
        }

        await sql`
          ALTER TABLE ${sql.id(schemaName, existingTable.name)}
          RENAME TO ${sql.id(newName)}
        `.execute(trx);

        await syncSystemPoliciesForTableChange(
          trx,
          schemaName,
          liveRegistry,
          enableSystemTables,
          existingTable.name,
          newName,
        );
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
      const schemaName = deps.getSchemaRegistry().schemaName;
      const validatedTableName = assertValidUserTableName(rawTableName, 'Table name');

      await deps.dbClient.withTimeout(async (trx) => {
        await acquireSchemaDdlLock(trx, schemaName);
        const { registry: liveRegistry } = await loadLiveSchemaState(trx, schemaName);
        const existingTable = resolveWritableUserTable(liveRegistry, validatedTableName);
        const tableName = existingTable.name;

        const enumTypesUsed: string[] = [];
        for (const col of existingTable.columns.values()) {
          if (col.isEnum) {
            enumTypesUsed.push(col.udtName);
          }
        }

        if (options?.confirmDelete !== true) {
          const countRes = await sql<{ cnt: string }>`
            SELECT count(*)::bigint AS cnt
            FROM ${sql.id(schemaName, tableName)}
          `.execute(trx);

          const cnt = countRes.rows[0]?.cnt ?? '0';
          if (BigInt(cnt) > 0n) {
            throw new AppError(
              'CONFLICT',
              `Table "${tableName}" contains ${cnt} row(s); pass confirmDelete: true to delete it`,
              { table: tableName, rowCount: Number(cnt) },
            );
          }
        }

        if (options?.cascade === true) {
          await sql`DROP TABLE ${sql.id(schemaName, tableName)} CASCADE`.execute(trx);
        } else {
          await sql`DROP TABLE ${sql.id(schemaName, tableName)}`.execute(trx);
        }

        await cleanupOrphanedEnumTypes(trx, schemaName, enumTypesUsed);

        await syncSystemPoliciesForTableChange(
          trx,
          schemaName,
          liveRegistry,
          enableSystemTables,
          tableName,
          null,
        );
      });

      await deps.refreshSchema();
      return {
        deleted: true,
        table: validatedTableName,
      };
    },

    async createField(
      rawTableName: string,
      rawInput: CreateFieldInput,
    ): Promise<ManagedColumnMetadata> {
      const schemaName = deps.getSchemaRegistry().schemaName;
      const validatedTableName = assertValidUserTableName(rawTableName, 'Table name');
      assertPlainObject(rawInput, 'Field definition');

      const createdFieldName = await deps.dbClient.withTimeout(async (trx) => {
        await acquireSchemaDdlLock(trx, schemaName);
        const { registry: liveRegistry, singleUniqueColumns } = await loadLiveSchemaState(
          trx,
          schemaName,
        );

        const table = resolveWritableUserTable(liveRegistry, validatedTableName);
        const spec = normalizeCreateFieldSpec(
          rawInput,
          liveRegistry,
          enableSystemTables,
          singleUniqueColumns,
        );

        if (table.columns.has(spec.name)) {
          throw new AppError(
            'CONFLICT',
            `Field "${spec.name}" already exists on table "${table.name}"`,
            { table: table.name, field: spec.name },
          );
        }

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

        return spec.name;
      });

      const refreshed = await deps.refreshSchema();
      const snapshot = await inspectManagedSchema(deps.dbClient, refreshed, {
        enableSystemTables,
      });
      return findColumnInSnapshot(snapshot, validatedTableName, createdFieldName);
    },

    async updateField(
      rawTableName: string,
      rawFieldName: string,
      rawInput: UpdateFieldRequest,
    ): Promise<ManagedColumnMetadata> {
      const input = assertPlainObject(rawInput);
      const schemaName = deps.getSchemaRegistry().schemaName;

      const validatedTableName = assertValidUserTableName(rawTableName, 'Table name');
      const fieldName = assertValidIdentifier(rawFieldName, 'Field name');

      const finalColumnName = await deps.dbClient.withTimeout(async (trx) => {
        await acquireSchemaDdlLock(trx, schemaName);
        const { registry: liveRegistry } = await loadLiveSchemaState(trx, schemaName);

        const table = resolveWritableUserTable(liveRegistry, validatedTableName);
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
        const hasEnumValues = input.enumValues !== undefined;
        const hasNullable = input.nullable !== undefined;
        const hasDefaultProp = Object.prototype.hasOwnProperty.call(
          input,
          'defaultValue',
        );
        const hasDefaultValue =
          hasDefaultProp &&
          input.defaultValue !== undefined &&
          input.defaultValue !== null;
        const shouldDropDefault = hasDefaultProp && input.defaultValue === null;
        const hasUnique = input.unique !== undefined;
        const hasIndexed = input.indexed !== undefined;

        if (
          !hasNewName &&
          !hasType &&
          !hasEnumValues &&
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

        let targetType: ManagedFieldType | undefined;
        let nextEnumValues: string[] | undefined;
        if (hasType) {
          targetType = assertManagedFieldType(input.type);
          if (targetType === 'enum') {
            nextEnumValues = validateEnumValues(input.enumValues);
          } else if (hasEnumValues) {
            throw new AppError(
              'BAD_REQUEST',
              'enumValues is only allowed when type is "enum"',
            );
          }
        } else if (hasEnumValues) {
          if (existingCol.isEnum) {
            targetType = 'enum';
            nextEnumValues = validateEnumValues(input.enumValues);
          } else {
            throw new AppError(
              'BAD_REQUEST',
              'Specify type: "enum" when updating enumValues',
            );
          }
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
          targetType ?? inferManagedFieldType(existingCol);
        const effectiveEnumValuesForDefault: readonly string[] | undefined =
          targetType === 'enum'
            ? nextEnumValues
            : targetType === undefined && existingCol.isEnum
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

        if (finalFieldName !== fieldName) {
          await sql`
            ALTER TABLE ${sql.id(schemaName, table.name)}
            RENAME COLUMN ${sql.id(fieldName)} TO ${sql.id(finalFieldName)}
          `.execute(trx);
        }

        let preservedEnumDefaultLabel: string | null = null;
        if (targetType !== undefined) {
          const existingDefRes = await sql<{ default_expr: string | null }>`
            SELECT pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS default_expr
            FROM pg_catalog.pg_attrdef d
            JOIN pg_catalog.pg_attribute a
              ON a.attrelid = d.adrelid AND a.attnum = d.adnum
            JOIN pg_catalog.pg_class c
              ON c.oid = d.adrelid
            JOIN pg_catalog.pg_namespace n
              ON n.oid = c.relnamespace
            WHERE n.nspname = ${schemaName}
              AND c.relname = ${table.name}
              AND a.attname = ${finalFieldName}
              AND a.attnum > 0
              AND NOT a.attisdropped
            LIMIT 1
          `.execute(trx);

          const oldDefaultExpr = existingDefRes.rows[0]?.default_expr ?? null;
          if (oldDefaultExpr !== null || shouldDropDefault) {
            await sql`
              ALTER TABLE ${sql.id(schemaName, table.name)}
              ALTER COLUMN ${sql.id(finalFieldName)} DROP DEFAULT
            `.execute(trx);
          }

          if (
            !hasDefaultValue &&
            !shouldDropDefault &&
            existingCol.isEnum &&
            targetType === 'enum' &&
            oldDefaultExpr !== null
          ) {
            const parsedLabel = extractPgEnumDefaultLabel(oldDefaultExpr);
            if (parsedLabel !== null && nextEnumValues?.includes(parsedLabel)) {
              preservedEnumDefaultLabel = parsedLabel;
            }
          }
        } else if (shouldDropDefault) {
          await sql`
            ALTER TABLE ${sql.id(schemaName, table.name)}
            ALTER COLUMN ${sql.id(finalFieldName)} DROP DEFAULT
          `.execute(trx);
        }

        let createdEnumRef: { schemaName: string; enumTypeName: string } | undefined;
        if (targetType !== undefined) {
          const previousEnumName = existingCol.isEnum ? existingCol.udtName : undefined;

          if (targetType === 'enum' && nextEnumValues) {
            const enumTypeName = await ensureManagedEnumType(
              trx,
              schemaName,
              table.name,
              finalFieldName,
              nextEnumValues,
            );
            createdEnumRef = { schemaName, enumTypeName };
          }

          const pgTypeSql = buildManagedColumnTypeSql(targetType, createdEnumRef);
          const usingExprSql = existingCol.isEnum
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
        } else if (
          preservedEnumDefaultLabel !== null &&
          nextEnumValues &&
          createdEnumRef
        ) {
          const preservedDefaultSql = buildDefaultValueSql(
            preservedEnumDefaultLabel,
            'enum',
            {
              enumValues: nextEnumValues,
              enumRef: createdEnumRef,
            },
          );
          await sql`
            ALTER TABLE ${sql.id(schemaName, table.name)}
            ALTER COLUMN ${sql.id(finalFieldName)} SET DEFAULT ${preservedDefaultSql}
          `.execute(trx);
        }

        if (hasUnique) {
          const existingUniques = await querySingleColumnUniqueObjects(trx, schemaName, {
            tableName: table.name,
            columnName: finalFieldName,
          });

          if (input.unique === true) {
            if (existingUniques.length === 0) {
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
            for (const uRow of existingUniques) {
              const validName = assertValidIdentifier(uRow.object_name);
              if (uRow.kind === 'constraint') {
                await sql`
                  ALTER TABLE ${sql.id(schemaName, table.name)}
                  DROP CONSTRAINT ${sql.id(validName)}
                `.execute(trx);
              } else {
                await sql`DROP INDEX ${sql.id(schemaName, validName)}`.execute(trx);
              }
            }
          }
        }

        if (hasIndexed) {
          const existingIndexes = await querySingleColumnNonUniqueBtreeIndexes(
            trx,
            schemaName,
            {
              tableName: table.name,
              columnName: finalFieldName,
            },
          );

          if (input.indexed === true) {
            if (existingIndexes.length === 0) {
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
            for (const idxRow of existingIndexes) {
              const validIdx = assertValidIdentifier(idxRow.index_name);
              await sql`DROP INDEX ${sql.id(schemaName, validIdx)}`.execute(trx);
            }
          }
        }

        return finalFieldName;
      });

      const refreshed = await deps.refreshSchema();
      const snapshot = await inspectManagedSchema(deps.dbClient, refreshed, {
        enableSystemTables,
      });
      return findColumnInSnapshot(snapshot, validatedTableName, finalColumnName);
    },

    async deleteField(
      rawTableName: string,
      rawFieldName: string,
      options?: DeleteFieldOptions,
    ): Promise<DeleteFieldResult> {
      const schemaName = deps.getSchemaRegistry().schemaName;
      const validatedTableName = assertValidUserTableName(rawTableName, 'Table name');
      const fieldName = assertValidIdentifier(rawFieldName, 'Field name');

      await deps.dbClient.withTimeout(async (trx) => {
        await acquireSchemaDdlLock(trx, schemaName);
        const { registry: liveRegistry } = await loadLiveSchemaState(trx, schemaName);

        const table = resolveWritableUserTable(liveRegistry, validatedTableName);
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

        if (options?.confirmDelete !== true) {
          const countRes = await sql<{ cnt: string }>`
            SELECT count(*)::bigint AS cnt
            FROM ${sql.id(schemaName, table.name)}
          `.execute(trx);

          const cnt = countRes.rows[0]?.cnt ?? '0';
          if (BigInt(cnt) > 0n) {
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
        table: validatedTableName,
        field: fieldName,
      };
    },

    async createRelationship(
      rawInput: CreateRelationshipRequest,
    ): Promise<CreateRelationshipResult> {
      const input = assertPlainObject(rawInput);
      const schemaName = deps.getSchemaRegistry().schemaName;

      if (input.kind === 'many-to-one') {
        const validatedSrcName = assertValidUserTableName(
          input.sourceTable,
          'Source table',
        );
        const sourceColumn = assertValidIdentifier(input.sourceColumn, 'Source column');
        const targetTableName = assertValidIdentifier(input.targetTable, 'Target table');

        if (input.nullable !== undefined && typeof input.nullable !== 'boolean') {
          throw new AppError('BAD_REQUEST', 'nullable must be a boolean');
        }
        const nullable = input.nullable !== false;

        const m2oOutcome = await deps.dbClient.withTimeout(async (trx) => {
          await acquireSchemaDdlLock(trx, schemaName);
          const { registry: liveRegistry, singleUniqueColumns } =
            await loadLiveSchemaState(trx, schemaName);

          const srcTable = resolveWritableUserTable(liveRegistry, validatedSrcName);
          const dstTable = resolveReferencableTargetTable(
            liveRegistry,
            targetTableName,
            enableSystemTables,
          );
          const targetColumn = resolveTargetColumnName(dstTable, input.targetColumn);
          assertTargetColumnIsUnique(dstTable, targetColumn, singleUniqueColumns);

          const targetColSchema = dstTable.columns.get(targetColumn);
          if (!targetColSchema) {
            throw new AppError(
              'NOT_FOUND',
              `Column "${targetColumn}" not found on table "${dstTable.name}"`,
            );
          }

          const existingSrcCol = srcTable.columns.get(sourceColumn);
          const effectiveNullable = existingSrcCol ? existingSrcCol.isNullable : nullable;
          const onDelete = resolveForeignKeyOnDelete(
            input.onDelete,
            dstTable.name,
            effectiveNullable,
          );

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

          return {
            sourceTable: srcTable.name,
            targetTable: dstTable.name,
            targetColumn,
            constraintName: fkConName,
            onDelete,
          };
        });

        const refreshed = await deps.refreshSchema();
        const refreshedSrc = refreshed.tables.get(m2oOutcome.sourceTable);
        const relations = refreshedSrc
          ? Array.from(refreshedSrc.relations.values()).filter(
              (rel) =>
                rel.kind === 'many-to-one' &&
                rel.sourceColumn === sourceColumn &&
                rel.targetTable === m2oOutcome.targetTable,
            )
          : [];

        return {
          kind: 'many-to-one',
          sourceTable: m2oOutcome.sourceTable,
          sourceColumn,
          targetTable: m2oOutcome.targetTable,
          targetColumn: m2oOutcome.targetColumn,
          constraintName: m2oOutcome.constraintName,
          onDelete: m2oOutcome.onDelete,
          relations,
        };
      }

      if (input.kind === 'many-to-many') {
        const validatedSrcName = assertValidUserTableName(
          input.sourceTable,
          'Source table',
        );
        const dstTableName = assertValidIdentifier(input.targetTable, 'Target table');

        const m2mOutcome = await deps.dbClient.withTimeout(async (trx) => {
          await acquireSchemaDdlLock(trx, schemaName);
          const { registry: liveRegistry, allRelationNames } = await loadLiveSchemaState(
            trx,
            schemaName,
          );

          const srcTable = resolveWritableUserTable(liveRegistry, validatedSrcName);
          const dstTable = resolveReferencableTargetTable(
            liveRegistry,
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

          const cleanDstTableName = dstTable.name.toLowerCase().startsWith(SYSTEM_PREFIX)
            ? dstTable.name.slice(SYSTEM_PREFIX.length)
            : dstTable.name;

          const rawJunctionName =
            input.junctionTable !== undefined
              ? input.junctionTable
              : buildDefaultManyToManyJunctionName(srcTable.name, cleanDstTableName);
          const junctionTable = assertValidUserTableName(
            rawJunctionName,
            'Junction table',
          );

          if (
            liveRegistry.tables.has(junctionTable) ||
            allRelationNames.has(junctionTable)
          ) {
            throw new AppError(
              'CONFLICT',
              `Junction table "${junctionTable}" already exists`,
              { table: junctionTable },
            );
          }

          const isSelfM2M = srcTable.name === dstTable.name;
          const singularSrc = singularizeIdentifier(srcTable.name);
          const singularDst = singularizeIdentifier(cleanDstTableName);

          let defaultSrcCol = isSelfM2M
            ? `source_${buildSafeIdentifierBase([singularSrc], 53)}_id`
            : `${buildSafeIdentifierBase([singularSrc], 60)}_id`;
          let defaultDstCol = isSelfM2M
            ? `target_${buildSafeIdentifierBase([singularDst], 53)}_id`
            : `${buildSafeIdentifierBase([singularDst], 60)}_id`;

          if (defaultSrcCol === defaultDstCol) {
            defaultSrcCol = `source_${buildSafeIdentifierBase([singularSrc], 53)}_id`;
            defaultDstCol = `target_${buildSafeIdentifierBase([singularDst], 53)}_id`;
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

          const reservedInBatch = new Set<string>([junctionTable]);
          const srcFkTypeSql = buildMatchingFkColumnTypeSql(schemaName, srcPkCol);
          const dstFkTypeSql = buildMatchingFkColumnTypeSql(schemaName, dstPkCol);

          const srcConName = await allocateSchemaObjectName(
            trx,
            schemaName,
            buildSafeIdentifierBase([junctionTable, sourceColumn, 'fkey']),
            reservedInBatch,
          );
          const dstConName = await allocateSchemaObjectName(
            trx,
            schemaName,
            buildSafeIdentifierBase([junctionTable, targetColumn, 'fkey']),
            reservedInBatch,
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
            reservedInBatch,
          );
          await sql`
            CREATE INDEX ${sql.id(targetIndexName)}
            ON ${sql.id(schemaName, junctionTable)} (${sql.id(targetColumn)})
          `.execute(trx);

          return {
            sourceTable: srcTable.name,
            targetTable: dstTable.name,
            junctionTable,
            sourceColumn,
            targetColumn,
          };
        });

        const refreshed = await deps.refreshSchema();
        const relations: RelationSchema[] = [];
        const refreshedSrc = refreshed.tables.get(m2mOutcome.sourceTable);
        if (refreshedSrc) {
          for (const rel of refreshedSrc.relations.values()) {
            if (
              rel.kind === 'many-to-many' &&
              rel.junctionTable === m2mOutcome.junctionTable
            ) {
              relations.push(rel);
            }
          }
        }
        if (m2mOutcome.targetTable !== m2mOutcome.sourceTable) {
          const refreshedDst = refreshed.tables.get(m2mOutcome.targetTable);
          if (refreshedDst) {
            for (const rel of refreshedDst.relations.values()) {
              if (
                rel.kind === 'many-to-many' &&
                rel.junctionTable === m2mOutcome.junctionTable
              ) {
                relations.push(rel);
              }
            }
          }
        }

        return {
          kind: 'many-to-many',
          sourceTable: m2mOutcome.sourceTable,
          targetTable: m2mOutcome.targetTable,
          junctionTable: m2mOutcome.junctionTable,
          sourceColumn: m2mOutcome.sourceColumn,
          targetColumn: m2mOutcome.targetColumn,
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
      const schemaName = deps.getSchemaRegistry().schemaName;
      const validatedTableName = assertValidUserTableName(rawTableName, 'Table name');
      const constraintName = assertValidIdentifier(rawConstraintName, 'Constraint name');

      const droppedColumn = await deps.dbClient.withTimeout(async (trx) => {
        await acquireSchemaDdlLock(trx, schemaName);
        const { registry: liveRegistry } = await loadLiveSchemaState(trx, schemaName);

        const table = resolveWritableUserTable(liveRegistry, validatedTableName);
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

        if (singleFkCol && options?.confirmDelete !== true) {
          const countRes = await sql<{ cnt: string }>`
            SELECT count(*)::bigint AS cnt
            FROM ${sql.id(schemaName, table.name)}
          `.execute(trx);
          const cnt = countRes.rows[0]?.cnt ?? '0';
          if (BigInt(cnt) > 0n) {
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

        const droppedColSchema = singleFkCol ? table.columns.get(singleFkCol) : undefined;

        await sql`
          ALTER TABLE ${sql.id(schemaName, table.name)}
          DROP CONSTRAINT ${sql.id(constraintName)}
        `.execute(trx);

        if (singleFkCol) {
          await sql`
            ALTER TABLE ${sql.id(schemaName, table.name)}
            DROP COLUMN ${sql.id(singleFkCol)}
          `.execute(trx);

          if (droppedColSchema?.isEnum) {
            await cleanupOrphanedEnumTypes(trx, schemaName, [droppedColSchema.udtName]);
          }
        }

        return singleFkCol ?? null;
      });

      await deps.refreshSchema();
      return {
        deleted: true,
        table: validatedTableName,
        constraintName,
        droppedColumn,
      };
    },
  };
}
