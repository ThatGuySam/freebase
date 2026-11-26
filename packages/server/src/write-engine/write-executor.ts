import {
  combineFiltersWithAnd,
  combineFiltersWithOr,
  FilterParseError,
  parseFilterInput,
  type FilterNode,
} from '@baas/filters';
import {
  sql,
  type Expression,
  type RawBuilder,
  type SqlBool,
  type Transaction,
} from 'kysely';
import {
  INTERNAL_SYSTEM_TABLES,
  isWriteOnlyColumn,
  type AccessDecision,
  type AccessGate,
  type NormalizedPolicyRule,
} from '../access/access-gate.js';
import type { FilterSqlCompiler } from '../access/filter-compiler-contract.js';
import type { RequestActor } from '../auth/request-actor.js';
import type { DatabaseClient, DynamicDatabase } from '../db/database-types.js';
import { AppError, mapDatabaseError } from '../errors/app-error.js';
import type { ServerPlugin, WriteLifecycleEvent } from '../plugins/server-plugin.js';
import type { ExtendedCompileFilterContext } from '../query-engine/filter-compiler.js';
import type {
  ColumnSchema,
  SchemaRegistry,
  TableSchema,
} from '../schema/schema-types.js';
import { hashPassword } from '../system-access/password-hash.js';

const DEFAULT_MAX_NESTING_DEPTH = 5;
const CTID_COLUMN_ALIAS = '__baas_ctid';
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_BYTE_LENGTH = 256;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIGNED_INT_PATTERN = /^-?\d+$/;
const NUMERIC_PATTERN = /^-?\d+(?:\.\d+)?$/;
const SCRYPT_PASSWORD_HASH_PATTERN = /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/;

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
  maxNestingDepth?: number;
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

export interface FilterDeleteParams {
  table: string;
  filter: unknown;
}

export interface FilterDeleteOutcome {
  records: Array<Record<string, unknown>>;
  deletedCount: number;
  events: WriteLifecycleEvent[];
}

export interface FilterDeleteOptions {
  plugins?: readonly ServerPlugin[];
}

export interface FilterDeleteResult {
  records: Array<Record<string, unknown>>;
  deletedCount: number;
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

  const maxDepth = ctx.maxNestingDepth ?? DEFAULT_MAX_NESTING_DEPTH;
  const tableIdent = sql.id(tableSchema.schemaName, tableSchema.name);

  if (op.action === 'delete') {
    return executeDeleteInTransaction(
      trx,
      op.id,
      tableSchema,
      tableIdent,
      decision,
      ctx,
      maxDepth,
    );
  }

  let savedRow: Record<string, unknown>;
  let savedCtid: string;
  let effectiveCheckFilter: FilterNode | null = decision.checkFilter;
  let revokeSessionsForUserId: string | null = null;

