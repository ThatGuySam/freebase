import {
  normalizeErdType,
  type ErdColumnDef,
  type ErdForeignKeyTargetOption,
} from '@ds/components/displays/ErdFieldRow';
import {
  parseIndexFields,
  type ErdIndexDef,
} from '@ds/components/displays/ErdIndexRow';
import {
  createField,
  createTable,
  deleteField,
  renameTable,
  updateField,
} from '../api/schema';
import type {
  CreateFieldInput,
  FieldDefaultValueInput,
  ManagedColumnMetadata,
  ManagedFieldType,
  ManagedPrimaryKeyKind,
  ManagedTableMetadata,
  UpdateFieldRequest,
} from '../api/types';

export const EXTENSIBLE_SYSTEM_TABLES = new Set([
  'system_users',
  'system_files',
  'system_roles',
]);

export function canTableModifyColumns(table: ManagedTableMetadata): boolean {
  if (table.isView) {
    return false;
  }
  if (table.isSystem) {
    return EXTENSIBLE_SYSTEM_TABLES.has(table.name);
  }
  return true;
}

export function inferManagedFieldType(
  col: ManagedColumnMetadata,
): ManagedFieldType {
  if (col.isEnum) {
    return 'enum';
  }
  const udt = col.udtName.toLowerCase();
  if (udt === 'uuid' || col.type === 'uuid') {
    return 'uuid';
  }
  if (udt === 'int8') {
    return 'bigint';
  }
  if (udt === 'int2' || udt === 'int4') {
    return 'integer';
  }
  if (udt === 'numeric' || col.dataType.toLowerCase() === 'numeric') {
    return 'numeric';
  }
  if (udt === 'bool' || col.jsonType === 'boolean') {
    return 'boolean';
  }
  if (udt === 'jsonb' || udt === 'json') {
    return 'jsonb';
  }
  if (udt === 'timestamptz' || udt === 'timestamp') {
    return 'timestamptz';
  }
  if (udt === 'date') {
    return 'date';
  }
  return 'text';
}

export function erdTypeToManagedFieldType(erdType: string): ManagedFieldType {
  switch (normalizeErdType(erdType)) {
    case 'uuid':
      return 'uuid';
    case 'integer':
      return 'integer';
    case 'bigint':
      return 'bigint';
    case 'numeric':
      return 'numeric';
    case 'boolean':
      return 'boolean';
    case 'timestamptz':
      return 'timestamptz';
    case 'date':
      return 'date';
    case 'jsonb':
      return 'jsonb';
    case 'enum':
      return 'enum';
    default:
      return 'text';
  }
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function parseDefaultValueInput(
  type: ManagedFieldType,
  rawText: string,
): FieldDefaultValueInput {
  if (type === 'boolean') {
    return rawText.trim().toLowerCase() === 'true';
  }
  if (type === 'jsonb') {
    const trimmed = rawText.trim();
    if (!trimmed) {
      throw new Error('Default JSON value cannot be empty.');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Default JSON value must be valid JSON.');
    }
    if (isPlainObject(parsed) || Array.isArray(parsed)) {
      return parsed;
    }
    throw new Error('Default jsonb value must be a JSON object or array.');
  }
  if (type === 'integer') {
    const trimmed = rawText.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      throw new Error('Default integer value must be a whole number.');
    }
    return Number.parseInt(trimmed, 10);
  }
  if (type === 'bigint') {
    const trimmed = rawText.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      throw new Error('Default bigint value must be a whole number.');
    }
    const asNum = Number(trimmed);
    return Number.isSafeInteger(asNum) ? asNum : trimmed;
  }
  if (type === 'numeric') {
    const trimmed = rawText.trim();
    if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      throw new Error('Default numeric value must be a valid number.');
    }
    const asNum = Number(trimmed);
    return Number.isFinite(asNum) ? asNum : trimmed;
  }
  return rawText;
}

