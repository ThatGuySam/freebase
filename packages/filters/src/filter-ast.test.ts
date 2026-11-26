import { describe, expect, it } from 'vitest';
import {
  FilterParseError,
  combineFiltersWithAnd,
  parseFilterInput,
  resolveFilterValue,
} from './filter-ast.js';

describe('parseFilterInput', () => {
  it('parses comparisons, logical operators, and nested relation filters', () => {
    const ast = parseFilterInput({
      _and: [
        { status: { _eq: 'published' } },
        { author: { name: { _icontains: 'ada' } } },
        { _or: [{ views: { _gte: 100 } }, { pinned: { _eq: true } }] },
      ],
    });

    expect(ast).toEqual({
      kind: 'logical',
      operator: '_and',
      children: [
        { kind: 'comparison', field: 'status', operator: '_eq', value: 'published' },
        {
          kind: 'relation',
          relation: 'author',
          filter: {
            kind: 'comparison',
            field: 'name',
            operator: '_icontains',
            value: 'ada',
          },
        },
        {
          kind: 'logical',
          operator: '_or',
          children: [
            { kind: 'comparison', field: 'views', operator: '_gte', value: 100 },
            { kind: 'comparison', field: 'pinned', operator: '_eq', value: true },
          ],
        },
      ],
    });
  });

  it('rejects unknown operators and excessive nesting depth', () => {
    expect(() => parseFilterInput({ title: { _bogus: 'x' } })).toThrow(FilterParseError);
    expect(() =>
      parseFilterInput({ a: { b: { c: { name: { _eq: 'x' } } } } }, { maxDepth: 2 }),
    ).toThrow(/maximum depth/);
  });

  it('resolves $CURRENT_USER and $NOW safely as parameter values', () => {
    const now = new Date('2026-11-25T12:00:00.000Z');
    expect(resolveFilterValue('$CURRENT_USER', { currentUserId: 'user-42', now })).toBe(
      'user-42',
    );
    expect(resolveFilterValue('$NOW', { currentUserId: null, now })).toBe(
      '2026-11-25T12:00:00.000Z',
    );
  });

  it('combines multiple filters cleanly', () => {
    const first = parseFilterInput({ published: { _eq: true } });
    const second = parseFilterInput({ owner_id: { _eq: '$CURRENT_USER' } });
    const combined = combineFiltersWithAnd([first, null, second]);
    expect(combined).toEqual({
      kind: 'logical',
      operator: '_and',
      children: [first, second],
    });
  });

  it('caps logical/_not AST depth at 32 to prevent stack-overflow DoS', () => {
    const buildNestedNot = (depth: number): Record<string, unknown> => {
      let current: Record<string, unknown> = { status: { _eq: 'active' } };
      for (let i = 0; i < depth; i += 1) {
        current = { _not: current };
      }
      return current;
    };

    expect(parseFilterInput(buildNestedNot(32))).not.toBeNull();
    expect(() => parseFilterInput(buildNestedNot(33))).toThrow(
      'Filter expression exceeds maximum logical depth of 32',
    );

    const buildNestedAnd = (depth: number): Record<string, unknown> => {
      let current: Record<string, unknown> = { status: { _eq: 'active' } };
      for (let i = 0; i < depth; i += 1) {
        current = { _and: [current] };
      }
      return current;
    };

    expect(() => parseFilterInput(buildNestedAnd(33))).toThrow(
      'Filter expression exceeds maximum logical depth of 32',
    );
  });

  it('caps _in and _nin operand arrays at 5000 items', () => {
    const allowedList = Array.from({ length: 5000 }, (_, i) => i);
    expect(parseFilterInput({ id: { _in: allowedList } })).not.toBeNull();

    const oversizedList = Array.from({ length: 5001 }, (_, i) => i);
    expect(() => parseFilterInput({ id: { _in: oversizedList } })).toThrow(
      '_in/_nin array exceeds maximum length of 5000',
    );
    expect(() => parseFilterInput({ id: { _nin: oversizedList } })).toThrow(
      '_in/_nin array exceeds maximum length of 5000',
    );
  });
});
