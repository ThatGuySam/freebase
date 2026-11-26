import { sql, type Transaction } from 'kysely';
import {
  INTERNAL_SYSTEM_TABLES,
  type AccessGate,
} from '../access/access-gate.js';
import type { FilterSqlCompiler } from '../access/filter-compiler-contract.js';
import type { RequestActor } from '../auth/request-actor.js';
import type {
  DatabaseClient,
  DynamicDatabase,
} from '../db/database-types.js';
import { AppError, mapDatabaseError } from '../errors/app-error.js';
import type {
  ServerPlugin,
  WriteLifecycleEvent,
} from '../plugins/server-plugin.js';
import type {
  ColumnSchema,
  SchemaRegistry,
  TableSchema,
} from '../schema/schema-types.js';

export interface WriteContext {
  schemaRegistry: SchemaRegistry;
  accessGate: AccessGate;
  actor: RequestActor;
  compileFilter: FilterSqlCompiler;
}

export type WriteOperationInput =
  | { action: 'create'; table: string; data: Record<string, unknown> }
  | {
      action: 'update';
      table: string;
      id: string;
      data: Record<string, unknown>;
    }
  | { action: 'delete'; table: string; id: string };

export interface WriteOperationResult {
  record: Record<string, unknown>;
  event: WriteLifecycleEvent;
}

/**
 * Executes a single create, update, or delete operation inside an existing Kysely transaction.
 * Used directly by both single-record CRUD routes (via `executeSingleWrite`) and `POST /system/batch`.
 */
export async function executeWriteInTransaction(
  trx: Transaction<DynamicDatabase>,
  op: WriteOperationInput,
  ctx: WriteContext,
): Promise<WriteOperationResult> {
  if (typeof op.table !== 'string' || op.table.trim().length === 0) {
    throw new AppError('BAD_REQUEST', 'Table name is required');
  }

  const tableSchema = ctx.schemaRegistry.tables.get(op.table);
  if (
    !tableSchema ||
    tableSchema.isInternal ||
    INTERNAL_SYSTEM_TABLES.has(op.table)
  ) {
    if (
      op.table.startsWith('system_') &&
      !tableSchema &&
      !INTERNAL_SYSTEM_TABLES.has(op.table)
    ) {
      throw new AppError(
        'RESERVED_TABLE',
        'Cannot create or modify reserved system_ tables',
      );
    }
    throw new AppError('NOT_FOUND', `Table "${op.table}" not found`);
  }

  if (tableSchema.isView) {
    throw new AppError(
      'READ_ONLY_VIEW',
      `View "${tableSchema.name}" is read-only`,
    );
  }

  const decision = await ctx.accessGate.authorizeTableAction(
    ctx.actor,
    tableSchema.name,
    op.action,
  );
  if (!decision.allowed) {
    throw new AppError('NOT_FOUND');
  }

  const qualifiedTable = `${tableSchema.schemaName}.${tableSchema.name}`;
  const aliasedTable = `${qualifiedTable} as t`;

  let rawRow: Record<string, unknown>;

  if (op.action === 'create') {
    const preparedData = validateAndPrepareWriteData(
      op.data,
      tableSchema,
      decision.allowedFields,
      false,
    );

    const inserted =
      Object.keys(preparedData).length === 0
        ? await trx
            .insertInto(qualifiedTable)
            .defaultValues()
            .returningAll()
            .executeTakeFirst()
        : await trx
            .insertInto(qualifiedTable)
            .values(preparedData)
            .returningAll()
            .executeTakeFirst();

    if (!inserted) {
      throw new AppError('INTERNAL_ERROR', 'Insert did not return a row');
    }
    rawRow = inserted;
  } else if (op.action === 'update') {
    if (tableSchema.primaryKey.length !== 1) {
      throw new AppError(
        'BAD_REQUEST',
        'Single-record update requires a single-column primary key',
      );
    }
    validateRecordId(op.id);

    const preparedData = validateAndPrepareWriteData(
      op.data,
      tableSchema,
      decision.allowedFields,
      true,
    );

    const pkColumn = tableSchema.primaryKey[0]!;
    let query = trx
      .updateTable(aliasedTable)
      .set(preparedData)
      .where(sql<boolean>`${sql.ref(`t.${pkColumn}`)} = ${op.id}`);

    if (decision.rowFilter) {
      const rowExpr = await ctx.compileFilter(decision.rowFilter, tableSchema, {
        schemaRegistry: ctx.schemaRegistry,
        accessGate: ctx.accessGate,
        actor: ctx.actor,
        alias: 't',
      });
      query = query.where(rowExpr);
    }

    const updated = await query.returningAll().executeTakeFirst();
    if (!updated) {
      throw new AppError('NOT_FOUND');
    }
    rawRow = updated;
  } else {
    if (tableSchema.primaryKey.length !== 1) {
      throw new AppError(
        'BAD_REQUEST',
        'Single-record delete requires a single-column primary key',
      );
    }
    validateRecordId(op.id);

    const pkColumn = tableSchema.primaryKey[0]!;
    let query = trx
      .deleteFrom(aliasedTable)
      .where(sql<boolean>`${sql.ref(`t.${pkColumn}`)} = ${op.id}`);

    if (decision.rowFilter) {
      const rowExpr = await ctx.compileFilter(decision.rowFilter, tableSchema, {
        schemaRegistry: ctx.schemaRegistry,
        accessGate: ctx.accessGate,
        actor: ctx.actor,
        alias: 't',
      });
      query = query.where(rowExpr);
    }

    const deleted = await query.returningAll().executeTakeFirst();
    if (!deleted) {
      throw new AppError('NOT_FOUND');
    }
    rawRow = deleted;
  }

  if (
    (op.action === 'create' || op.action === 'update') &&
    decision.checkFilter !== null
  ) {
    await verifyAfterSaveCheckFilter(
      trx,
      tableSchema,
      aliasedTable,
      rawRow,
      decision.checkFilter,
      ctx,
    );
  }

  const normalizedRow = normalizeRowValues(rawRow, tableSchema);
  const visibleRecord = await filterReadableFields(
    normalizedRow,
    tableSchema,
    ctx,
  );

  const event: WriteLifecycleEvent = {
    table: tableSchema.name,
    action: op.action,
    record: normalizedRow,
    actor: ctx.actor,
  };

  return {
    record: visibleRecord,
    event,
  };
}