  if (op.action === 'create') {
    const { preparedData, permissionKeys } = await validateAndPrepareWriteData(
      op.data,
      tableSchema,
      decision.allowedFields,
      'create',
    );
    const scopedFilters = resolveRuleScopedWriteFilters(
      'create',
      permissionKeys,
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
          >`INSERT INTO ${tableIdent} DEFAULT VALUES RETURNING ctid::text AS ${sql.id(
            CTID_COLUMN_ALIAS,
          )}, *`
        : sql<Record<string, unknown>>`INSERT INTO ${tableIdent} (${sql.join(
            entries.map(([col]) => sql.id(col)),
            sql`, `,
          )}) VALUES (${sql.join(
            entries.map(([, val]) => sql`${val}`),
            sql`, `,
          )}) RETURNING ctid::text AS ${sql.id(CTID_COLUMN_ALIAS)}, *`;

    const insertResult = await insertQuery.execute(trx);
    const inserted = insertResult.rows[0];
    if (!inserted) {
      throw new AppError('INTERNAL_ERROR', 'Insert did not return a row');
    }
    const extracted = extractCtidAndCleanRow(inserted);
    savedCtid = extracted.ctid;
    savedRow = extracted.cleanedRow;
  } else {
    const pkColumn = requireSinglePkColumn(tableSchema, 'update');
    validateRecordId(op.id);

    const pkColumnSchema = tableSchema.columns.get(pkColumn);
    if (pkColumnSchema && !isSyntacticallyValidPkValue(op.id, pkColumnSchema)) {
      throw new AppError('NOT_FOUND');
    }

    const { preparedData, permissionKeys } = await validateAndPrepareWriteData(
      op.data,
      tableSchema,
      decision.allowedFields,
      'update',
    );
    const setAssignments = Object.entries(preparedData).map(
      ([col, val]) => sql`${sql.id(col)} = ${val}`,
    );

    if (!ctx.actor.isAdmin && decision.rules && decision.rules.length > 0) {
      const rules = decision.rules;
      const preUpdateFilters = resolveRuleScopedWriteFilters(
        'update',
        permissionKeys,
        decision,
        tableSchema.name,
        false,
      );

      const ruleCaseSelects: RawBuilder<unknown>[] = [];
      for (let i = 0; i < rules.length; i += 1) {
        const rule = rules[i];
        if (!rule || rule.rowFilter === null) {
          ruleCaseSelects.push(sql`true AS ${sql.id(`__r${i}`)}`);
        } else {
          const ruleRowExpr = await compilePolicyFilter(
            rule.rowFilter,
            tableSchema,
            ctx,
            trx,
            maxDepth,
          );
          ruleCaseSelects.push(
            sql`(CASE WHEN (${ruleRowExpr}) THEN true ELSE false END) AS ${sql.id(
              `__r${i}`,
            )}`,
          );
        }
      }

      const lockPredicates: Expression<SqlBool>[] = [
        sql<SqlBool>`${sql.id('t', pkColumn)} = ${op.id}`,
      ];
      if (preUpdateFilters.rowFilter !== null) {
        const combinedRowExpr = await compilePolicyFilter(
          preUpdateFilters.rowFilter,
          tableSchema,
          ctx,
          trx,
          maxDepth,
        );
        lockPredicates.push(sql<SqlBool>`(${combinedRowExpr})`);
      }

      const lockResult = await sql<Record<string, unknown>>`SELECT ${sql.join(
        ruleCaseSelects,
        sql`, `,
      )} FROM ${tableIdent} AS ${sql.id('t')} WHERE ${sql.join(
        lockPredicates,
        sql` AND `,
      )} FOR UPDATE`.execute(trx);

      const lockRow = lockResult.rows[0];
      if (!lockRow) {
        throw new AppError('NOT_FOUND');
      }

      const matchedRules = rules.filter(
        (rule, idx) => rule.rowFilter === null || lockRow[`__r${idx}`] === true,
      );
      if (matchedRules.length === 0) {
        throw new AppError('NOT_FOUND');
      }

      const perKeyCheckFilters: FilterNode[] = [];
      for (const key of permissionKeys) {
        const matchedRulesForKey = matchedRules.filter((r) =>
          isFieldAllowedInSet(r.fields, tableSchema.name, key),
        );
        if (matchedRulesForKey.length === 0) {
          throw new AppError('NOT_FOUND');
        }
        if (!matchedRulesForKey.some((r) => r.checkFilter === null)) {
          const combinedKeyCheck = combineFiltersWithOr(
            matchedRulesForKey.map((r) => r.checkFilter),
          );
          if (combinedKeyCheck) {
            perKeyCheckFilters.push(combinedKeyCheck);
          }
        }
      }
      effectiveCheckFilter = combineFiltersWithAnd(perKeyCheckFilters);

      const updateResult = await sql<
        Record<string, unknown>
      >`UPDATE ${tableIdent} AS ${sql.id(
        't',
      )} SET ${sql.join(setAssignments, sql`, `)} WHERE ${sql.id(
        't',
        pkColumn,
      )} = ${op.id} RETURNING ctid::text AS ${sql.id(CTID_COLUMN_ALIAS)}, *`.execute(trx);

      const updated = updateResult.rows[0];
      if (!updated) {
        throw new AppError('NOT_FOUND');
      }
      const extracted = extractCtidAndCleanRow(updated);
      savedCtid = extracted.ctid;
      savedRow = extracted.cleanedRow;
    } else {
      const wherePredicates: Expression<SqlBool>[] = [
        sql<SqlBool>`${sql.id('t', pkColumn)} = ${op.id}`,
      ];
      if (decision.rowFilter !== null) {
        const rowExpr = await compilePolicyFilter(
          decision.rowFilter,
          tableSchema,
          ctx,
          trx,
          maxDepth,
        );
        wherePredicates.push(sql<SqlBool>`(${rowExpr})`);
      }

      const updateResult = await sql<
        Record<string, unknown>
      >`UPDATE ${tableIdent} AS ${sql.id(
        't',
      )} SET ${sql.join(setAssignments, sql`, `)} WHERE ${sql.join(
        wherePredicates,
        sql` AND `,
      )} RETURNING ctid::text AS ${sql.id(CTID_COLUMN_ALIAS)}, *`.execute(trx);

      const updated = updateResult.rows[0];
      if (!updated) {
        throw new AppError('NOT_FOUND');
      }
      const extracted = extractCtidAndCleanRow(updated);
      savedCtid = extracted.ctid;
      savedRow = extracted.cleanedRow;
      effectiveCheckFilter = decision.checkFilter;
    }

    if (
      tableSchema.name === 'system_users' &&
      (Object.prototype.hasOwnProperty.call(preparedData, 'password_hash') ||
        preparedData.status === 'suspended')
    ) {
      revokeSessionsForUserId = op.id;
    }
  }

  if (effectiveCheckFilter !== null) {
    await verifyAfterSaveCheckFilter(
      trx,
      tableSchema,
      savedCtid,
      effectiveCheckFilter,
      ctx,
      maxDepth,
    );
  }

  if (revokeSessionsForUserId !== null) {
    await sql`DELETE FROM ${sql.id(
      tableSchema.schemaName,
      'system_sessions',
    )} WHERE user_id = ${revokeSessionsForUserId}::uuid`.execute(trx);
  }

  const sanitizedRow = normalizeReturnedRow(
    savedRow,
    getNonWriteOnlyColumns(tableSchema),
  );
  const visibleRecord = await projectSavedRowForCaller(
    trx,
    tableSchema,
    savedRow,
    savedCtid,
    ctx,
    maxDepth,
  );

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
      try {
        await plugin.onAfterWrite([result.event]);
      } catch (err) {
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'plugin.after_write_failed',
            plugin: plugin.name,
            message: err instanceof Error ? err.message : 'Unknown plugin error',
          }),
        );
      }
    }
  }

  return result.record;
}

