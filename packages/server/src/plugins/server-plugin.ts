import type { Transaction } from 'kysely';
import type { RequestActor } from '../auth/request-actor.js';
import type { DynamicDatabase } from '../db/database-types.js';
import type { SchemaRegistry } from '../schema/schema-types.js';

export interface WriteLifecycleEvent {
  table: string;
  action: 'create' | 'update' | 'delete';
  record: Record<string, unknown>;
  previousRecord?: Record<string, unknown> | null;
  actor: RequestActor;
}

export interface ServerPlugin {
  name: string;
  onServerStart?: () => Promise<void> | void;
  onSchemaRefresh?: (schema: SchemaRegistry) => Promise<void> | void;
  onBeforeCommit?: (
    trx: Transaction<DynamicDatabase>,
    events: WriteLifecycleEvent[],
  ) => Promise<void> | void;
  onAfterWrite?: (events: WriteLifecycleEvent[]) => Promise<void> | void;
  onServerStop?: () => Promise<void> | void;
}