/**
 * Alias for `executeWriteInTransaction` as the single core write primitive.
 */
export const executeWrite = executeWriteInTransaction;

/**
 * Runs a single write operation inside a timeout-bounded transaction, maps database errors,
 * and triggers `onAfterWrite` plugin hooks once the transaction commits.
 */
export async function executeSingleWrite(
  dbClient: DatabaseClient,
  op: WriteOperationInput,
  ctx: WriteContext,
  plugins: readonly ServerPlugin[] = [],
): Promise<Record<string, unknown>> {
  let result: WriteOperationResult;
  try {
    result = await dbClient.withTimeout((trx) =>
      executeWriteInTransaction(trx, op, ctx),
    );
  } catch (err) {
    throw mapDatabaseError(err);
  }

  for (const plugin of plugins) {
    if (plugin.onAfterWrite) {
      await plugin.onAfterWrite([result.event]);
    }
  }

  return result.record;
}

function validateRecordId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || id.length === 0) {
    throw new AppError('BAD_REQUEST', 'Record id is required');
  }
}

function validateAndPrepareWriteData(
  data: unknown,
  tableSchema: TableSchema,
  allowedFields: ReadonlySet<string> | '*',
  requireNonEmpty: boolean,
): Record<string, unknown> {
  if (!isPlainObject(data)) {
    throw new AppError('BAD_REQUEST', 'Write payload must be a JSON object');
  }

  const prepared: Record<string, unknown> = {};

  for (const [key, rawValue] of Object.entries(data)) {
    const column = tableSchema.columns.get(key);
    if (!column) {
      throw new AppError(
        'UNKNOWN_FIELD',
        `Unknown column "${key}" on table "${tableSchema.name}"`,
        { table: tableSchema.name, field: key },
      );
    }

    const isWritable = allowedFields === '*' || allowedFields.has(key);
    if (!isWritable) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Field "${key}" is not writable on table "${tableSchema.name}"`,
        { table: tableSchema.name, field: key },
      );
    }

    if (rawValue === undefined) {
      continue;
    }

    prepared[key] = prepareColumnValue(column, rawValue, tableSchema.name);
  }

  if (requireNonEmpty && Object.keys(prepared).length === 0) {
    throw new AppError('BAD_REQUEST', 'Update payload cannot be empty');
  }

  return prepared;
}

function prepareColumnValue(
  column: ColumnSchema,
  value: unknown,
  tableName: string,
): unknown {
  if (value === null) {
    return null;
  }

  if (
    column.isEnum &&
    column.enumValues &&
    column.enumValues.length > 0 &&
    (typeof value !== 'string' || !column.enumValues.includes(value))
  ) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Invalid enum value for column "${column.name}" on table "${tableName}"`,
      {
        table: tableName,
        field: column.name,
        allowedValues: column.enumValues,
      },
    );
  }

  const isJsonColumn =
    column.udtName === 'json' ||
    column.udtName === 'jsonb' ||
    column.dataType === 'json' ||
    column.dataType === 'jsonb';

  if (isJsonColumn) {
    return JSON.stringify(value);
  }

  return value;
}