export function buildErdColumns(table: ManagedTableMetadata): ErdColumnDef[] {
  const fkTargetByColumn = new Map<string, string>();
  for (const fk of table.foreignKeys) {
    const firstCol = fk.columns[0];
    if (firstCol) {
      fkTargetByColumn.set(firstCol, fk.referencedTable);
    }
  }

  return table.columns.map((col) => {
    const fkTarget = fkTargetByColumn.get(col.name);
    const keyKind: ErdColumnDef['keyKind'] = col.isPrimaryKey
      ? 'pk'
      : fkTarget
        ? 'fk'
        : 'none';

    return {
      id: `col-${col.name}`,
      name: col.name,
      type: inferManagedFieldType(col),
      keyKind,
      fkTarget,
      optional: col.nullable,
      unique: col.unique,
      indexed: col.indexed,
      defaultValue: col.defaultValue,
      enumValues: col.enumValues,
      locked: col.isPrimaryKey || col.isSystem || table.isView,
    };
  });
}

export function getEligibleFkTargetOptions(
  allTables: ManagedTableMetadata[],
): ErdForeignKeyTargetOption[] {
  return allTables
    .filter(
      (t) =>
        !t.isView &&
        t.primaryKey.length === 1 &&
        (!t.isSystem || EXTENSIBLE_SYSTEM_TABLES.has(t.name)),
    )
    .map((t) => {
      const pkCol = t.columns.find((c) => c.name === t.primaryKey[0]);
      return {
        table: t.name,
        pkType: pkCol ? inferManagedFieldType(pkCol) : 'uuid',
        isSystem: t.isSystem,
      };
    });
}

export interface CommitErdTableChangesParams {
  table: ManagedTableMetadata;
  initialColumns: ErdColumnDef[];
  nextName?: string;
  nextColumns?: ErdColumnDef[];
  nextIndexes?: ErdIndexDef[];
}

