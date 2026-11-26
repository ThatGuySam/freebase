import {
  combineFiltersWithOr,
  resolveFilterValue,
  type ComparisonOperator,
  type FieldComparisonNode,
  type FilterNode,
  type RelationFilterNode,
} from '@baas/filters';
import {
  sql,
  type Expression,
  type OperationNode,
  type RawBuilder,
  type SqlBool,
} from 'kysely';
import { isWriteOnlyColumn, type AccessDecision } from '../access/access-gate.js';
import type {
  CompileFilterContext,
  FilterSqlCompiler,
} from '../access/filter-compiler-contract.js';
import { AppError } from '../errors/app-error.js';
import type { ColumnSchema, TableSchema } from '../schema/schema-types.js';

export interface ExtendedCompileFilterContext extends CompileFilterContext {
  /**
   * When true (client-supplied filters), every referenced column must be permitted
   * by the actor's read AccessDecision (`allowedFields`), and unauthorized target
   * relations throw `UNKNOWN_FIELD`.
   *
   * When false (default, used for server-defined policy rowFilter / checkFilter),
   * filters may reference columns hidden from client output (e.g. `owner_id`).
   */
  enforceFieldVisibility?: boolean;
  /**
   * Optional timestamp used when resolving `$NOW`.
   */
  now?: Date;
}

interface InternalCompileState {
  nextSubqueryId: number;
  now: Date;
  readDecisionCache: Map<string, Promise<AccessDecision>>;
}

const DEFAULT_MAX_FILTER_DEPTH = 5;

class SafeSqlExpression<T> implements Expression<T> {
  readonly #node: OperationNode;

  constructor(source: Expression<T>) {
    this.#node = source.toOperationNode();
  }

  get expressionType(): T | undefined {
    return undefined;
  }

  toOperationNode(): OperationNode {
    return this.#node;
  }
}

function toSafeExpression<T>(builder: RawBuilder<T>): Expression<T> {
  return new SafeSqlExpression(builder);
}

/**
 * Compiles a `FilterNode` AST into a parameterized Kysely boolean SQL expression.
 *
 * Security invariants:
 * - Every table, schema, alias, and column name is emitted exclusively through `sql.id(...)`.
 * - Every operand value (including resolved `$CURRENT_USER` and `$NOW`) is bound as a SQL parameter.
 * - Nested relation filters enforce read `AccessDecision` + `rowFilter` at every hop.
 */
export async function compileFilterToSql(
  filter: FilterNode,
  table: TableSchema,
  context: ExtendedCompileFilterContext,
): Promise<Expression<SqlBool>> {
  const state: InternalCompileState = {
    nextSubqueryId: 0,
    now: context.now ?? new Date(),
    readDecisionCache: new Map(),
  };

  return compileFilterNode(filter, table, context, state);
}

// Compile-time verification against FilterSqlCompiler contract
function assertFilterCompilerContract(_fn: FilterSqlCompiler): void {
  // Intentionally empty — ensures compileFilterToSql satisfies FilterSqlCompiler
}
assertFilterCompilerContract(compileFilterToSql);

export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

/**
 * Returns true if `columnName` is only granted by a strict subset of restricted rules
 * in `readDecision.rules` and therefore requires `CASE WHEN` row-level masking.
 */
export function columnRequiresRuleMasking(
  columnName: string,
  readDecision: AccessDecision,
  isAdmin: boolean,
): boolean {
  if (isAdmin || !readDecision.rules || readDecision.rules.length === 0) {
    return false;
  }

  let grantingCount = 0;
  for (const rule of readDecision.rules) {
    if (rule.fields === '*' || rule.fields.has(columnName)) {
      if (rule.rowFilter === null) {
        return false;
      }
      grantingCount += 1;
    }
  }

  return grantingCount < readDecision.rules.length;
}

/**
 * Wraps `columnRef` in `(CASE WHEN <grantingRuleRowFilters> THEN <columnRef> ELSE NULL END)`
 * whenever `columnName` is only granted by a subset of restricted rules in `readDecision.rules`.
 * Returns `columnRef` wrapped as a safe `Expression` when no masking is needed.
 */