/**
 * Executes a filter-based multi-row delete inside an existing Kysely transaction.
 */
export async function executeFilterDeleteInTransaction(
  trx: Transaction<DynamicDatabase>,
  params: FilterDeleteParams,
  ctx: WriteContext,
): Promise<FilterDeleteOutcome> {
  if (typeof params.table !== 'string' || params.table.trim().length === 0) {
    throw new AppError('BAD_REQUEST', 'Table name is required');
  }

  const tableSchema = ctx.schemaRegistry.tables.get(params.table);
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
    'delete',
    trx,
  );
  if (!decision.allowed) {
    throw new AppError('NOT_FOUND');
  }

  if (tableSchema.isView) {
    throw new AppError('READ_ONLY_VIEW', `View "${tableSchema.name}" is read-only`);
  }

  if (
    params.filter === undefined ||
    params.filter === null ||
    (typeof params.filter === 'string' && params.filter.trim() === '')
  ) {
    throw new AppError(
      'BAD_REQUEST',
      'Filter delete requires a non-empty "filter" expression',
    );
  }

  const maxDepth = ctx.maxNestingDepth ?? DEFAULT_MAX_NESTING_DEPTH;

  let parsedAst: FilterNode | null;
  try {
    parsedAst = parseFilterInput(params.filter, { maxDepth });
  } catch (err) {
    if (err instanceof FilterParseError) {
      if (err.message.includes('exceeds maximum')) {
        throw new AppError('LIMIT_EXCEEDED', err.message, { path: err.path });
      }
      throw new AppError('INVALID_FILTER', err.message, { path: err.path });
    }
    throw err;
  }

  if (parsedAst === null) {
    throw new AppError(
      'BAD_REQUEST',
      'Filter delete requires a non-empty "filter" expression',
    );
  }

  const clientWhereSql = await compileClientDeleteFilter(
    parsedAst,
    tableSchema,
    ctx,
    trx,
    maxDepth,
  );

  const wherePredicates: Expression<SqlBool>[] = [sql<SqlBool>`(${clientWhereSql})`];
  if (decision.rowFilter !== null) {
    const deleteRowExpr = await compilePolicyFilter(
      decision.rowFilter,
      tableSchema,
      ctx,
      trx,
      maxDepth,
    );
    wherePredicates.push(sql<SqlBool>`(${deleteRowExpr})`);
  }

  const tableIdent = sql.id(tableSchema.schemaName, tableSchema.name);
  return executeWhereDeleteInTransaction(
    trx,
    tableSchema,
    tableIdent,
    wherePredicates,
    ctx,
    maxDepth,
  );
}