export async function commitErdTableChanges({
  table,
  initialColumns,
  nextName,
  nextColumns,
  nextIndexes,
}: CommitErdTableChangesParams): Promise<string> {
  let currentTableName = table.name;

  // 1. Table rename (user tables only)
  if (
    !table.isSystem &&
    !table.isView &&
    nextName &&
    nextName.trim() &&
    nextName.trim() !== table.name
  ) {
    const trimmed = nextName.trim();
    await renameTable(table.name, trimmed);
    currentTableName = trimmed;
  }

  // 2. Column diffs
  if (nextColumns && canTableModifyColumns(table)) {
    const indexedNames = new Set<string>();
    if (nextIndexes) {
      for (const idx of nextIndexes) {
        for (const fieldName of parseIndexFields(idx.fields)) {
          indexedNames.add(fieldName);
        }
      }
    }

    const initialById = new Map(initialColumns.map((col) => [col.id, col]));
    const nextById = new Map(nextColumns.map((col) => [col.id, col]));

    // Validate all new/edited columns before mutating Postgres
    for (const nextCol of nextColumns) {
      if (nextCol.locked || nextCol.keyKind === 'pk') {
        continue;
      }
      const nextColName = nextCol.name.trim();
      if (!nextColName) {
        throw new Error('Every column must have a name.');
      }
      const resolvedType = erdTypeToManagedFieldType(nextCol.type);
      if (
        resolvedType === 'enum' &&
        (!nextCol.enumValues || nextCol.enumValues.length === 0)
      ) {
        throw new Error(
          `Column "${nextColName}" needs at least one enum value (comma-separated).`,
        );
      }
      const orig = initialById.get(nextCol.id);
      if (!orig && nextCol.keyKind === 'fk') {
        if (!nextCol.fkTarget) {
          throw new Error(
            `Select a target table for foreign key "${nextColName}".`,
          );
        }
        if (nextCol.fkOnDelete === 'set_null' && !nextCol.optional) {
          throw new Error(
            `Column "${nextColName}" must be nullable when onDelete is "set_null".`,
          );
        }
      }
    }

    // Delete removed unlocked columns
    for (const orig of initialColumns) {
      if (orig.locked || orig.keyKind === 'pk') {
        continue;
      }
      if (!nextById.has(orig.id)) {
        await deleteField(currentTableName, orig.name, { confirmDelete: true });
      }
    }

    // Add or update columns
    for (const nextCol of nextColumns) {
      if (nextCol.locked || nextCol.keyKind === 'pk') {
        continue;
      }
      const nextColName = nextCol.name.trim();
      const resolvedType = erdTypeToManagedFieldType(nextCol.type);
      const nextIndexed =
        nextCol.keyKind === 'fk' ||
        (nextIndexes ? indexedNames.has(nextColName) : nextCol.indexed);
      const orig = initialById.get(nextCol.id);

      if (!orig) {
        let resolvedDefault: FieldDefaultValueInput | undefined;
        if (
          nextCol.defaultValue !== undefined &&
          nextCol.defaultValue !== null &&
          nextCol.defaultValue.trim().length > 0
        ) {
          resolvedDefault = parseDefaultValueInput(
            resolvedType,
            nextCol.defaultValue,
          );
        }

        const input: CreateFieldInput = {
          name: nextColName,
          type: resolvedType,
          nullable: nextCol.optional,
          unique: Boolean(nextCol.unique),
          indexed: nextIndexed,
          ...(resolvedType === 'enum' && nextCol.enumValues
            ? { enumValues: nextCol.enumValues }
            : {}),
          ...(resolvedDefault !== undefined
            ? { defaultValue: resolvedDefault }
            : {}),
          ...(nextCol.keyKind === 'fk' && nextCol.fkTarget
            ? {
                references: {
                  table: nextCol.fkTarget,
                  onDelete: nextCol.fkOnDelete ?? 'restrict',
                },
              }
            : {}),
        };
        await createField(currentTableName, input);
        continue;
      }

      const patch: UpdateFieldRequest = {};
      if (nextColName !== orig.name) {
        patch.newName = nextColName;
      }
      if (normalizeErdType(nextCol.type) !== normalizeErdType(orig.type)) {
        patch.type = resolvedType;
      }
      if (resolvedType === 'enum') {
        const origCsv = (orig.enumValues ?? []).join(',');
        const nextCsv = (nextCol.enumValues ?? []).join(',');
        if (origCsv !== nextCsv && nextCol.enumValues) {
          patch.enumValues = nextCol.enumValues;
        }
      }
      if (nextCol.optional !== orig.optional) {
        patch.nullable = nextCol.optional;
      }
      if (Boolean(nextCol.unique) !== Boolean(orig.unique)) {
        patch.unique = Boolean(nextCol.unique);
      }
      if (nextIndexed !== orig.indexed) {
        patch.indexed = nextIndexed;
      }

      if (nextCol.clearDefault && orig.defaultValue !== null && orig.defaultValue !== undefined) {
        patch.defaultValue = null;
      } else if (
        nextCol.defaultValue !== orig.defaultValue &&
        nextCol.defaultValue !== undefined &&
        nextCol.defaultValue !== null &&
        nextCol.defaultValue.trim().length > 0
      ) {
        patch.defaultValue = parseDefaultValueInput(
          resolvedType,
          nextCol.defaultValue,
        );
      }

      if (Object.keys(patch).length > 0) {
        await updateField(currentTableName, orig.name, patch);
      }
    }
  }

  return currentTableName;
}

export function buildNewErdTableColumns(): ErdColumnDef[] {
  return [
    {
      id: 'col-pk-id',
      name: 'id',
      type: 'uuid',
      keyKind: 'pk',
      optional: false,
      unique: true,
      indexed: true,
      locked: false,
    },
    {
      id: 'col-ts-created_at',
      name: 'created_at',
      type: 'timestamptz',
      keyKind: 'none',
      optional: false,
      unique: false,
      indexed: false,
      isNew: true,
    },
    {
      id: 'col-ts-updated_at',
      name: 'updated_at',
      type: 'timestamptz',
      keyKind: 'none',
      optional: false,
      unique: false,
      indexed: false,
      isNew: true,
    },
  ];
}

export interface CommitErdCreateTableParams {
  name: string;
  columns: ErdColumnDef[];
  indexes?: ErdIndexDef[];
}