export async function buildRuleMaskedColumnSql(
  columnRef: Expression<unknown>,
  columnName: string,
  tableSchema: TableSchema,
  readDecision: AccessDecision,
  compileContext: ExtendedCompileFilterContext,
): Promise<Expression<unknown>> {
  const state: InternalCompileState = {
    nextSubqueryId: 0,
    now: compileContext.now ?? new Date(),
    readDecisionCache: new Map(),
  };

  return buildInternalRuleMaskedColumnSql(
    columnRef,
    columnName,
    tableSchema,
    readDecision,
    compileContext,
    state,
  );
}

async function buildInternalRuleMaskedColumnSql(
  columnRef: Expression<unknown>,
  columnName: string,
  tableSchema: TableSchema,
  readDecision: AccessDecision,
  compileContext: ExtendedCompileFilterContext,
  state: InternalCompileState,
): Promise<Expression<unknown>> {
  if (
    compileContext.actor.isAdmin ||
    !readDecision.rules ||
    readDecision.rules.length === 0
  ) {
    return new SafeSqlExpression(columnRef);
  }

  const rules = readDecision.rules;
  const grantingRowFilters: FilterNode[] = [];
  let grantingCount = 0;

  for (const rule of rules) {
    if (rule.fields === '*' || rule.fields.has(columnName)) {
      grantingCount += 1;
      if (rule.rowFilter === null) {
        return new SafeSqlExpression(columnRef);
      }
      grantingRowFilters.push(rule.rowFilter);
    }
  }

  if (grantingCount === rules.length) {
    return new SafeSqlExpression(columnRef);
  }

  if (grantingCount === 0) {
    return toSafeExpression(sql`NULL`);
  }

  const combinedGrantFilter = combineFiltersWithOr(grantingRowFilters);
  if (!combinedGrantFilter) {
    return new SafeSqlExpression(columnRef);
  }

  const grantingCond = await compileFilterNode(
    combinedGrantFilter,
    tableSchema,
    {
      ...compileContext,
      depth: 0,
      enforceFieldVisibility: false,
    },
    state,
  );

  return toSafeExpression(
    sql`(CASE WHEN ${grantingCond} THEN ${columnRef} ELSE NULL END)`,
  );
}

async function compileFilterNode(
  node: FilterNode,
  table: TableSchema,
  context: ExtendedCompileFilterContext,
  state: InternalCompileState,
): Promise<Expression<SqlBool>> {
  const depth = context.depth ?? 0;
  const maxDepth = context.maxDepth ?? DEFAULT_MAX_FILTER_DEPTH;

  if (depth > maxDepth) {
    throw new AppError(
      'LIMIT_EXCEEDED',
      `Filter nesting depth exceeds maximum of ${maxDepth}`,
      { maxDepth },
    );
  }

  switch (node.kind) {
    case 'logical': {
      if (node.children.length === 0) {
        return toSafeExpression(
          node.operator === '_and' ? sql<SqlBool>`true` : sql<SqlBool>`false`,
        );
      }

      const compiledChildren: Expression<SqlBool>[] = [];
      for (const child of node.children) {
        compiledChildren.push(await compileFilterNode(child, table, context, state));
      }

      if (compiledChildren.length === 1 && compiledChildren[0]) {
        return compiledChildren[0];
      }

      const separator = node.operator === '_and' ? sql` AND ` : sql` OR `;
      return toSafeExpression(sql<SqlBool>`(${sql.join(compiledChildren, separator)})`);
    }

    case 'not': {
      const compiledChild = await compileFilterNode(node.child, table, context, state);
      return toSafeExpression(sql<SqlBool>`NOT (${compiledChild})`);
    }

    case 'comparison': {
      return compileComparisonNode(node, table, context, state);
    }

    case 'relation': {
      return compileRelationNode(node, table, context, state);
    }
  }
}