async function verifyAfterSaveCheckFilter(
  trx: Transaction<DynamicDatabase>,
  tableSchema: TableSchema,
  aliasedTable: string,
  savedRow: Record<string, unknown>,
  checkFilter: NonNullable<
    Awaited<ReturnType<AccessGate['authorizeTableAction']>>['checkFilter']
  >,
  ctx: WriteContext,
): Promise<void> {
  const checkExpr = await ctx.compileFilter(checkFilter, tableSchema, {
    schemaRegistry: ctx.schemaRegistry,
    accessGate: ctx.accessGate,
    actor: ctx.actor,
    alias: 't',
  });

  let checkQuery = trx
    .selectFrom(aliasedTable)
    .select(sql.lit(1).as('matched'));

  if (tableSchema.primaryKey.length > 0) {
    for (const pkCol of tableSchema.primaryKey) {
      const pkValue = savedRow[pkCol];
      if (pkValue === null || pkValue === undefined) {
        checkQuery = checkQuery.where(
          sql<boolean>`${sql.ref(`t.${pkCol}`)} is null`,
        );
      } else {
        checkQuery = checkQuery.where(
          sql<boolean>`${sql.ref(`t.${pkCol}`)} = ${pkValue}`,
        );
      }
    }
  } else {
    for (const [colName, colSchema] of tableSchema.columns.entries()) {
      if (colSchema.udtName === 'json' || colSchema.dataType === 'json') {
        continue;
      }
      const colValue = savedRow[colName];
      if (colValue === null || colValue === undefined) {
        checkQuery = checkQuery.where(
          sql<boolean>`${sql.ref(`t.${colName}`)} is null`,
        );
      } else {
        checkQuery = checkQuery.where(
          sql<boolean>`${sql.ref(`t.${colName}`)} = ${colValue}`,
        );
      }
    }
  }

  const verified = await checkQuery.where(checkExpr).executeTakeFirst();
  if (!verified) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Saved record violates policy check rules',
    );
  }
}

function normalizeRowValues(
  row: Record<string, unknown>,
  tableSchema: TableSchema,
): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(row)) {
    const col = tableSchema.columns.get(key);
    normalized[key] = normalizeSingleValue(value, col);
  }

  return normalized;
}

function normalizeSingleValue(
  value: unknown,
  column: ColumnSchema | undefined,
): unknown {
  if (value === null || value === undefined) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (typeof value === 'bigint') {
    return String(value);
  }

  if (column?.isLargeInteger) {
    if (Array.isArray(value)) {
      return value.map((item) =>
        item === null || item === undefined ? null : String(item),
      );
    }
    return String(value);
  }

  if (Array.isArray(value)) {
    return value.map((item) => normalizeSingleValue(item, undefined));
  }

  return value;
}

async function filterReadableFields(
  row: Record<string, unknown>,
  tableSchema: TableSchema,
  ctx: WriteContext,
): Promise<Record<string, unknown>> {
  const readDecision = await ctx.accessGate.authorizeTableAction(
    ctx.actor,
    tableSchema.name,
    'read',
  );

  if (!readDecision.allowed) {
    return {};
  }

  if (readDecision.allowedFields !== '*') {
    const filtered: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      if (readDecision.allowedFields.has(key)) {
        filtered[key] = value;
      }
    }
    return filtered;
  }

  return row;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
