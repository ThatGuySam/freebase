/**
 * Shared JSON filter AST & parser.
 * Used identically across REST API requests, permission rules, AI tools, and the admin grid.
 */

export const COMPARISON_OPERATORS = new Set([
  '_eq',
  '_neq',
  '_lt',
  '_lte',
  '_gt',
  '_gte',
  '_in',
  '_nin',
  '_null',
  '_nnull',
  '_contains',
  '_ncontains',
  '_icontains',
  '_starts_with',
  '_ends_with',
] as const);

export type ComparisonOperator =
  | '_eq'
  | '_neq'
  | '_lt'
  | '_lte'
  | '_gt'
  | '_gte'
  | '_in'
  | '_nin'
  | '_null'
  | '_nnull'
  | '_contains'
  | '_ncontains'
  | '_icontains'
  | '_starts_with'
  | '_ends_with';

export interface FilterVariableContext {
  currentUserId: string | null;
  now?: Date;
}

export type FilterNode =
  | LogicalFilterNode
  | NotFilterNode
  | FieldComparisonNode
  | RelationFilterNode;

export interface LogicalFilterNode {
  kind: 'logical';
  operator: '_and' | '_or';
  children: FilterNode[];
}

export interface NotFilterNode {
  kind: 'not';
  child: FilterNode;
}

export interface FieldComparisonNode {
  kind: 'comparison';
  field: string;
  operator: ComparisonOperator;
  value: unknown;
}

export interface RelationFilterNode {
  kind: 'relation';
  relation: string;
  filter: FilterNode;
}

export interface FilterParseOptions {
  maxDepth?: number;
}

export class FilterParseError extends Error {
  public readonly path: string;

  constructor(message: string, path = '$') {
    super(message);
    this.name = 'FilterParseError';
    this.path = path;
  }
}

export function parseFilterInput(
  raw: unknown,
  options: FilterParseOptions = {},
): FilterNode | null {
  if (raw === undefined || raw === null || raw === '') {
    return null;
  }

  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new FilterParseError('Filter must be valid JSON');
    }
  }

  if (!isPlainObject(parsed)) {
    throw new FilterParseError('Filter root must be a JSON object');
  }

  if (Object.keys(parsed).length === 0) {
    return null;
  }

  const maxDepth = options.maxDepth ?? 5;
  return parseFilterObject(parsed, '$', 0, maxDepth);
}

export function combineFiltersWithAnd(
  filters: Array<FilterNode | null | undefined>,
): FilterNode | null {
  const active = filters.filter((f): f is FilterNode => f !== null && f !== undefined);
  if (active.length === 0) {
    return null;
  }
  if (active.length === 1) {
    return active[0] ?? null;
  }
  return {
    kind: 'logical',
    operator: '_and',
    children: active,
  };
}

export function combineFiltersWithOr(
  filters: Array<FilterNode | null | undefined>,
): FilterNode | null {
  const active = filters.filter((f): f is FilterNode => f !== null && f !== undefined);
  if (active.length === 0) {
    return null;
  }
  if (active.length === 1) {
    return active[0] ?? null;
  }
  return {
    kind: 'logical',
    operator: '_or',
    children: active,
  };
}

/**
 * Resolves server-side filter variables ($CURRENT_USER, $NOW) into concrete parameter values.
 * Returned values are ALWAYS bound as SQL parameters — never interpolated into SQL text.
 */
export function resolveFilterValue(
  value: unknown,
  context: FilterVariableContext,
): unknown {
  if (typeof value === 'string') {
    if (value === '$CURRENT_USER') {
      return context.currentUserId;
    }
    if (value === '$NOW') {
      return (context.now ?? new Date()).toISOString();
    }
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => resolveFilterValue(item, context));
  }

  return value;
}