async function compileComparisonNode(
  node: FieldComparisonNode,
  table: TableSchema,
  context: ExtendedCompileFilterContext,
  state: InternalCompileState,
): Promise<Expression<SqlBool>> {
  const column = table.columns.get(node.field);
  if (!column) {
    if (context.enforceFieldVisibility) {
      throw new AppError(
        'UNKNOWN_FIELD',
        `Unknown field "${node.field}" on table "${table.name}"`,
        { table: table.name, field: node.field },
      );
    }
    return toSafeExpression(sql<SqlBool>`false`);
  }

  if (isWriteOnlyColumn(table.name, column.name)) {
    if (context.enforceFieldVisibility) {
      throw new AppError(
        'UNKNOWN_FIELD',
        `Unknown field "${node.field}" on table "${table.name}"`,
        { table: table.name, field: node.field },
      );
    }
    return toSafeExpression(sql<SqlBool>`false`);
  }

  let decision: AccessDecision | undefined;
  if (context.enforceFieldVisibility) {
    decision = await getCachedReadDecision(context, table.name, state);
    if (
      !decision.allowed ||
      (decision.allowedFields !== '*' && !decision.allowedFields.has(column.name))
    ) {
      throw new AppError(
        'UNKNOWN_FIELD',
        `Unknown field "${node.field}" on table "${table.name}"`,
        { table: table.name, field: node.field },
      );
    }
  }

  let rawValue = node.value;
  if (context.actor.userId === null) {
    if (rawValue === '$CURRENT_USER') {
      if (
        node.operator !== '_in' &&
        node.operator !== '_notIn' &&
        node.operator !== '_isNull' &&
        node.operator !== '_isNotNull'
      ) {
        return toSafeExpression(sql<SqlBool>`false`);
      }
    } else if (Array.isArray(rawValue)) {
      rawValue = rawValue.filter((item) => item !== '$CURRENT_USER');
    }
  }

  const rawColRef = sql.id(context.alias, column.name);
  let colRef: Expression<unknown> = rawColRef;
  let isMasked = false;

  if (
    context.enforceFieldVisibility &&
    decision &&
    columnRequiresRuleMasking(column.name, decision, context.actor.isAdmin)
  ) {
    colRef = await buildInternalRuleMaskedColumnSql(
      rawColRef,
      column.name,
      table,
      decision,
      context,
      state,
    );
    isMasked = true;
  }

  const resolvedValue = resolveFilterValue(rawValue, {
    currentUserId: context.actor.userId,
    now: state.now,
  });

  return toSafeExpression(
    buildComparisonSql(
      colRef,
      column,
      node.operator,
      resolvedValue,
      table.name,
      isMasked,
    ),
  );
}

