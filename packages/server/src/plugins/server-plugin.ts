import type { RequestActor } from '../auth/request-actor.js';
import type { SchemaRegistry } from '../schema/schema-types.js';

export interface WriteLifecycleEvent {
  table: string;
  action: 'create' | 'update' | 'delete';
  record: Record<string, unknown>;
  actor: RequestActor;
}

export interface ServerPlugin {
  name: string;
  onServerStart?: () => Promise<void> | void;
  onSchemaRefresh?: (schema: SchemaRegistry) => Promise<void> | void;
  onAfterWrite?: (events: WriteLifecycleEvent[]) => Promise<void> | void;
  onServerStop?: () => Promise<void> | void;
}