/**
 * Runs a filter-based delete operation inside a timeout-bounded transaction, maps database errors,
 * and triggers `onAfterWrite` plugin hooks once the transaction commits when at least one row was deleted.
 */
export async function executeFilterDelete(
  dbClient: DatabaseClient,
  params: FilterDeleteParams,
  ctx: WriteContext,
  pluginsOrOptions?: readonly ServerPlugin[] | FilterDeleteOptions,
): Promise<FilterDeleteResult> {
  const plugins = resolveFilterDeletePlugins(pluginsOrOptions);
  let outcome: FilterDeleteOutcome;
  try {
    outcome = await dbClient.withTimeout((trx) =>
      executeFilterDeleteInTransaction(trx, params, ctx),
    );
  } catch (err) {
    throw mapDatabaseError(err);
  }

  if (outcome.events.length > 0) {
    for (const plugin of plugins) {
      if (plugin.onAfterWrite) {
        try {
          await plugin.onAfterWrite(outcome.events);
        } catch (err) {
          console.error(
            JSON.stringify({
              level: 'error',
              event: 'plugin.after_write_failed',
              plugin: plugin.name,
              message: err instanceof Error ? err.message : 'Unknown plugin error',
            }),
          );
        }
      }
    }
  }

  return {
    records: outcome.records,
    deletedCount: outcome.deletedCount,
  };
}

function resolveFilterDeletePlugins(
  pluginsOrOptions?: readonly ServerPlugin[] | FilterDeleteOptions,
): readonly ServerPlugin[] {
  if (!pluginsOrOptions) {
    return [];
  }
  if (isReadonlyPluginArray(pluginsOrOptions)) {
    return pluginsOrOptions;
  }
  return pluginsOrOptions.plugins ?? [];
}

function isReadonlyPluginArray(
  value: readonly ServerPlugin[] | FilterDeleteOptions,
): value is readonly ServerPlugin[] {
  return Array.isArray(value);
}

async function executeDeleteInTransaction(
  trx: Transaction<DynamicDatabase>,
  id: string,
  tableSchema: TableSchema,
  tableIdent: ReturnType<typeof sql.id>,
  decision: AccessDecision,
  ctx: WriteContext,
  maxDepth: number,
): Promise<WriteOperationResult> {
  const pkColumn = requireSinglePkColumn(tableSchema, 'delete');
  validateRecordId(id);

  const pkColumnSchema = tableSchema.columns.get(pkColumn);
  if (pkColumnSchema && !isSyntacticallyValidPkValue(id, pkColumnSchema)) {
    throw new AppError('NOT_FOUND');
  }

  const wherePredicates: Expression<SqlBool>[] = [
    sql<SqlBool>`${sql.id('t', pkColumn)} = ${id}`,
  ];
  if (decision.rowFilter !== null) {
    const deleteRowExpr = await compilePolicyFilter(
      decision.rowFilter,
      tableSchema,
      ctx,
      trx,
      maxDepth,
    );
    wherePredicates.push(sql<SqlBool>`(${deleteRowExpr})`);
  }

  const outcome = await executeWhereDeleteInTransaction(
    trx,
    tableSchema,
    tableIdent,
    wherePredicates,
    ctx,
    maxDepth,
  );

  const visibleRecord = outcome.records[0];
  const event = outcome.events[0];
  if (!visibleRecord || !event) {
    throw new AppError('NOT_FOUND');
  }

  return {
    record: visibleRecord,
    event,
  };
}