function buildComparisonSql(
  colRef: Expression<unknown>,
  column: ColumnSchema,
  operator: ComparisonOperator,
  value: unknown,
  tableName: string,
  isMasked = false,
): RawBuilder<SqlBool> {
  const effectiveNullable = column.isNullable || isMasked;
  switch (operator) {
    case '_equals': {
      if (value === undefined) {
        throw new AppError(
          'INVALID_FILTER',
          `Filter operator "_equals" on "${column.name}" requires a defined value`,
          { table: tableName, field: column.name, operator },
        );
      }
      if (value === null) {
        return sql<SqlBool>`${colRef} IS NULL`;
      }
      assertScalarComparable(value, operator, column.name, tableName);
      return sql<SqlBool>`${colRef} = ${value}`;
    }

    case '_notEquals': {
      if (value === undefined) {
        throw new AppError(
          'INVALID_FILTER',
          `Filter operator "_notEquals" on "${column.name}" requires a defined value`,
          { table: tableName, field: column.name, operator },
        );
      }
      if (value === null) {
        return sql<SqlBool>`${colRef} IS NOT NULL`;
      }
      assertScalarComparable(value, operator, column.name, tableName);
      if (effectiveNullable) {
        return sql<SqlBool>`(${colRef} <> ${value} OR ${colRef} IS NULL)`;
      }
      return sql<SqlBool>`${colRef} <> ${value}`;
    }

    case '_lessThan': {
      assertNonNullScalarComparable(value, operator, column.name, tableName);
      return sql<SqlBool>`${colRef} < ${value}`;
    }

    case '_lessThanOrEquals': {
      assertNonNullScalarComparable(value, operator, column.name, tableName);
      return sql<SqlBool>`${colRef} <= ${value}`;
    }

    case '_greaterThan': {
      assertNonNullScalarComparable(value, operator, column.name, tableName);
      return sql<SqlBool>`${colRef} > ${value}`;
    }

    case '_greaterThanOrEquals': {
      assertNonNullScalarComparable(value, operator, column.name, tableName);
      return sql<SqlBool>`${colRef} >= ${value}`;
    }

    case '_in': {
      if (!Array.isArray(value)) {
        throw new AppError(
          'INVALID_FILTER',
          `Filter operator "_in" on "${column.name}" requires an array`,
          { table: tableName, field: column.name, operator },
        );
      }
      if (value.length === 0) {
        return sql<SqlBool>`false`;
      }
      const nonNullItems: unknown[] = [];
      let hasNull = false;
      for (const item of value) {
        if (item === null) {
          hasNull = true;
        } else {
          assertScalarComparable(item, operator, column.name, tableName);
          nonNullItems.push(item);
        }
      }
      if (nonNullItems.length === 0) {
        return sql<SqlBool>`${colRef} IS NULL`;
      }
      const inClause = sql<SqlBool>`${colRef} IN (${sql.join(
        nonNullItems.map((item) => sql`${item}`),
        sql`, `,
      )})`;
      return hasNull ? sql<SqlBool>`(${inClause} OR ${colRef} IS NULL)` : inClause;
    }

    case '_notIn': {
      if (!Array.isArray(value)) {
        throw new AppError(
          'INVALID_FILTER',
          `Filter operator "_notIn" on "${column.name}" requires an array`,
          { table: tableName, field: column.name, operator },
        );
      }
      if (value.length === 0) {
        return sql<SqlBool>`true`;
      }
      const nonNullItems: unknown[] = [];
      let hasNull = false;
      for (const item of value) {
        if (item === null) {
          hasNull = true;
        } else {
          assertScalarComparable(item, operator, column.name, tableName);
          nonNullItems.push(item);
        }
      }
      if (nonNullItems.length === 0) {
        return sql<SqlBool>`${colRef} IS NOT NULL`;
      }
      const notInClause = sql<SqlBool>`${colRef} NOT IN (${sql.join(
        nonNullItems.map((item) => sql`${item}`),
        sql`, `,
      )})`;
      if (hasNull) {
        return sql<SqlBool>`(${notInClause} AND ${colRef} IS NOT NULL)`;
      }
      return effectiveNullable
        ? sql<SqlBool>`(${notInClause} OR ${colRef} IS NULL)`
        : notInClause;
    }

    case '_isNull': {
      if (typeof value !== 'boolean') {
        throw new AppError(
          'INVALID_FILTER',
          `Filter operator "_isNull" on "${column.name}" requires a boolean`,
          { table: tableName, field: column.name, operator },
        );
      }
      return value
        ? sql<SqlBool>`${colRef} IS NULL`
        : sql<SqlBool>`${colRef} IS NOT NULL`;
    }

    case '_isNotNull': {
      if (typeof value !== 'boolean') {
        throw new AppError(
          'INVALID_FILTER',
          `Filter operator "_isNotNull" on "${column.name}" requires a boolean`,
          { table: tableName, field: column.name, operator },
        );
      }
      return value
        ? sql<SqlBool>`${colRef} IS NOT NULL`
        : sql<SqlBool>`${colRef} IS NULL`;
    }

    case '_contains': {
      assertStringOperand(value, operator, column.name, tableName);
      const pattern = `%${escapeLikePattern(value)}%`;
      return sql<SqlBool>`(${colRef})::text LIKE ${pattern} ESCAPE '\\'`;
    }

    case '_notContains': {
      assertStringOperand(value, operator, column.name, tableName);
      const pattern = `%${escapeLikePattern(value)}%`;
      return sql<SqlBool>`(${colRef})::text NOT LIKE ${pattern} ESCAPE '\\'`;
    }

    case '_containsInsensitive': {
      assertStringOperand(value, operator, column.name, tableName);
      const pattern = `%${escapeLikePattern(value)}%`;
      return sql<SqlBool>`(${colRef})::text ILIKE ${pattern} ESCAPE '\\'`;
    }

    case '_startsWith': {
      assertStringOperand(value, operator, column.name, tableName);
      const pattern = `${escapeLikePattern(value)}%`;
      return sql<SqlBool>`(${colRef})::text LIKE ${pattern} ESCAPE '\\'`;
    }

    case '_endsWith': {
      assertStringOperand(value, operator, column.name, tableName);
      const pattern = `%${escapeLikePattern(value)}`;
      return sql<SqlBool>`(${colRef})::text LIKE ${pattern} ESCAPE '\\'`;
    }
  }
}

