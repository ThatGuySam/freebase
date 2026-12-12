import { sql } from 'kysely';
import { INTERNAL_SYSTEM_TABLES } from '../access/access-gate.js';
import type { DatabaseClient } from '../db/database-types.js';
import { AppError } from '../errors/app-error.js';
import {
  isBuiltInSystemColumn,
  isBuiltInSystemRelation,
  isExtensibleSystemTable,
  isVirtualSystemField,
} from '../system-access/system-tables.js';
import {
  normalizeTableUiConfig,
  type ColumnSchema,
  type ForeignKeyMetadata,
  type ManyToManyRelation,
  type ManyToOneRelation,
  type OneToManyRelation,
  type PolymorphicRelation,
  type PolymorphicRelationConfig,
  type RelationSchema,
  type SchemaRegistry,
  type SchemaWarning,
  type TableSchema,
  type TableUiConfig,
} from './schema-types.js';

const SYSTEM_PREFIX = 'system_';

export interface IntrospectSchemaOptions {
  polymorphicRelations?: readonly PolymorphicRelationConfig[];
}

export function assertUserCreatableTableName(name: string): void {
  if (name.toLowerCase().startsWith(SYSTEM_PREFIX)) {
    throw new AppError('RESERVED_TABLE', 'Cannot create or modify system_ tables', {
      table: name,
    });
  }
}