function isUntouchedTimestampCol(
  col: ErdColumnDef,
  expectedName: 'created_at' | 'updated_at',
  indexedNames: Set<string>,
): boolean {
  return (
    col.name.trim() === expectedName &&
    col.keyKind === 'none' &&
    erdTypeToManagedFieldType(col.type) === 'timestamptz' &&
    !col.optional &&
    !col.unique &&
    !col.indexed &&
    !indexedNames.has(expectedName) &&
    (!col.defaultValue || col.defaultValue.trim().length === 0)
  );
}

export async function commitErdCreateTable({
  name,
  columns,
  indexes,
}: CommitErdCreateTableParams): Promise<ManagedTableMetadata> {
  const trimmedName = name.trim();
  if (!trimmedName) {
    throw new Error('Table name is required.');
  }

  const pkCol = columns.find((col) => col.keyKind === 'pk');
  const primaryKey: ManagedPrimaryKeyKind =
    pkCol && erdTypeToManagedFieldType(pkCol.type) === 'bigint'
      ? 'bigint'
      : 'uuid';

  const indexedNames = new Set<string>();
  if (indexes) {
    for (const idx of indexes) {
      for (const fieldName of parseIndexFields(idx.fields)) {
        indexedNames.add(fieldName);
      }
    }
  }

  const nonPkCols = columns.filter((col) => col.keyKind !== 'pk');
  const hasDefaultCreatedAt = nonPkCols.some((c) =>
    isUntouchedTimestampCol(c, 'created_at', indexedNames),
  );
  const hasDefaultUpdatedAt = nonPkCols.some((c) =>
    isUntouchedTimestampCol(c, 'updated_at', indexedNames),
  );
  const useTimestamps = hasDefaultCreatedAt && hasDefaultUpdatedAt;

  const customCols = useTimestamps
    ? nonPkCols.filter(
        (c) =>
          c.name.trim() !== 'created_at' && c.name.trim() !== 'updated_at',
      )
    : nonPkCols;

  const preparedFields: CreateFieldInput[] = [];
  for (const col of customCols) {
    const colName = col.name.trim();
    if (!colName) {
      throw new Error('Every column must have a name.');
    }
    const resolvedType = erdTypeToManagedFieldType(col.type);
    if (
      resolvedType === 'enum' &&
      (!col.enumValues || col.enumValues.length === 0)
    ) {
      throw new Error(
        `Column "${colName}" needs at least one enum value (comma-separated).`,
      );
    }
    if (col.keyKind === 'fk') {
      if (!col.fkTarget) {
        throw new Error(`Select a target table for foreign key "${colName}".`);
      }
      if (col.fkOnDelete === 'set_null' && !col.optional) {
        throw new Error(
          `Column "${colName}" must be nullable when onDelete is "set_null".`,
        );
      }
    }

    let resolvedDefault: FieldDefaultValueInput | undefined;
    if (
      col.defaultValue !== undefined &&
      col.defaultValue !== null &&
      col.defaultValue.trim().length > 0
    ) {
      resolvedDefault = parseDefaultValueInput(resolvedType, col.defaultValue);
    }

    const nextIndexed =
      col.keyKind === 'fk' ||
      (indexes ? indexedNames.has(colName) : col.indexed);

    preparedFields.push({
      name: colName,
      type: resolvedType,
      nullable: col.optional,
      unique: Boolean(col.unique),
      indexed: nextIndexed,
      ...(resolvedType === 'enum' && col.enumValues
        ? { enumValues: col.enumValues }
        : {}),
      ...(resolvedDefault !== undefined
        ? { defaultValue: resolvedDefault }
        : {}),
      ...(col.keyKind === 'fk' && col.fkTarget
        ? {
            references: {
              table: col.fkTarget,
              onDelete: col.fkOnDelete ?? 'restrict',
            },
          }
        : {}),
    });
  }

  return createTable({
    name: trimmedName,
    primaryKey,
    timestamps: useTimestamps,
    ...(preparedFields.length > 0 ? { columns: preparedFields } : {}),
  });
}