async function compileRelationNode(
  node: RelationFilterNode,
  table: TableSchema,
  context: ExtendedCompileFilterContext,
  state: InternalCompileState,
): Promise<Expression<SqlBool>> {
  const depth = context.depth ?? 0;
  const maxDepth = context.maxDepth ?? DEFAULT_MAX_FILTER_DEPTH;
  const nextDepth = depth + 1;

  if (nextDepth > maxDepth) {
    throw new AppError(
      'LIMIT_EXCEEDED',
      `Filter relation nesting exceeds maximum depth of ${maxDepth}`,
      { maxDepth },
    );
  }

  const relation = table.relations.get(node.relation);
  if (!relation) {
    if (context.enforceFieldVisibility) {
      throw new AppError(
        'UNKNOWN_FIELD',
        `Unknown field "${node.relation}" on table "${table.name}"`,
        { table: table.name, field: node.relation },
      );
    }
    return toSafeExpression(sql<SqlBool>`false`);
  }

  const targetTable = context.schemaRegistry.tables.get(relation.targetTable);
  if (!targetTable) {
    if (context.enforceFieldVisibility) {
      throw new AppError(
        'UNKNOWN_FIELD',
        `Unknown field "${node.relation}" on table "${table.name}"`,
        { table: table.name, field: node.relation },
      );
    }
    return toSafeExpression(sql<SqlBool>`false`);
  }

  const targetDecision = await getCachedReadDecision(context, targetTable.name, state);
  if (!targetDecision.allowed) {
    if (context.enforceFieldVisibility) {
      throw new AppError(
        'UNKNOWN_FIELD',
        `Unknown field "${node.relation}" on table "${table.name}"`,
        { table: table.name, field: node.relation },
      );
    }
    return toSafeExpression(sql<SqlBool>`false`);
  }

  let junctionTable: TableSchema | undefined;
  let junctionDecision: AccessDecision | undefined;
  if (relation.kind === 'many-to-many') {
    junctionTable = context.schemaRegistry.tables.get(relation.junctionTable);
    if (!junctionTable) {
      if (context.enforceFieldVisibility) {
        throw new AppError(
          'UNKNOWN_FIELD',
          `Unknown field "${node.relation}" on table "${table.name}"`,
          { table: table.name, field: node.relation },
        );
      }
      return toSafeExpression(sql<SqlBool>`false`);
    }

    junctionDecision = await getCachedReadDecision(context, junctionTable.name, state);
    if (!junctionDecision.allowed) {
      if (context.enforceFieldVisibility) {
        throw new AppError(
          'UNKNOWN_FIELD',
          `Unknown field "${node.relation}" on table "${table.name}"`,
          { table: table.name, field: node.relation },
        );
      }
      return toSafeExpression(sql<SqlBool>`false`);
    }
  }

  state.nextSubqueryId += 1;
  const subId = state.nextSubqueryId;
  const subAlias = `__fsub_${subId}`;

  const compiledNestedFilter = await compileFilterNode(
    node.filter,
    targetTable,
    {
      ...context,
      executor: context.executor,
      alias: subAlias,
      depth: nextDepth,
      maxDepth,
    },
    state,
  );

  const extraPredicates: Expression<SqlBool>[] = [compiledNestedFilter];

  if (targetDecision.rowFilter) {
    const compiledTargetPolicy = await compileFilterNode(
      targetDecision.rowFilter,
      targetTable,
      {
        ...context,
        executor: context.executor,
        alias: subAlias,
        depth: nextDepth,
        maxDepth,
        enforceFieldVisibility: false,
      },
      state,
    );
    extraPredicates.push(compiledTargetPolicy);
  }

  const targetTableIdent = sql.id(targetTable.schemaName, targetTable.name);

  if (relation.kind === 'many-to-one' || relation.kind === 'one-to-many') {
    const joinPredicate = sql<SqlBool>`${sql.id(subAlias, relation.targetColumn)} = ${sql.id(context.alias, relation.sourceColumn)}`;
    const allPredicates = [joinPredicate, ...extraPredicates];

    return toSafeExpression(
      sql<SqlBool>`EXISTS (SELECT 1 FROM ${targetTableIdent} AS ${sql.id(subAlias)} WHERE ${sql.join(
        allPredicates,
        sql` AND `,
      )})`,
    );
  }

  if (!junctionTable) {
    return toSafeExpression(sql<SqlBool>`false`);
  }

  const juncAlias = `__fjunc_${subId}`;
  const junctionTableIdent = sql.id(junctionTable.schemaName, junctionTable.name);

  const outerJoinPredicate = sql<SqlBool>`${sql.id(juncAlias, relation.junctionSourceColumn)} = ${sql.id(context.alias, relation.sourceColumn)}`;
  const allPredicates: Expression<SqlBool>[] = [outerJoinPredicate, ...extraPredicates];

  if (junctionDecision?.rowFilter) {
    const compiledJunctionPolicy = await compileFilterNode(
      junctionDecision.rowFilter,
      junctionTable,
      {
        ...context,
        executor: context.executor,
        alias: juncAlias,
        depth: nextDepth,
        maxDepth,
        enforceFieldVisibility: false,
      },
      state,
    );
    allPredicates.push(compiledJunctionPolicy);
  }

  return toSafeExpression(
    sql<SqlBool>`EXISTS (SELECT 1 FROM ${junctionTableIdent} AS ${sql.id(juncAlias)} INNER JOIN ${targetTableIdent} AS ${sql.id(subAlias)} ON ${sql.id(subAlias, relation.targetColumn)} = ${sql.id(juncAlias, relation.junctionTargetColumn)} WHERE ${sql.join(
      allPredicates,
      sql` AND `,
    )})`,
  );
}

