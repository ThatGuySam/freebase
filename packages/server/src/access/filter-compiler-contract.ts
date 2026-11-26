import type { FilterNode } from '@baas/filters';
import type { Expression, SqlBool } from 'kysely';
import type { AccessGate } from './access-gate.js';
import type { RequestActor } from '../auth/request-actor.js';
import type { SchemaRegistry, TableSchema } from '../schema/schema-types.js';

export interface CompileFilterContext {
  schemaRegistry: SchemaRegistry;
  accessGate: AccessGate;
  actor: RequestActor;
  alias: string;
  depth?: number;
  maxDepth?: number;
}

export type FilterSqlCompiler = (
  filter: FilterNode,
  table: TableSchema,
  context: CompileFilterContext,
) => Promise<Expression<SqlBool>>;