function parseFilterObject(
  obj: Record<string, unknown>,
  path: string,
  depth: number,
  maxDepth: number,
): FilterNode {
  if (depth > maxDepth) {
    throw new FilterParseError(
      `Filter nesting exceeds maximum depth of ${maxDepth}`,
      path,
    );
  }

  const entries = Object.entries(obj);
  if (entries.length === 0) {
    throw new FilterParseError('Filter object cannot be empty', path);
  }

  const nodes: FilterNode[] = [];

  for (const [key, value] of entries) {
    if (key === '_and' || key === '_or') {
      if (!Array.isArray(value) || value.length === 0) {
        throw new FilterParseError(`${key} must be a non-empty array`, `${path}.${key}`);
      }
      const children = value.map((item, idx) => {
        if (!isPlainObject(item)) {
          throw new FilterParseError(
            `${key}[${idx}] must be an object`,
            `${path}.${key}[${idx}]`,
          );
        }
        return parseFilterObject(item, `${path}.${key}[${idx}]`, depth, maxDepth);
      });
      nodes.push({ kind: 'logical', operator: key, children });
      continue;
    }

    if (key === '_not') {
      if (!isPlainObject(value)) {
        throw new FilterParseError('_not must be an object', `${path}._not`);
      }
      nodes.push({
        kind: 'not',
        child: parseFilterObject(value, `${path}._not`, depth, maxDepth),
      });
      continue;
    }

    if (key.startsWith('_')) {
      throw new FilterParseError(`Unknown filter operator "${key}"`, `${path}.${key}`);
    }

    if (!isPlainObject(value)) {
      throw new FilterParseError(
        `Filter on "${key}" must be an operator or relation object`,
        `${path}.${key}`,
      );
    }

    const subEntries = Object.entries(value);
    if (subEntries.length === 0) {
      throw new FilterParseError(
        `Filter on "${key}" cannot be empty`,
        `${path}.${key}`,
      );
    }

    const allOperators = subEntries.every(([subKey]) => subKey.startsWith('_'));
    const anyOperators = subEntries.some(
      ([subKey]) =>
        subKey.startsWith('_') &&
        subKey !== '_and' &&
        subKey !== '_or' &&
        subKey !== '_not',
    );

    if (allOperators && anyOperators) {
      for (const [opKey, opVal] of subEntries) {
        if (!isComparisonOperator(opKey)) {
          throw new FilterParseError(
            `Unsupported comparison operator "${opKey}"`,
            `${path}.${key}.${opKey}`,
          );
        }
        validateOperatorOperand(opKey, opVal, `${path}.${key}.${opKey}`);
        nodes.push({
          kind: 'comparison',
          field: key,
          operator: opKey,
          value: opVal,
        });
      }
    } else {
      nodes.push({
        kind: 'relation',
        relation: key,
        filter: parseFilterObject(value, `${path}.${key}`, depth + 1, maxDepth),
      });
    }
  }

  if (nodes.length === 1 && nodes[0]) {
    return nodes[0];
  }

  return {
    kind: 'logical',
    operator: '_and',
    children: nodes,
  };
}

function validateOperatorOperand(
  operator: ComparisonOperator,
  value: unknown,
  path: string,
): void {
  if (operator === '_in' || operator === '_nin') {
    if (!Array.isArray(value)) {
      throw new FilterParseError(`${operator} requires an array value`, path);
    }
    return;
  }

  if (operator === '_null' || operator === '_nnull') {
    if (typeof value !== 'boolean') {
      throw new FilterParseError(`${operator} requires a boolean value`, path);
    }
    return;
  }

  if (
    operator === '_contains' ||
    operator === '_ncontains' ||
    operator === '_icontains' ||
    operator === '_starts_with' ||
    operator === '_ends_with'
  ) {
    if (typeof value !== 'string') {
      throw new FilterParseError(`${operator} requires a string value`, path);
    }
  }
}

function isComparisonOperator(value: string): value is ComparisonOperator {
  return COMPARISON_OPERATORS.has(value as ComparisonOperator);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
