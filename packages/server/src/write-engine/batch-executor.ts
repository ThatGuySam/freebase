import type { DatabaseClient } from '../db/database-types.js';
import { AppError, mapDatabaseError } from '../errors/app-error.js';
import type { ServerPlugin, WriteLifecycleEvent } from '../plugins/server-plugin.js';
import {
  executeWriteInTransaction,
  type WriteContext,
  type WriteOperationInput,
} from './write-executor.js';

export const DEFAULT_MAX_BATCH_OPERATIONS = 100;

const STEP_REF_PATTERN = /^steps\[(-?\d+)\]\.(.+)$/;
const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

export interface BatchOperationInput {
  action: 'create' | 'update' | 'delete';
  table: string;
  id?: unknown;
  data?: Record<string, unknown>;
}

export interface BatchWriteRequest {
  operations: BatchOperationInput[];
}

export interface BatchWriteOptions {
  maxOperations?: number;
  plugins?: readonly ServerPlugin[];
}

/**
 * Executes an array of write operations sequentially inside a single Postgres transaction.
 * Supports `{ "$ref": "steps[<idx>].<fieldPath>" }` references to outputs of earlier steps.
 * Any error at any step rolls back all operations atomically.
 */
export async function executeBatchWrites(
  dbClient: DatabaseClient,
  input: BatchWriteRequest,
  ctx: WriteContext,
  pluginsOrOptions?: readonly ServerPlugin[] | BatchWriteOptions,
): Promise<Array<Record<string, unknown>>> {
  const { maxOperations, plugins } = normalizeBatchOptions(pluginsOrOptions);
  const committedEvents: WriteLifecycleEvent[] = [];

  const results = await dbClient.withTimeout(async (trx) => {
    const canBatch = await ctx.accessGate.authorizeSystemAction(ctx.actor, 'batch', trx);
    if (!canBatch) {
      throw new AppError('NOT_FOUND');
    }

    if (!isPlainObject(input)) {
      throw new AppError('BAD_REQUEST', 'Request body must be a JSON object');
    }

    if (!Array.isArray(input.operations) || input.operations.length === 0) {
      throw new AppError('BAD_REQUEST', 'Batch operations must be a non-empty array');
    }

    if (input.operations.length > maxOperations) {
      throw new AppError(
        'LIMIT_EXCEEDED',
        `Batch operations exceed maximum limit of ${maxOperations}`,
        {
          maxOperations,
          received: input.operations.length,
        },
      );
    }

    const stepResults: Array<Record<string, unknown>> = [];

    for (let i = 0; i < input.operations.length; i++) {
      const rawStep: unknown = input.operations[i];
      try {
        const resolvedOp = resolveStepOperation(rawStep, i, stepResults);
        const stepOutcome = await executeWriteInTransaction(trx, resolvedOp, ctx);
        stepResults.push(stepOutcome.record);
        committedEvents.push(stepOutcome.event);
      } catch (err) {
        const stepDetails: Record<string, unknown> = { stepIndex: i };
        if (isPlainObject(rawStep)) {
          if (typeof rawStep.table === 'string') {
            stepDetails.table = rawStep.table;
          }
          if (typeof rawStep.action === 'string') {
            stepDetails.action = rawStep.action;
          }
        }
        throw mapDatabaseError(err, stepDetails);
      }
    }

    return stepResults;
  });

  for (const plugin of plugins) {
    if (plugin.onAfterWrite) {
      try {
        await plugin.onAfterWrite(committedEvents);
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

  return results;
}

function normalizeBatchOptions(
  pluginsOrOptions?: readonly ServerPlugin[] | BatchWriteOptions,
): { maxOperations: number; plugins: readonly ServerPlugin[] } {
  if (!pluginsOrOptions) {
    return {
      maxOperations: DEFAULT_MAX_BATCH_OPERATIONS,
      plugins: [],
    };
  }

  if (Array.isArray(pluginsOrOptions)) {
    return {
      maxOperations: DEFAULT_MAX_BATCH_OPERATIONS,
      plugins: pluginsOrOptions,
    };
  }

  const opts = pluginsOrOptions as BatchWriteOptions;
  return {
    maxOperations: opts.maxOperations ?? DEFAULT_MAX_BATCH_OPERATIONS,
    plugins: opts.plugins ?? [],
  };
}

function resolveStepOperation(
  step: unknown,
  stepIndex: number,
  priorResults: ReadonlyArray<Record<string, unknown>>,
): WriteOperationInput {
  if (!isPlainObject(step)) {
    throw new AppError('BAD_REQUEST', `Batch step ${stepIndex} must be an object`, {
      stepIndex,
    });
  }

  const { action, table } = step;
  if (typeof table !== 'string' || table.trim().length === 0) {
    throw new AppError(
      'BAD_REQUEST',
      `Batch step ${stepIndex} requires a valid table name`,
      { stepIndex },
    );
  }

  if (action !== 'create' && action !== 'update' && action !== 'delete') {
    throw new AppError(
      'BAD_REQUEST',
      `Invalid batch action "${String(action)}" at step ${stepIndex}`,
      { stepIndex, table },
    );
  }

  const refMeta: StepRefMeta = { stepIndex, table, action };

  if (action === 'create') {
    const rawData = step.data === undefined ? {} : step.data;
    if (
      !isPlainObject(rawData) ||
      Object.prototype.hasOwnProperty.call(rawData, '$ref')
    ) {
      throw new AppError(
        'BAD_REQUEST',
        `Create data at step ${stepIndex} must be a JSON object`,
        refMeta,
      );
    }
    const resolvedData = resolveStepData(rawData, priorResults, refMeta);
    return {
      action: 'create',
      table,
      data: resolvedData,
    };
  }

  const resolvedIdRaw = resolveTopLevelFieldValue(step.id, priorResults, refMeta);
  const resolvedId = coerceResolvedId(resolvedIdRaw, refMeta);

  if (action === 'update') {
    if (
      !isPlainObject(step.data) ||
      Object.prototype.hasOwnProperty.call(step.data, '$ref')
    ) {
      throw new AppError(
        'BAD_REQUEST',
        `Update data at step ${stepIndex} must be a JSON object`,
        refMeta,
      );
    }
    const resolvedData = resolveStepData(step.data, priorResults, refMeta);
    return {
      action: 'update',
      table,
      id: resolvedId,
      data: resolvedData,
    };
  }

  return {
    action: 'delete',
    table,
    id: resolvedId,
  };
}

type StepRefMeta = {
  stepIndex: number;
  table: string;
  action: 'create' | 'update' | 'delete';
};

function resolveStepData(
  rawData: Record<string, unknown>,
  priorResults: ReadonlyArray<Record<string, unknown>>,
  meta: StepRefMeta,
): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawData)) {
    const resolvedValue = resolveTopLevelFieldValue(value, priorResults, meta);
    if (key === '__proto__') {
      Object.defineProperty(resolved, key, {
        value: resolvedValue,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    } else {
      resolved[key] = resolvedValue;
    }
  }
  return resolved;
}

function resolveTopLevelFieldValue(
  value: unknown,
  priorResults: ReadonlyArray<Record<string, unknown>>,
  meta: StepRefMeta,
): unknown {
  if (isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, '$ref')) {
    return evaluateStepReference(value, priorResults, meta);
  }
  return value;
}

function evaluateStepReference(
  refObject: Record<string, unknown>,
  priorResults: ReadonlyArray<Record<string, unknown>>,
  meta: StepRefMeta,
): unknown {
  const rawRef = refObject.$ref;
  if (Object.keys(refObject).length !== 1 || typeof rawRef !== 'string') {
    throw new AppError(
      'BAD_REQUEST',
      `Invalid batch reference "${String(rawRef)}" at step ${meta.stepIndex}`,
      meta,
    );
  }

  const match = STEP_REF_PATTERN.exec(rawRef);
  const targetIndexStr = match?.[1];
  const fieldPath = match?.[2];
  if (!match || targetIndexStr === undefined || fieldPath === undefined) {
    throw new AppError(
      'BAD_REQUEST',
      `Invalid batch reference "${rawRef}" at step ${meta.stepIndex}`,
      meta,
    );
  }

  const targetIndex = Number.parseInt(targetIndexStr, 10);

  if (
    !Number.isInteger(targetIndex) ||
    targetIndex < 0 ||
    targetIndex >= meta.stepIndex
  ) {
    throw new AppError(
      'BAD_REQUEST',
      `Invalid batch reference "${rawRef}" at step ${meta.stepIndex}`,
      meta,
    );
  }

  const segments = fieldPath.split('.');
  if (segments.some((seg) => seg.length === 0 || FORBIDDEN_PATH_SEGMENTS.has(seg))) {
    throw new AppError(
      'BAD_REQUEST',
      `Invalid batch reference "${rawRef}" at step ${meta.stepIndex}`,
      meta,
    );
  }

  let current: unknown = priorResults[targetIndex];
  for (const segment of segments) {
    if (
      current !== null &&
      typeof current === 'object' &&
      Object.prototype.hasOwnProperty.call(current, segment)
    ) {
      current = (current as Record<string, unknown>)[segment];
    } else {
      current = undefined;
      break;
    }
  }

  if (current === undefined) {
    throw new AppError(
      'BAD_REQUEST',
      `Invalid batch reference "${rawRef}" at step ${meta.stepIndex}`,
      meta,
    );
  }

  return current;
}

function coerceResolvedId(value: unknown, meta: StepRefMeta): string {
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  throw new AppError(
    'BAD_REQUEST',
    `Batch "${meta.action}" requires a valid record id at step ${meta.stepIndex}`,
    meta,
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
