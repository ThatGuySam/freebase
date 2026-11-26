import {
  combineFiltersWithAnd,
  combineFiltersWithOr,
  type FilterNode,
} from '@baas/filters';
import { sql, type Expression, type SqlBool, type Transaction } from 'kysely';
import {
  INTERNAL_SYSTEM_TABLES,
  isWriteOnlyColumn,
  type AccessDecision,
  type AccessGate,
} from '../access/access-gate.js';
import type { FilterSqlCompiler } from '../access/filter-compiler-contract.js';
import type { RequestActor } from '../auth/request-actor.js';
import type { DatabaseClient, DynamicDatabase } from '../db/database-types.js';
import { AppError, mapDatabaseError } from '../errors/app-error.js';
import type { ServerPlugin, WriteLifecycleEvent } from '../plugins/server-plugin.js';
import type {
  ColumnSchema,
  SchemaRegistry,
  TableSchema,
} from '../schema/schema-types.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIGNED_INT_PATTERN = /^-?\d+$/;
const NUMERIC_PATTERN = /^-?\d+(?:\.\d+)?$/;

const INT2_MIN = -32_768n;
const INT2_MAX = 32_767n;
const INT4_MIN = -2_147_483_648n;
const INT4_MAX = 2_147_483_647n;
const INT8_MIN = -9_223_372_036_854_775_808n;
const INT8_MAX = 9_223_372_036_854_775_807n;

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
    INTERNAL_SYSTEM_TABLES.has(tableSchema.name)
  ) {
    throw new AppError('NOT_FOUND');
  }

  const decision = await ctx.accessGate.authorizeTableAction(
    ctx.actor,
    tableSchema.name,
    op.action,
    trx,
  );
  if (!decision.allowed) {
    throw new AppError('NOT_FOUND');
  }

  if (tableSchema.isView) {
    throw new AppError('READ_ONLY_VIEW', `View "${tableSchema.name}" is read-only`);
  }

  if (op.action === 'create' || op.action === 'update') {
    if (!isPlainObject(op.data)) {
      throw new AppError('BAD_REQUEST', 'Write payload must be a JSON object');
    }
  }

  const tableIdent = sql.id(tableSchema.schemaName, tableSchema.name);
  let rawRow: Record<string, unknown>;
  let effectiveCheckFilter: FilterNode | null = decision.checkFilter;

  if (op.action === 'create') {
    const preparedData = validateAndPrepareWriteData(
      op.data,
      tableSchema,
      decision.allowedFields,
      false,
    );
    const scopedFilters = resolveRuleScopedWriteFilters(
      'create',
      Object.keys(preparedData),
      decision,
      tableSchema.name,
      ctx.actor.isAdmin,
    );
    effectiveCheckFilter = scopedFilters.checkFilter;

    const entries = Object.entries(preparedData);
    const insertQuery =
      entries.length === 0
        ? sql<
            Record<string, unknown>
          >`INSERT INTO ${tableIdent} DEFAULT VALUES RETURNING *`
        : sql<Record<string, unknown>>`INSERT INTO ${tableIdent} (${sql.join(
            entries.map(([col]) => sql.id(col)),
            sql`, `,
          )}) VALUES (${sql.join(
            entries.map(([, val]) => sql`${val}`),
            sql`, `,
          )}) RETURNING *`;

    const insertResult = await insertQuery.execute(trx);
    const inserted = insertResult.rows[0];
    if (!inserted) {
      throw new AppError('INTERNAL_ERROR', 'Insert did not return a row');
    }
    rawRow = inserted;
  } else if (op.action === 'update') {
    const pkColumn = tableSchema.primaryKey[0];
    if (tableSchema.primaryKey.length !== 1 || !pkColumn) {
      throw new AppError(
        'BAD_REQUEST',
        'Single-record update requires a single-column primary key',
      );
    }
    validateRecordId(op.id);

    const pkColumnSchema = tableSchema.columns.get(pkColumn);
    if (pkColumnSchema && !isSyntacticallyValidPkValue(op.id, pkColumnSchema)) {
      throw new AppError('NOT_FOUND');
    }

    const preparedData = validateAndPrepareWriteData(
      op.data,
      tableSchema,
      decision.allowedFields,
      true,
    );
    const scopedFilters = resolveRuleScopedWriteFilters(
      'update',
      Object.keys(preparedData),
      decision,
      tableSchema.name,
      ctx.actor.isAdmin,
    );
    effectiveCheckFilter = scopedFilters.checkFilter;

    const setAssignments = Object.entries(preparedData).map(
      ([col, val]) => sql`${sql.id(col)} = ${val}`,
    );
    const wherePredicates: Expression<SqlBool>[] = [
      sql<SqlBool>`${sql.id('t', pkColumn)} = ${op.id}`,
    ];

    if (scopedFilters.rowFilter) {
      const rowExpr = await ctx.compileFilter(scopedFilters.rowFilter, tableSchema, {
        schemaRegistry: ctx.schemaRegistry,
        accessGate: ctx.accessGate,
        actor: ctx.actor,
        alias: 't',
        executor: trx,
      });
      wherePredicates.push(rowExpr);
    }

    const updateQuery = sql<Record<string, unknown>>`UPDATE ${tableIdent} AS ${sql.id(
      't',
    )} SET ${sql.join(setAssignments, sql`, `)} WHERE ${sql.join(
      wherePredicates,
      sql` AND `,
    )} RETURNING *`;

    const updateResult = await updateQuery.execute(trx);
    const updated = updateResult.rows[0];
    if (!updated) {
      throw new AppError('NOT_FOUND');
    }
    rawRow = updated;
  } else {
    const pkColumn = tableSchema.primaryKey[0];
    if (tableSchema.primaryKey.length !== 1 || !pkColumn) {
      throw new AppError(
        'BAD_REQUEST',
        'Single-record delete requires a single-column primary key',
      );
    }
    validateRecordId(op.id);

    const pkColumnSchema = tableSchema.columns.get(pkColumn);
    if (pkColumnSchema && !isSyntacticallyValidPkValue(op.id, pkColumnSchema)) {
      throw new AppError('NOT_FOUND');
    }

    const wherePredicates: Expression<SqlBool>[] = [
      sql<SqlBool>`${sql.id('t', pkColumn)} = ${op.id}`,
    ];

    if (decision.rowFilter) {
      const rowExpr = await ctx.compileFilter(decision.rowFilter, tableSchema, {
        schemaRegistry: ctx.schemaRegistry,
        accessGate: ctx.accessGate,
        actor: ctx.actor,
        alias: 't',
        executor: trx,
      });
      wherePredicates.push(rowExpr);
    }

    const deleteQuery = sql<
      Record<string, unknown>
    >`DELETE FROM ${tableIdent} AS ${sql.id(
      't',
    )} WHERE ${sql.join(wherePredicates, sql` AND `)} RETURNING *`;

    const deleteResult = await deleteQuery.execute(trx);
    const deleted = deleteResult.rows[0];
    if (!deleted) {
      throw new AppError('NOT_FOUND');
    }
    rawRow = deleted;
  }

  if (
    (op.action === 'create' || op.action === 'update') &&
    effectiveCheckFilter !== null
  ) {
    await verifyAfterSaveCheckFilter(trx, tableSchema, rawRow, effectiveCheckFilter, ctx);
  }

  const normalizedRow = normalizeRowValues(rawRow, tableSchema);
  const sanitizedRow = stripWriteOnlyColumns(normalizedRow, tableSchema.name);
  const visibleRecord = await filterReadableFields(sanitizedRow, tableSchema, ctx, trx);

  const event: WriteLifecycleEvent = {
    table: tableSchema.name,
    action: op.action,
    record: sanitizedRow,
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
    result = await dbClient.withTimeout((trx) => executeWriteInTransaction(trx, op, ctx));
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

function isSyntacticallyValidPkValue(id: string, pkColumn: ColumnSchema): boolean {
  if (id.includes('\0')) {
    return false;
  }

  const udt = pkColumn.udtName.toLowerCase();
  const dataType = pkColumn.dataType.toLowerCase();

  if (udt === 'uuid' || dataType === 'uuid') {
    return UUID_PATTERN.test(id);
  }

  if (udt === 'int2' || dataType === 'smallint') {
    return isSignedIntegerWithinBounds(id, INT2_MIN, INT2_MAX);
  }

  if (udt === 'int4' || dataType === 'integer') {
    return isSignedIntegerWithinBounds(id, INT4_MIN, INT4_MAX);
  }

  if (udt === 'int8' || dataType === 'bigint') {
    return isSignedIntegerWithinBounds(id, INT8_MIN, INT8_MAX);
  }

  if (udt === 'numeric' || dataType === 'numeric' || dataType === 'decimal') {
    return NUMERIC_PATTERN.test(id);
  }

  if (pkColumn.isEnum && pkColumn.enumValues && pkColumn.enumValues.length > 0) {
    return pkColumn.enumValues.includes(id);
  }

  return true;
}

function isSignedIntegerWithinBounds(raw: string, min: bigint, max: bigint): boolean {
  if (!SIGNED_INT_PATTERN.test(raw)) {
    return false;
  }
  try {
    const parsed = BigInt(raw);
    return parsed >= min && parsed <= max;
  } catch {
    return false;
  }
}

function resolveRuleScopedWriteFilters(
  action: 'create' | 'update',
  writtenKeys: readonly string[],
  decision: AccessDecision,
  tableName: string,
  isAdmin: boolean,
): { rowFilter: FilterNode | null; checkFilter: FilterNode | null } {
  if (isAdmin || !decision.rules || decision.rules.length === 0) {
    return {
      rowFilter: decision.rowFilter,
      checkFilter: decision.checkFilter,
    };
  }

  const rules = decision.rules;

  if (writtenKeys.length === 0) {
    const hasUnrestrictedCheck = rules.some((r) => r.checkFilter === null);
    return {
      rowFilter: decision.rowFilter,
      checkFilter: hasUnrestrictedCheck
        ? null
        : combineFiltersWithOr(rules.map((r) => r.checkFilter)),
    };
  }

  const perKeyRowFilters: FilterNode[] = [];
  const perKeyCheckFilters: FilterNode[] = [];

  for (const key of writtenKeys) {
    const rulesForKey = rules.filter((r) => r.fields === '*' || r.fields.has(key));
    if (rulesForKey.length === 0) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Field "${key}" is not writable on table "${tableName}"`,
        { table: tableName, field: key },
      );
    }

    if (action === 'update' && !rulesForKey.some((r) => r.rowFilter === null)) {
      const combinedKeyRowFilter = combineFiltersWithOr(
        rulesForKey.map((r) => r.rowFilter),
      );
      if (combinedKeyRowFilter) {
        perKeyRowFilters.push(combinedKeyRowFilter);
      }
    }

    if (!rulesForKey.some((r) => r.checkFilter === null)) {
      const combinedKeyCheckFilter = combineFiltersWithOr(
        rulesForKey.map((r) => r.checkFilter),
      );
      if (combinedKeyCheckFilter) {
        perKeyCheckFilters.push(combinedKeyCheckFilter);
      }
    }
  }

  return {
    rowFilter:
      action === 'update' ? combineFiltersWithAnd(perKeyRowFilters) : decision.rowFilter,
    checkFilter: combineFiltersWithAnd(perKeyCheckFilters),
  };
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

    setSafeProperty(
      prepared,
      key,
      prepareColumnValue(column, rawValue, tableSchema.name),
    );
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
  savedRow: Record<string, unknown>,
  checkFilter: FilterNode,
  ctx: WriteContext,
): Promise<void> {
  const checkExpr = await ctx.compileFilter(checkFilter, tableSchema, {
    schemaRegistry: ctx.schemaRegistry,
    accessGate: ctx.accessGate,
    actor: ctx.actor,
    alias: 't',
    executor: trx,
  });

  const predicates: Expression<SqlBool>[] = [];

  if (tableSchema.primaryKey.length > 0) {
    for (const pkCol of tableSchema.primaryKey) {
      const pkValue = savedRow[pkCol];
      if (pkValue === null || pkValue === undefined) {
        predicates.push(sql<SqlBool>`${sql.id('t', pkCol)} IS NULL`);
      } else {
        predicates.push(sql<SqlBool>`${sql.id('t', pkCol)} = ${pkValue}`);
      }
    }
  } else {
    for (const [colName, colSchema] of tableSchema.columns.entries()) {
      if (
        colSchema.udtName === 'json' ||
        colSchema.udtName === 'jsonb' ||
        colSchema.dataType === 'json' ||
        colSchema.dataType === 'jsonb'
      ) {
        continue;
      }
      const colValue = savedRow[colName];
      if (colValue === null || colValue === undefined) {
        predicates.push(sql<SqlBool>`${sql.id('t', colName)} IS NULL`);
      } else {
        predicates.push(sql<SqlBool>`${sql.id('t', colName)} = ${colValue}`);
      }
    }
  }

  predicates.push(checkExpr);

  const tableIdent = sql.id(tableSchema.schemaName, tableSchema.name);
  const verifiedResult = await sql<{ matched: number }>`SELECT 1 AS ${sql.id(
    'matched',
  )} FROM ${tableIdent} AS ${sql.id('t')} WHERE ${sql.join(
    predicates,
    sql` AND `,
  )} LIMIT 1`.execute(trx);

  if (verifiedResult.rows.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'Saved record violates policy check rules');
  }
}

function normalizeRowValues(
  row: Record<string, unknown>,
  tableSchema: TableSchema,
): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(row)) {
    const col = tableSchema.columns.get(key);
    setSafeProperty(normalized, key, normalizeSingleValue(value, col));
  }

  return normalized;
}

function stripWriteOnlyColumns(
  row: Record<string, unknown>,
  tableName: string,
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(row)) {
    if (isWriteOnlyColumn(tableName, key)) {
      continue;
    }
    setSafeProperty(sanitized, key, value);
  }

  return sanitized;
}

function formatLargeIntegerScalar(val: unknown): string {
  if (
    typeof val === 'string' ||
    typeof val === 'number' ||
    typeof val === 'bigint' ||
    typeof val === 'boolean'
  ) {
    return String(val);
  }
  return JSON.stringify(val);
}

function normalizeSingleValue(value: unknown, column: ColumnSchema | undefined): unknown {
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
      return (value as unknown[]).map((item) =>
        item === null || item === undefined ? null : formatLargeIntegerScalar(item),
      );
    }
    return formatLargeIntegerScalar(value);
  }

  if (Array.isArray(value)) {
    return (value as unknown[]).map((item) => normalizeSingleValue(item, undefined));
  }

  return value;
}

async function filterReadableFields(
  row: Record<string, unknown>,
  tableSchema: TableSchema,
  ctx: WriteContext,
  trx: Transaction<DynamicDatabase>,
): Promise<Record<string, unknown>> {
  const readDecision = await ctx.accessGate.authorizeTableAction(
    ctx.actor,
    tableSchema.name,
    'read',
    trx,
  );

  if (!readDecision.allowed) {
    return {};
  }

  if (readDecision.allowedFields !== '*') {
    const filtered: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      if (
        readDecision.allowedFields.has(key) &&
        !isWriteOnlyColumn(tableSchema.name, key)
      ) {
        setSafeProperty(filtered, key, value);
      }
    }
    return filtered;
  }

  return row;
}

function setSafeProperty(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  } else {
    target[key] = value;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