async function executeWhereDeleteInTransaction(
  trx: Transaction<DynamicDatabase>,
  tableSchema: TableSchema,
  tableIdent: ReturnType<typeof sql.id>,
  wherePredicates: readonly Expression<SqlBool>[],
  ctx: WriteContext,
  maxDepth: number,
): Promise<FilterDeleteOutcome> {
  const readDecision = await ctx.accessGate.authorizeTableAction(
    ctx.actor,
    tableSchema.name,
    'read',
    trx,
  );
  const readableColumns = getReadableColumns(tableSchema, readDecision);
  const eventColumns = getNonWriteOnlyColumns(tableSchema);

  const returningItems: RawBuilder<unknown>[] = [sql`true AS ${sql.id('__deleted')}`];

  for (let i = 0; i < eventColumns.length; i += 1) {
    const col = eventColumns[i];
    if (col) {
      returningItems.push(sql`${sql.id('t', col.name)} AS ${sql.id(`__e${i}`)}`);
    }
  }

  if (readDecision.allowed && readableColumns.length > 0) {
    if (readDecision.rowFilter === null) {
      returningItems.push(sql`true AS ${sql.id('__readable')}`);
    } else {
      const readRowExpr = await compilePolicyFilter(
        readDecision.rowFilter,
        tableSchema,
        ctx,
        trx,
        maxDepth,
      );
      returningItems.push(
        sql`(CASE WHEN (${readRowExpr}) THEN true ELSE false END) AS ${sql.id(
          '__readable',
        )}`,
      );
    }

    const visibleSelects = await buildReadableColumnSelectExpressions(
      readableColumns,
      readDecision,
      tableSchema,
      ctx,
      trx,
      maxDepth,
    );
    returningItems.push(...visibleSelects);
  }

  const deleteResult = await sql<
    Record<string, unknown>
  >`DELETE FROM ${tableIdent} AS ${sql.id(
    't',
  )} WHERE ${sql.join(wherePredicates, sql` AND `)} RETURNING ${sql.join(
    returningItems,
    sql`, `,
  )}`.execute(trx);

  const records: Array<Record<string, unknown>> = [];
  const events: WriteLifecycleEvent[] = [];

  for (const deletedRow of deleteResult.rows) {
    const sanitizedRow = normalizeIndexedRow(deletedRow, eventColumns, '__e');
    const visibleRecord =
      readDecision.allowed && readableColumns.length > 0 && deletedRow.__readable === true
        ? normalizeIndexedRow(deletedRow, readableColumns, '__v')
        : {};
    records.push(visibleRecord);
    events.push({
      table: tableSchema.name,
      action: 'delete',
      record: sanitizedRow,
      actor: ctx.actor,
    });
  }

  return {
    records,
    deletedCount: deleteResult.rows.length,
    events,
  };
}

function requireSinglePkColumn(
  tableSchema: TableSchema,
  actionName: 'update' | 'delete',
): string {
  const pkColumn = tableSchema.primaryKey[0];
  if (tableSchema.primaryKey.length !== 1 || !pkColumn) {
    throw new AppError(
      'BAD_REQUEST',
      `Single-record ${actionName} requires a single-column primary key`,
    );
  }
  return pkColumn;
}

function extractCtidAndCleanRow(row: Record<string, unknown>): {
  ctid: string;
  cleanedRow: Record<string, unknown>;
} {
  const rawCtid = row[CTID_COLUMN_ALIAS];
  if (typeof rawCtid !== 'string' || rawCtid.length === 0) {
    throw new AppError('INTERNAL_ERROR', 'Write operation did not return row ctid');
  }
  const cleanedRow: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (key === CTID_COLUMN_ALIAS) {
      continue;
    }
    setSafeProperty(cleanedRow, key, value);
  }
  return { ctid: rawCtid, cleanedRow };
}

function compilePolicyFilter(
  filter: FilterNode,
  tableSchema: TableSchema,
  ctx: WriteContext,
  trx: Transaction<DynamicDatabase>,
  maxDepth: number,
): Promise<Expression<SqlBool>> {
  const compileContext: ExtendedCompileFilterContext = {
    schemaRegistry: ctx.schemaRegistry,
    accessGate: ctx.accessGate,
    actor: ctx.actor,
    alias: 't',
    executor: trx,
    maxDepth,
    enforceFieldVisibility: false,
  };
  return ctx.compileFilter(filter, tableSchema, compileContext);
}