export async function introspectSchema(
  dbClient: DatabaseClient,
  schemaName = 'public',
  options?: IntrospectSchemaOptions,
): Promise<SchemaRegistry> {
  const catalog = await dbClient.withTimeout(async (trx) => {
    const tablesRes = await sql<RawTableRow>`
      SELECT
        c.oid::text AS oid,
        c.relname AS table_name,
        c.relkind AS relkind
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = ${schemaName}
        AND c.relkind IN ('r', 'p', 'v')
      ORDER BY c.relname ASC
    `.execute(trx);

    const columnsRes = await sql<RawColumnRow>`
      SELECT
        c.oid::text AS table_oid,
        c.relname AS table_name,
        a.attnum::int AS attnum,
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

    const enumsRes = await sql<RawEnumRow>`
      SELECT
        e.enumtypid::text AS type_oid,
        e.enumlabel AS enum_label
      FROM pg_catalog.pg_enum e
      ORDER BY e.enumtypid, e.enumsortorder ASC
    `.execute(trx);

    const constraintsRes = await sql<RawConstraintRow>`
      SELECT
        con.conname AS constraint_name,
        con.contype AS constraint_type,
        con.conrelid::text AS table_oid,
        c.relname AS table_name,
        ARRAY(
          SELECT a.attname::text
          FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
          JOIN pg_catalog.pg_attribute a
            ON a.attrelid = con.conrelid AND a.attnum = k.attnum
          ORDER BY k.ord
        ) AS key_columns,
        fc.relname AS ref_table_name,
        fn.nspname AS ref_schema_name,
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
      LEFT JOIN pg_catalog.pg_namespace fn ON fn.oid = fc.relnamespace
      WHERE n.nspname = ${schemaName}
        AND c.relkind IN ('r', 'p', 'v')
        AND con.contype IN ('p', 'f')
      ORDER BY c.relname ASC, con.conname ASC
    `.execute(trx);

    const indexesRes = await sql<RawIndexRow>`
      SELECT
        c.relname AS table_name,
        ARRAY(
          SELECT COALESCE(a.attname::text, '')
          FROM unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
          LEFT JOIN pg_catalog.pg_attribute a
            ON a.attrelid = i.indrelid AND a.attnum = k.attnum AND k.attnum > 0
          WHERE k.ord <= i.indnkeyatts
          ORDER BY k.ord
        ) AS key_columns
      FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class c ON c.oid = i.indrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = ${schemaName}
        AND c.relkind IN ('r', 'p')
        AND i.indisvalid
        AND i.indisready
        AND i.indpred IS NULL
    `.execute(trx);

    const hasSystemRelationsTable = tablesRes.rows.some(
      (r) =>
        r.table_name === 'system_relations' && (r.relkind === 'r' || r.relkind === 'p'),
    );
    const systemRelationsColNames = new Set(
      columnsRes.rows
        .filter((c) => c.table_name === 'system_relations')
        .map((c) => c.column_name),
    );
    const canQuerySystemRelations =
      hasSystemRelationsTable &&
      systemRelationsColNames.has('name') &&
      systemRelationsColNames.has('source_table') &&
      systemRelationsColNames.has('type_column') &&
      systemRelationsColNames.has('key_column') &&
      systemRelationsColNames.has('allowed_tables');

    const systemRelationsRows: RawSystemRelationRow[] = canQuerySystemRelations
      ? (
          await sql<RawSystemRelationRow>`
            SELECT
              name,
              source_table,
              type_column,
              key_column,
              allowed_tables
            FROM ${sql.id(schemaName, 'system_relations')}
            ORDER BY source_table ASC, name ASC
          `.execute(trx)
        ).rows
      : [];

    const hasSystemTablesTable = tablesRes.rows.some(
      (r) => r.table_name === 'system_tables' && (r.relkind === 'r' || r.relkind === 'p'),
    );
    const systemTablesColNames = new Set(
      columnsRes.rows
        .filter((c) => c.table_name === 'system_tables')
        .map((c) => c.column_name),
    );
    const canQuerySystemTables =
      hasSystemTablesTable &&
      systemTablesColNames.has('name') &&
      systemTablesColNames.has('websockets_enabled');

    const hasSystemTablesId = systemTablesColNames.has('id');
    const hasSystemTablesUiConfig = systemTablesColNames.has('ui_config');

    const systemTablesRows: RawSystemTableRow[] = canQuerySystemTables
      ? (
          await sql<RawSystemTableRow>`
            SELECT
              ${hasSystemTablesId ? sql`id::text AS id` : sql`NULL::text AS id`},
              name,
              websockets_enabled,
              ${hasSystemTablesUiConfig ? sql`ui_config` : sql`'{}'::jsonb AS ui_config`}
            FROM ${sql.id(schemaName, 'system_tables')}
            ORDER BY name ASC
          `.execute(trx)
        ).rows
      : [];

    return {
      tables: tablesRes.rows,
      columns: columnsRes.rows,
      enums: enumsRes.rows,
      constraints: constraintsRes.rows,
      indexes: indexesRes.rows,
      systemRelations: systemRelationsRows,
      systemTables: systemTablesRows,
    };
  });

  // Group enum labels by type OID
  const enumMap = new Map<string, string[]>();
  for (const row of catalog.enums) {
    let list = enumMap.get(row.type_oid);
    if (!list) {
      list = [];
      enumMap.set(row.type_oid, list);
    }
    list.push(row.enum_label);
  }

  // Group primary keys by table name
  const pkMap = new Map<string, string[]>();
  for (const row of catalog.constraints) {
    if (row.constraint_type === 'p') {
      pkMap.set(row.table_name, row.key_columns);
    }
  }

  // Group valid index key-column arrays by table name
  const indexMap = new Map<string, string[][]>();
  for (const row of catalog.indexes) {
    let list = indexMap.get(row.table_name);
    if (!list) {
      list = [];
      indexMap.set(row.table_name, list);
    }
    list.push(row.key_columns);
  }

  // Build mutable column maps per table
  const columnsByTable = new Map<string, Map<string, ColumnSchema>>();
  for (const row of catalog.columns) {
    let colMap = columnsByTable.get(row.table_name);
    if (!colMap) {
      colMap = new Map<string, ColumnSchema>();
      columnsByTable.set(row.table_name, colMap);
    }

    const tablePk = pkMap.get(row.table_name) ?? [];
    const isPrimaryKey = tablePk.includes(row.column_name);
    const isEnum = row.typ_type === 'e';
    const enumValues = isEnum ? (enumMap.get(row.type_oid) ?? []) : undefined;
    const { jsonType, isLargeInteger } = mapColumnJsonType(
      row.udt_name,
      row.typ_category,
    );
    const hasDefault =
      (row.has_def && row.has_attrdef) ||
      row.att_identity === 'a' ||
      row.att_identity === 'd';

    const columnSchema: ColumnSchema = {
      name: row.column_name,
      dataType: row.data_type,
      udtName: row.udt_name,
      jsonType,
      isNullable: !row.not_null,
      hasDefault,
      isPrimaryKey,
      isSystem: isBuiltInSystemColumn(row.table_name, row.column_name),
      isEnum,
      ...(enumValues !== undefined ? { enumValues } : {}),
      isLargeInteger,
    };

    colMap.set(row.column_name, columnSchema);
  }

  // Build initial TableSchema entries with mutable relation maps
  interface MutableTableEntry {
    schema: TableSchema;
    relations: Map<string, RelationSchema>;
  }

  const mutableTables = new Map<string, MutableTableEntry>();
  const warnings: SchemaWarning[] = [];
  const systemTableIdByTable = new Map<string, string>();
  const websocketsEnabledByTable = new Map<string, boolean>();
  const uiConfigByTable = new Map<string, TableUiConfig>();
  for (const stRow of catalog.systemTables) {
    if (stRow.id) {
      systemTableIdByTable.set(stRow.name, stRow.id);
    }
    websocketsEnabledByTable.set(stRow.name, stRow.websockets_enabled);
    uiConfigByTable.set(stRow.name, normalizeTableUiConfig(stRow.ui_config));
  }

  for (const row of catalog.tables) {
    const name = row.table_name;
    const isSystem = name.toLowerCase().startsWith(SYSTEM_PREFIX);
    const isInternal = INTERNAL_SYSTEM_TABLES.has(name.toLowerCase());
    const isView = row.relkind === 'v';
    const routeSlug = isSystem ? name.slice(SYSTEM_PREFIX.length) : name;
    const routePath = isSystem ? `/system/${routeSlug}` : `/${routeSlug}`;
    const columns = columnsByTable.get(name) ?? new Map<string, ColumnSchema>();
    const relations = new Map<string, RelationSchema>();
    const systemTableId = systemTableIdByTable.get(name);
    const uiConfig = uiConfigByTable.get(name);

    const tableSchema: TableSchema = {
      name,
      schemaName,
      routePath,
      routeSlug,
      isSystem,
      isView,
      isInternal,
      ...(systemTableId ? { systemTableId } : {}),
      websocketsEnabled: websocketsEnabledByTable.get(name) ?? false,
      ...(uiConfig ? { uiConfig } : {}),
      primaryKey: pkMap.get(name) ?? [],
      columns,
      foreignKeys: [],
      relations,
    };

    mutableTables.set(name, { schema: tableSchema, relations });
  }

  // Collect foreign keys and check covering indexes
  interface ResolvedSingleColumnFk {
    constraintName: string;
    sourceTable: string;
    sourceColumn: string;
    targetTable: string;
    targetColumn: string;
  }

  const singleColumnFks: ResolvedSingleColumnFk[] = [];
  const allFkCountByTable = new Map<string, number>();

  for (const row of catalog.constraints) {
    if (row.constraint_type !== 'f' || !row.ref_table_name) {
      continue;
    }

    const sourceEntry = mutableTables.get(row.table_name);
    if (!sourceEntry) {
      continue;
    }

    const tableIndexes = indexMap.get(row.table_name) ?? [];
    const hasCoveringIndex = tableIndexes.some((idxCols) =>
      isLeadingPrefix(row.key_columns, idxCols),
    );

    const fkMeta: ForeignKeyMetadata = {
      constraintName: row.constraint_name,
      columns: row.key_columns,
      referencedTable: row.ref_table_name,
      referencedColumns: row.ref_columns,
      hasCoveringIndex,
    };

    sourceEntry.schema.foreignKeys.push(fkMeta);
    allFkCountByTable.set(
      row.table_name,
      (allFkCountByTable.get(row.table_name) ?? 0) + 1,
    );

    if (!hasCoveringIndex) {
      warnings.push({
        code: 'MISSING_FK_INDEX',
        table: row.table_name,
        columns: row.key_columns,
        referencedTable: row.ref_table_name,
        message: `Foreign key "${row.constraint_name}" on table "${row.table_name}" (${row.key_columns.join(', ')}) referencing "${row.ref_table_name}" lacks a covering index`,
      });
    }

    // Relations are registered across exposed/same-schema tables
    if (
      row.ref_schema_name === schemaName &&
      row.key_columns.length === 1 &&
      row.ref_columns.length === 1 &&
      mutableTables.has(row.ref_table_name)
    ) {
      const sourceColumn = row.key_columns[0];
      const targetColumn = row.ref_columns[0];
      if (sourceColumn && targetColumn) {
        singleColumnFks.push({
          constraintName: row.constraint_name,
          sourceTable: row.table_name,
          sourceColumn,
          targetTable: row.ref_table_name,
          targetColumn,
        });
      }
    }
  }

  // Filter out internal system tables from API relation graphs so internal tables never leak
  const routableSingleColumnFks = singleColumnFks.filter((fk) => {
    const src = mutableTables.get(fk.sourceTable);
    const dst = mutableTables.get(fk.targetTable);
    return Boolean(src && dst && !src.schema.isInternal && !dst.schema.isInternal);
  });

  // 0. Polymorphic relations from system_relations and options.polymorphicRelations
  const mergedPolymorphicConfigs: PolymorphicRelationConfig[] = [];
  const seenPolymorphicKeys = new Set<string>();

  for (const row of catalog.systemRelations) {
    const dedupKey = `${row.source_table}.${row.name}`;
    if (!seenPolymorphicKeys.has(dedupKey)) {
      seenPolymorphicKeys.add(dedupKey);
      mergedPolymorphicConfigs.push({
        name: row.name,
        sourceTable: row.source_table,
        typeColumn: row.type_column,
        keyColumn: row.key_column,
        allowedTables: Array.isArray(row.allowed_tables) ? row.allowed_tables : [],
      });
    }
  }

  if (options?.polymorphicRelations) {
    for (const cfg of options.polymorphicRelations) {
      const dedupKey = `${cfg.sourceTable}.${cfg.name}`;
      if (!seenPolymorphicKeys.has(dedupKey)) {
        seenPolymorphicKeys.add(dedupKey);
        mergedPolymorphicConfigs.push(cfg);
      }
    }
  }

  for (const poly of mergedPolymorphicConfigs) {
    const sourceEntry = mutableTables.get(poly.sourceTable);
    if (!sourceEntry || sourceEntry.schema.isInternal) {
      continue;
    }

    const typeColumn = poly.typeColumn ?? `${poly.name}_table`;
    const keyColumn = poly.keyColumn ?? `${poly.name}_id`;
    const typeColSchema = sourceEntry.schema.columns.get(typeColumn);
    const keyColSchema = sourceEntry.schema.columns.get(keyColumn);

    if (
      !poly.name ||
      poly.name.startsWith('_') ||
      sourceEntry.schema.columns.has(poly.name) ||
      sourceEntry.relations.has(poly.name) ||
      isVirtualSystemField(poly.sourceTable, poly.name) ||
      isBuiltInSystemRelation(poly.sourceTable, poly.name) ||
      !typeColSchema ||
      !keyColSchema ||
      !isTextCompatiblePolymorphicUdt(typeColSchema.udtName) ||
      !isTextCompatiblePolymorphicUdt(keyColSchema.udtName)
    ) {
      continue;
    }

    const validAllowedTables: string[] = [];
    const seenTargets = new Set<string>();
    for (const targetName of poly.allowedTables) {
      if (seenTargets.has(targetName)) {
        continue;
      }
      const targetEntry = mutableTables.get(targetName);
      if (
        targetEntry &&
        !targetEntry.schema.isInternal &&
        targetEntry.schema.primaryKey.length === 1
      ) {
        seenTargets.add(targetName);
        validAllowedTables.push(targetName);
      }
    }

    if (validAllowedTables.length === 0) {
      continue;
    }

    const polymorphicRelation: PolymorphicRelation = {
      kind: 'polymorphic',
      name: poly.name,
      sourceTable: poly.sourceTable,
      typeColumn,
      keyColumn,
      allowedTables: validAllowedTables,
    };

    sourceEntry.relations.set(poly.name, polymorphicRelation);
  }

  // 1. Many-to-one (M2O) relations on sourceTable
  // Pre-count preferred M2O names per source table to detect ambiguous names
  const m2oPreferredCounts = new Map<string, Map<string, number>>();
  for (const fk of routableSingleColumnFks) {
    const preferred = getPreferredM2OName(fk.sourceColumn, fk.targetTable);
    const skipBuiltIn =
      isExtensibleSystemTable(fk.sourceTable) &&
      !isBuiltInSystemColumn(fk.sourceTable, fk.sourceColumn);
    if (skipBuiltIn && isBuiltInSystemRelation(fk.sourceTable, preferred)) {
      continue;
    }
    let counts = m2oPreferredCounts.get(fk.sourceTable);
    if (!counts) {
      counts = new Map<string, number>();
      m2oPreferredCounts.set(fk.sourceTable, counts);
    }
    counts.set(preferred, (counts.get(preferred) ?? 0) + 1);
  }

  for (const fk of routableSingleColumnFks) {
    const sourceEntry = mutableTables.get(fk.sourceTable);
    if (!sourceEntry) {
      continue;
    }

    const preferred = getPreferredM2OName(fk.sourceColumn, fk.targetTable);
    const preferredCount = m2oPreferredCounts.get(fk.sourceTable)?.get(preferred) ?? 0;
    const skipBuiltInSystemRelations =
      isExtensibleSystemTable(fk.sourceTable) &&
      !isBuiltInSystemColumn(fk.sourceTable, fk.sourceColumn);

    const relationName = allocateRelationName(
      sourceEntry,
      [
        ...(preferredCount === 1 ? [preferred] : []),
        `${fk.targetTable}_${fk.sourceColumn}`,
        `${fk.targetTable}_by_${fk.sourceColumn}`,
        `${fk.targetTable}_${fk.sourceColumn}_${fk.constraintName}`,
      ],
      skipBuiltInSystemRelations,
    );

    const relation: ManyToOneRelation = {
      kind: 'many-to-one',
      name: relationName,
      sourceTable: fk.sourceTable,
      sourceColumn: fk.sourceColumn,
      targetTable: fk.targetTable,
      targetColumn: fk.targetColumn,
    };

    sourceEntry.relations.set(relationName, relation);
  }

  // 2. One-to-many (O2M) relations on targetTable (parent)
  // On OneToManyRelation:
  //   - sourceTable: parent table where this relation is registered (e.g. 'users')
  //   - sourceColumn: parent key column on sourceTable (e.g. 'id')
  //   - targetTable: related child table (e.g. 'posts')
  //   - targetColumn: FK column on targetTable (e.g. 'author_id')
  const childToParentFkCounts = new Map<string, number>();
  for (const fk of routableSingleColumnFks) {
    const pairKey = `${fk.sourceTable}->${fk.targetTable}`;
    childToParentFkCounts.set(pairKey, (childToParentFkCounts.get(pairKey) ?? 0) + 1);
  }

  for (const fk of routableSingleColumnFks) {
    const parentEntry = mutableTables.get(fk.targetTable);
    if (!parentEntry) {
      continue;
    }

    const pairKey = `${fk.sourceTable}->${fk.targetTable}`;
    const countFromChild = childToParentFkCounts.get(pairKey) ?? 0;

    const relationName = allocateRelationName(parentEntry, [
      ...(countFromChild === 1 ? [fk.sourceTable] : []),
      `${fk.sourceTable}_by_${fk.sourceColumn}`,
      `${fk.sourceTable}_by_${fk.sourceColumn}_${fk.constraintName}`,
    ]);

    const relation: OneToManyRelation = {
      kind: 'one-to-many',
      name: relationName,
      sourceTable: fk.targetTable,
      sourceColumn: fk.targetColumn,
      targetTable: fk.sourceTable,
      targetColumn: fk.sourceColumn,
    };

    parentEntry.relations.set(relationName, relation);
  }

  // 3. Many-to-many (M2M) relations via junction tables
  // A table J is a junction candidate between A and B when J has 2 single-column FKs
  // (fkA: jColA -> A.colA and fkB: jColB -> B.colB, where A !== J and B !== J).
  const singleFksByJunction = new Map<string, ResolvedSingleColumnFk[]>();
  for (const fk of routableSingleColumnFks) {
    let list = singleFksByJunction.get(fk.sourceTable);
    if (!list) {
      list = [];
      singleFksByJunction.set(fk.sourceTable, list);
    }
    list.push(fk);
  }

  interface PendingM2M {
    sourceTable: string;
    sourceColumn: string;
    junctionTable: string;
    junctionSourceColumn: string;
    junctionTargetColumn: string;
    targetTable: string;
    targetColumn: string;
  }

  const pendingM2Ms: PendingM2M[] = [];
  for (const [junctionTable, fks] of singleFksByJunction.entries()) {
    const totalFkCount = allFkCountByTable.get(junctionTable) ?? 0;
    if (fks.length !== 2 || totalFkCount !== 2) {
      continue;
    }

    const fkA = fks[0];
    const fkB = fks[1];
    if (!fkA || !fkB) {
      continue;
    }

    if (
      fkA.targetTable === junctionTable ||
      fkB.targetTable === junctionTable ||
      fkA.sourceColumn === fkB.sourceColumn
    ) {
      continue;
    }

    // Direction A -> B
    pendingM2Ms.push({
      sourceTable: fkA.targetTable,
      sourceColumn: fkA.targetColumn,
      junctionTable,
      junctionSourceColumn: fkA.sourceColumn,
      junctionTargetColumn: fkB.sourceColumn,
      targetTable: fkB.targetTable,
      targetColumn: fkB.targetColumn,
    });

    // Direction B -> A
    pendingM2Ms.push({
      sourceTable: fkB.targetTable,
      sourceColumn: fkB.targetColumn,
      junctionTable,
      junctionSourceColumn: fkB.sourceColumn,
      junctionTargetColumn: fkA.sourceColumn,
      targetTable: fkA.targetTable,
      targetColumn: fkA.targetColumn,
    });
  }

  const m2mTargetCounts = new Map<string, number>();
  for (const m2m of pendingM2Ms) {
    const key = `${m2m.sourceTable}->${m2m.targetTable}`;
    m2mTargetCounts.set(key, (m2mTargetCounts.get(key) ?? 0) + 1);
  }

  for (const m2m of pendingM2Ms) {
    const sourceEntry = mutableTables.get(m2m.sourceTable);
    if (!sourceEntry) {
      continue;
    }

    const pairKey = `${m2m.sourceTable}->${m2m.targetTable}`;
    const countToTarget = m2mTargetCounts.get(pairKey) ?? 0;

    const isSelfReferential = m2m.sourceTable === m2m.targetTable;
    const relationName = allocateRelationName(
      sourceEntry,
      isSelfReferential
        ? [`${m2m.targetTable}_via_${m2m.junctionTable}_${m2m.junctionSourceColumn}`]
        : [
            ...(countToTarget === 1 ? [m2m.targetTable] : []),
            `${m2m.targetTable}_via_${m2m.junctionTable}`,
            `${m2m.targetTable}_via_${m2m.junctionTable}_${m2m.junctionSourceColumn}`,
          ],
    );

    const relation: ManyToManyRelation = {
      kind: 'many-to-many',
      name: relationName,
      sourceTable: m2m.sourceTable,
      sourceColumn: m2m.sourceColumn,
      junctionTable: m2m.junctionTable,
      junctionSourceColumn: m2m.junctionSourceColumn,
      junctionTargetColumn: m2m.junctionTargetColumn,
      targetTable: m2m.targetTable,
      targetColumn: m2m.targetColumn,
    };

    sourceEntry.relations.set(relationName, relation);
  }

  // Build final route maps and table registry
  const tables = new Map<string, TableSchema>();
  const userRouteMap = new Map<string, TableSchema>();
  const systemRouteMap = new Map<string, TableSchema>();

  for (const [name, entry] of mutableTables.entries()) {
    const { schema } = entry;
    tables.set(name, schema);

    if (!schema.isInternal) {
      if (schema.isSystem) {
        systemRouteMap.set(schema.routeSlug, schema);
      } else {
        userRouteMap.set(schema.routeSlug, schema);
      }
    }
  }

  return {
    schemaName,
    tables,
    userRouteMap,
    systemRouteMap,
    warnings,
    refreshedAt: new Date().toISOString(),
  };
}

function mapColumnJsonType(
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

function isTextCompatiblePolymorphicUdt(udtName: string): boolean {
  const lower = udtName.toLowerCase();
  return lower === 'text' || lower === 'varchar' || lower === 'bpchar';
}

function isLeadingPrefix(fkCols: string[], indexCols: string[]): boolean {
  if (fkCols.length === 0 || indexCols.length < fkCols.length) {
    return false;
  }
  for (let i = 0; i < fkCols.length; i += 1) {
    if (indexCols[i] !== fkCols[i]) {
      return false;
    }
  }
  return true;
}

function getPreferredM2OName(sourceColumn: string, targetTable: string): string {
  if (sourceColumn.endsWith('_id') && sourceColumn.length > 3) {
    return sourceColumn.slice(0, -3);
  }
  return `${targetTable}_${sourceColumn}`;
}

function allocateRelationName(
  entry: { schema: TableSchema; relations: Map<string, RelationSchema> },
  candidates: string[],
  skipBuiltInSystemRelations = false,
): string {
  const isBlocked = (candidate: string): boolean =>
    entry.schema.columns.has(candidate) ||
    entry.relations.has(candidate) ||
    isVirtualSystemField(entry.schema.name, candidate) ||
    (skipBuiltInSystemRelations && isBuiltInSystemRelation(entry.schema.name, candidate));

  for (const candidate of candidates) {
    if (!isBlocked(candidate)) {
      return candidate;
    }
  }

  const base = candidates[0] ?? 'relation';
  let suffix = 2;
  while (isBlocked(`${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}

interface RawTableRow {
  oid: string;
  table_name: string;
  relkind: string;
}

interface RawColumnRow {
  table_oid: string;
  table_name: string;
  attnum: number;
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

interface RawEnumRow {
  type_oid: string;
  enum_label: string;
}

interface RawConstraintRow {
  constraint_name: string;
  constraint_type: string;
  table_oid: string;
  table_name: string;
  key_columns: string[];
  ref_table_name: string | null;
  ref_schema_name: string | null;
  ref_columns: string[];
}

interface RawIndexRow {
  table_name: string;
  key_columns: string[];
}

interface RawSystemRelationRow {
  name: string;
  source_table: string;
  type_column: string;
  key_column: string;
  allowed_tables: string[];
}

interface RawSystemTableRow {
  id: string | null;
  name: string;
  websockets_enabled: boolean;
  ui_config: unknown;
}
