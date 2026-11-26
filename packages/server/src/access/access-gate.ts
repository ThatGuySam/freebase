import {
  combineFiltersWithOr,
  parseFilterInput,
  type FilterNode,
} from '@baas/filters';
import type { RequestActor } from '../auth/request-actor.js';

export const INTERNAL_SYSTEM_TABLES = new Set([
  'system_sessions',
  'system_jobs',
  'system_password_resets',
]);

export function createAccessGate(options: AccessGateOptions): AccessGate {
  return {
    async authorizeTableAction(
      actor: RequestActor,
      tableName: string,
      action: TableAction,
    ): Promise<AccessDecision> {
      if (INTERNAL_SYSTEM_TABLES.has(tableName)) {
        return DENY_DECISION;
      }

      if (actor.isAdmin) {
        return ALLOW_ALL_DECISION;
      }

      if (options.policyProvider) {
        const rules = await options.policyProvider.getRulesForActor(
          actor,
          tableName,
          action,
        );
        return mergePolicyRules(rules);
      }

      if (options.bootstrapOpenAccess) {
        return ALLOW_ALL_DECISION;
      }

      return DENY_DECISION;
    },

    async authorizeSystemAction(
      actor: RequestActor,
      action: SystemAction,
    ): Promise<boolean> {
      if (action === 'health') {
        return true;
      }

      if (actor.isAdmin) {
        return true;
      }

      if (options.policyProvider) {
        if (options.policyProvider.canPerformSystemAction) {
          return options.policyProvider.canPerformSystemAction(actor, action);
        }
        return action === 'openapi';
      }

      return options.bootstrapOpenAccess;
    },
  };
}

export function mergePolicyRules(rules: PolicyRule[]): AccessDecision {
  if (rules.length === 0) {
    return DENY_DECISION;
  }

  let allowAllFields = false;
  const fieldSet = new Set<string>();

  let hasUnrestrictedRowRule = false;
  const rowFilters: FilterNode[] = [];

  let hasUnrestrictedCheckRule = false;
  const checkFilters: FilterNode[] = [];

  for (const rule of rules) {
    if (rule.fields === '*' || rule.fields.includes('*')) {
      allowAllFields = true;
    } else {
      for (const field of rule.fields) {
        fieldSet.add(field);
      }
    }

    if (!rule.rowFilter) {
      hasUnrestrictedRowRule = true;
    } else {
      const parsed = isFilterNode(rule.rowFilter)
        ? rule.rowFilter
        : parseFilterInput(rule.rowFilter);
      if (!parsed) {
        hasUnrestrictedRowRule = true;
      } else {
        rowFilters.push(parsed);
      }
    }

    if (!rule.checkFilter) {
      hasUnrestrictedCheckRule = true;
    } else {
      const parsed = isFilterNode(rule.checkFilter)
        ? rule.checkFilter
        : parseFilterInput(rule.checkFilter);
      if (!parsed) {
        hasUnrestrictedCheckRule = true;
      } else {
        checkFilters.push(parsed);
      }
    }
  }

  return {
    allowed: true,
    allowedFields: allowAllFields ? '*' : fieldSet,
    rowFilter: hasUnrestrictedRowRule ? null : combineFiltersWithOr(rowFilters),
    checkFilter: hasUnrestrictedCheckRule
      ? null
      : combineFiltersWithOr(checkFilters),
  };
}

function isFilterNode(value: unknown): value is FilterNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    typeof (value as { kind?: unknown }).kind === 'string'
  );
}

const DENY_DECISION: AccessDecision = {
  allowed: false,
  allowedFields: new Set(),
  rowFilter: null,
  checkFilter: null,
};

const ALLOW_ALL_DECISION: AccessDecision = {
  allowed: true,
  allowedFields: '*',
  rowFilter: null,
  checkFilter: null,
};

export type TableAction = 'read' | 'create' | 'update' | 'delete';
export type SystemAction = 'health' | 'openapi' | 'schema:refresh' | 'batch';

export interface PolicyRule {
  table: string;
  action: TableAction;
  fields: '*' | string[];
  rowFilter?: FilterNode | Record<string, unknown> | null;
  checkFilter?: FilterNode | Record<string, unknown> | null;
}

export interface PolicyProvider {
  getRulesForActor(
    actor: RequestActor,
    table: string,
    action: TableAction,
  ): Promise<PolicyRule[]> | PolicyRule[];
  canPerformSystemAction?(
    actor: RequestActor,
    action: SystemAction,
  ): Promise<boolean> | boolean;
}

export interface AccessGateOptions {
  bootstrapOpenAccess: boolean;
  policyProvider?: PolicyProvider;
}

export interface AccessDecision {
  allowed: boolean;
  allowedFields: ReadonlySet<string> | '*';
  rowFilter: FilterNode | null;
  checkFilter: FilterNode | null;
}

export interface AccessGate {
  authorizeTableAction(
    actor: RequestActor,
    tableName: string,
    action: TableAction,
  ): Promise<AccessDecision>;
  authorizeSystemAction(
    actor: RequestActor,
    action: SystemAction,
  ): Promise<boolean>;
}