function compileClientDeleteFilter(
  filter: FilterNode,
  tableSchema: TableSchema,
  ctx: WriteContext,
  trx: Transaction<DynamicDatabase>,
  maxDepth: number,
): Promise<Expression<SqlBool>> {
  const compileContext: ExtendedCompileFilterContext = {
    schemaRegistry: ctx.schemaRegistry,
    accessGate: ctx.accessGate,
    actor: ctx.actor,
    alias: 't',
    executor: trx,
    maxDepth,
    enforceFieldVisibility: true,
  };
  return ctx.compileFilter(filter, tableSchema, compileContext);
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
    const rulesForKey = rules.filter((r) =>
      isFieldAllowedInSet(r.fields, tableName, key),
    );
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

interface PreparedWritePayload {
  preparedData: Record<string, unknown>;
  permissionKeys: string[];
}

function isFieldAllowedInSet(
  fieldSet: ReadonlySet<string> | '*',
  tableName: string,
  fieldKey: string,
): boolean {
  if (fieldSet === '*') {
    return true;
  }
  if (tableName === 'system_users' && fieldKey === 'password') {
    return fieldSet.has('password') || fieldSet.has('password_hash');
  }
  return fieldSet.has(fieldKey);
}

async function validateAndPrepareWriteData(
  data: unknown,
  tableSchema: TableSchema,
  allowedFields: ReadonlySet<string> | '*',
  action: 'create' | 'update',
): Promise<PreparedWritePayload> {
  if (!isPlainObject(data)) {
    throw new AppError('BAD_REQUEST', 'Write payload must be a JSON object');
  }

  const isSystemUsers = tableSchema.name === 'system_users';
  if (isSystemUsers) {
    const rawPassword = Object.prototype.hasOwnProperty.call(data, 'password')
      ? data.password
      : undefined;
    const rawPasswordHash = Object.prototype.hasOwnProperty.call(data, 'password_hash')
      ? data.password_hash
      : undefined;
    if (rawPassword !== undefined && rawPasswordHash !== undefined) {
      throw new AppError(
        'BAD_REQUEST',
        'Cannot specify both "password" and "password_hash"',
      );
    }
  }

  const preparedData: Record<string, unknown> = {};
  const permissionKeys: string[] = [];
  let pendingPlaintextPassword: string | undefined;

  for (const [key, rawValue] of Object.entries(data)) {
    if (isSystemUsers && key === 'password') {
      if (!isFieldAllowedInSet(allowedFields, tableSchema.name, 'password')) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Field "password" is not writable on table "${tableSchema.name}"`,
          { table: tableSchema.name, field: 'password' },
        );
      }

      if (rawValue === undefined) {
        continue;
      }

      if (rawValue === null) {
        setSafeProperty(preparedData, 'password_hash', null);
        permissionKeys.push('password');
        continue;
      }

      if (typeof rawValue !== 'string') {
        throw new AppError('VALIDATION_ERROR', 'Password must be a string or null');
      }

      if (
        rawValue.length < MIN_PASSWORD_LENGTH ||
        Buffer.byteLength(rawValue, 'utf8') > MAX_PASSWORD_BYTE_LENGTH
      ) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Password must be between 8 and 256 bytes',
        );
      }

      pendingPlaintextPassword = rawValue;
      permissionKeys.push('password');
      continue;
    }

    const column = tableSchema.columns.get(key);
    if (!column) {
      throw new AppError(
        'UNKNOWN_FIELD',
        `Unknown column "${key}" on table "${tableSchema.name}"`,
        { table: tableSchema.name, field: key },
      );
    }

    const isWritable = isFieldAllowedInSet(allowedFields, tableSchema.name, key);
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

    if (isSystemUsers && key === 'password_hash' && rawValue !== null) {
      if (typeof rawValue !== 'string' || !SCRYPT_PASSWORD_HASH_PATTERN.test(rawValue)) {
        throw new AppError(
          'VALIDATION_ERROR',
          'password_hash must be a valid scrypt hash; use "password" to hash automatically',
        );
      }
    }

    setSafeProperty(
      preparedData,
      key,
      prepareColumnValue(column, rawValue, tableSchema.name),
    );
    permissionKeys.push(key);
  }

  if (
    action === 'update' &&
    Object.keys(preparedData).length === 0 &&
    pendingPlaintextPassword === undefined
  ) {
    throw new AppError('BAD_REQUEST', 'Update payload cannot be empty');
  }

  if (pendingPlaintextPassword !== undefined) {
    const hashed = await hashPassword(pendingPlaintextPassword);
    setSafeProperty(preparedData, 'password_hash', hashed);
  }

  if (
    isSystemUsers &&
    action === 'update' &&
    !Object.prototype.hasOwnProperty.call(preparedData, 'updated_at')
  ) {
    setSafeProperty(preparedData, 'updated_at', new Date().toISOString());
  }

  return {
    preparedData,
    permissionKeys,
  };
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
  savedCtid: string,
  checkFilter: FilterNode,
  ctx: WriteContext,
  maxDepth: number,
): Promise<void> {
  const checkExpr = await compilePolicyFilter(
    checkFilter,
    tableSchema,
    ctx,
    trx,
    maxDepth,
  );

  const tableIdent = sql.id(tableSchema.schemaName, tableSchema.name);
  const verifiedResult = await sql<{ matched: number }>`SELECT 1 AS ${sql.id(
    'matched',
  )} FROM ${tableIdent} AS ${sql.id('t')} WHERE ${sql.id(
    't',
    'ctid',
  )} = ${savedCtid}::tid AND (${checkExpr}) LIMIT 1`.execute(trx);

  if (verifiedResult.rows.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'Saved record violates policy check rules');
  }
}

function isRedactedOutputColumn(tableName: string, columnName: string): boolean {
  if (isWriteOnlyColumn(tableName, columnName)) {
    return true;
  }
  return tableName === 'system_users' && columnName === 'password';
}

function getNonWriteOnlyColumns(tableSchema: TableSchema): ColumnSchema[] {
  const cols: ColumnSchema[] = [];
  for (const col of tableSchema.columns.values()) {
    if (!isRedactedOutputColumn(tableSchema.name, col.name)) {
      cols.push(col);
    }
  }
  return cols;
}

function getReadableColumns(
  tableSchema: TableSchema,
  readDecision: AccessDecision,
): ColumnSchema[] {
  if (!readDecision.allowed) {
    return [];
  }
  const cols: ColumnSchema[] = [];
  for (const col of tableSchema.columns.values()) {
    if (isRedactedOutputColumn(tableSchema.name, col.name)) {
      continue;
    }
    if (readDecision.allowedFields === '*' || readDecision.allowedFields.has(col.name)) {
      cols.push(col);
    }
  }
  return cols;
}

type ColumnMaskRequirement =
  | { kind: 'unmasked' }
  | { kind: 'always_null' }
  | { kind: 'conditional'; subsetKey: string; filter: FilterNode };

function resolveColumnMaskRequirement(
  colName: string,
  rules: readonly NormalizedPolicyRule[],
): ColumnMaskRequirement {
  const grantingIndices: number[] = [];
  const grantingRowFilters: Array<FilterNode | null> = [];

  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i];
    if (rule && (rule.fields === '*' || rule.fields.has(colName))) {
      if (rule.rowFilter === null) {
        return { kind: 'unmasked' };
      }
      grantingIndices.push(i);
      grantingRowFilters.push(rule.rowFilter);
    }
  }

  if (grantingIndices.length === 0) {
    return { kind: 'always_null' };
  }

  if (grantingIndices.length === rules.length) {
    return { kind: 'unmasked' };
  }

  const combined = combineFiltersWithOr(grantingRowFilters);
  if (!combined) {
    return { kind: 'unmasked' };
  }

  return {
    kind: 'conditional',
    subsetKey: grantingIndices.join(','),
    filter: combined,
  };
}

function hasAnyRuleMaskedColumn(
  readableColumns: readonly ColumnSchema[],
  readDecision: AccessDecision,
  isAdmin: boolean,
): boolean {
  const rules = readDecision.rules;
  if (isAdmin || !rules || rules.length <= 1) {
    return false;
  }
  for (const col of readableColumns) {
    const req = resolveColumnMaskRequirement(col.name, rules);
    if (req.kind !== 'unmasked') {
      return true;
    }
  }
  return false;
}

async function buildReadableColumnSelectExpressions(
  readableColumns: readonly ColumnSchema[],
  readDecision: AccessDecision,
  tableSchema: TableSchema,
  ctx: WriteContext,
  trx: Transaction<DynamicDatabase>,
  maxDepth: number,
): Promise<RawBuilder<unknown>[]> {
  const rules = readDecision.rules;
  const maskingRules =
    !ctx.actor.isAdmin && rules !== undefined && rules.length > 1 ? rules : null;
  const compiledSubsetCache = new Map<string, Expression<SqlBool>>();
  const selects: RawBuilder<unknown>[] = [];

  for (let i = 0; i < readableColumns.length; i += 1) {
    const col = readableColumns[i];
    if (!col) {
      continue;
    }
    const aliasIdent = sql.id(`__v${i}`);
    const colRef = sql.id('t', col.name);

    if (!maskingRules) {
      selects.push(sql`${colRef} AS ${aliasIdent}`);
      continue;
    }

    const maskReq = resolveColumnMaskRequirement(col.name, maskingRules);
    if (maskReq.kind === 'unmasked') {
      selects.push(sql`${colRef} AS ${aliasIdent}`);
      continue;
    }

    if (maskReq.kind === 'always_null') {
      selects.push(sql`NULL AS ${aliasIdent}`);
      continue;
    }

    let conditionExpr = compiledSubsetCache.get(maskReq.subsetKey);
    if (!conditionExpr) {
      conditionExpr = await compilePolicyFilter(
        maskReq.filter,
        tableSchema,
        ctx,
        trx,
        maxDepth,
      );
      compiledSubsetCache.set(maskReq.subsetKey, conditionExpr);
    }

    selects.push(
      sql`CASE WHEN (${conditionExpr}) THEN ${colRef} ELSE NULL END AS ${aliasIdent}`,
    );
  }

  return selects;
}

async function projectSavedRowForCaller(
  trx: Transaction<DynamicDatabase>,
  tableSchema: TableSchema,
  savedRow: Record<string, unknown>,
  savedCtid: string,
  ctx: WriteContext,
  maxDepth: number,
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

  const readableColumns = getReadableColumns(tableSchema, readDecision);
  if (readableColumns.length === 0) {
    return {};
  }

  const needsRuleMasking = hasAnyRuleMaskedColumn(
    readableColumns,
    readDecision,
    ctx.actor.isAdmin,
  );

  if (readDecision.rowFilter === null && !needsRuleMasking) {
    return normalizeReturnedRow(savedRow, readableColumns);
  }

  const selectItems = await buildReadableColumnSelectExpressions(
    readableColumns,
    readDecision,
    tableSchema,
    ctx,
    trx,
    maxDepth,
  );

  const wherePredicates: Expression<SqlBool>[] = [
    sql<SqlBool>`${sql.id('t', 'ctid')} = ${savedCtid}::tid`,
  ];

  if (readDecision.rowFilter !== null) {
    const readRowExpr = await compilePolicyFilter(
      readDecision.rowFilter,
      tableSchema,
      ctx,
      trx,
      maxDepth,
    );
    wherePredicates.push(sql<SqlBool>`(${readRowExpr})`);
  }

  const tableIdent = sql.id(tableSchema.schemaName, tableSchema.name);
  const projResult = await sql<Record<string, unknown>>`SELECT ${sql.join(
    selectItems,
    sql`, `,
  )} FROM ${tableIdent} AS ${sql.id('t')} WHERE ${sql.join(
    wherePredicates,
    sql` AND `,
  )} LIMIT 1`.execute(trx);

  const projRow = projResult.rows[0];
  if (!projRow) {
    return {};
  }

  return normalizeIndexedRow(projRow, readableColumns, '__v');
}

function normalizeReturnedRow(
  row: Record<string, unknown>,
  columns: readonly ColumnSchema[],
): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  for (const col of columns) {
    setSafeProperty(normalized, col.name, normalizeSingleValue(row[col.name], col));
  }
  return normalized;
}

function normalizeIndexedRow(
  row: Record<string, unknown>,
  columns: readonly ColumnSchema[],
  aliasPrefix: string,
): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  for (let i = 0; i < columns.length; i += 1) {
    const col = columns[i];
    if (col) {
      setSafeProperty(
        normalized,
        col.name,
        normalizeSingleValue(row[`${aliasPrefix}${i}`], col),
      );
    }
  }
  return normalized;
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