function getCachedReadDecision(
  context: ExtendedCompileFilterContext,
  tableName: string,
  state: InternalCompileState,
): Promise<AccessDecision> {
  const existing = state.readDecisionCache.get(tableName);
  if (existing) {
    return existing;
  }
  const promise = context.accessGate.authorizeTableAction(
    context.actor,
    tableName,
    'read',
    context.executor,
  );
  state.readDecisionCache.set(tableName, promise);
  return promise;
}

function assertScalarComparable(
  value: unknown,
  operator: ComparisonOperator,
  fieldName: string,
  tableName: string,
): void {
  const valueType = typeof value;
  if (
    valueType !== 'string' &&
    valueType !== 'number' &&
    valueType !== 'boolean' &&
    valueType !== 'bigint' &&
    !(value instanceof Date)
  ) {
    throw new AppError(
      'INVALID_FILTER',
      `Filter operator "${operator}" on "${fieldName}" requires a scalar value`,
      { table: tableName, field: fieldName, operator },
    );
  }
}

function assertNonNullScalarComparable(
  value: unknown,
  operator: ComparisonOperator,
  fieldName: string,
  tableName: string,
): void {
  if (value === null || value === undefined) {
    throw new AppError(
      'INVALID_FILTER',
      `Filter operator "${operator}" on "${fieldName}" cannot compare against null`,
      { table: tableName, field: fieldName, operator },
    );
  }
  assertScalarComparable(value, operator, fieldName, tableName);
}

function assertStringOperand(
  value: unknown,
  operator: ComparisonOperator,
  fieldName: string,
  tableName: string,
): asserts value is string {
  if (typeof value !== 'string') {
    throw new AppError(
      'INVALID_FILTER',
      `Filter operator "${operator}" on "${fieldName}" requires a string value`,
      { table: tableName, field: fieldName, operator },
    );
  }
}
