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
        { status: { _equals: 'published' } },
        { author: { name: { _contains_insensitive: 'ada' } } },
        {
          _or: [
            { views: { _greater_than_or_equals: 100 } },
            { pinned: { _equals: true } },
          ],
        },
      ],
    });

    expect(ast).toEqual({
      kind: 'logical',
      operator: '_and',
      children: [
        {
          kind: 'comparison',
          field: 'status',
          operator: '_equals',
          value: 'published',
        },
        {
          kind: 'relation',
          relation: 'author',
          filter: {
            kind: 'comparison',
            field: 'name',
            operator: '_contains_insensitive',
            value: 'ada',
          },
        },
        {
          kind: 'logical',
          operator: '_or',
          children: [
            {
              kind: 'comparison',
              field: 'views',
              operator: '_greater_than_or_equals',
              value: 100,
            },
            { kind: 'comparison', field: 'pinned', operator: '_equals', value: true },
          ],
        },
      ],
    });
  });

  it('rejects unknown operators, old abbreviated operators, and excessive nesting depth', () => {
    expect(() => parseFilterInput({ title: { _bogus: 'x' } })).toThrow(FilterParseError);
    for (const legacyOp of [
      '_eq',
      '_neq',
      '_lt',
      '_lte',
      '_gt',
      '_gte',
      '_nin',
      '_null',
      '_nnull',
      '_ncontains',
      '_icontains',
    ]) {
      expect(() => parseFilterInput({ title: { [legacyOp]: 'x' } })).toThrow(
        FilterParseError,
      );
    }
    expect(() =>
      parseFilterInput({ a: { b: { c: { name: { _equals: 'x' } } } } }, { maxDepth: 2 }),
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
    const first = parseFilterInput({ published: { _equals: true } });
    const second = parseFilterInput({ owner_id: { _equals: '$CURRENT_USER' } });
    const combined = combineFiltersWithAnd([first, null, second]);
    expect(combined).toEqual({
      kind: 'logical',
      operator: '_and',
      children: [first, second],
    });
  });

  it('caps logical/_not AST depth at 32 to prevent stack-overflow DoS', () => {
    const buildNestedNot = (depth: number): Record<string, unknown> => {
      let current: Record<string, unknown> = { status: { _equals: 'active' } };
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
      let current: Record<string, unknown> = { status: { _equals: 'active' } };
      for (let i = 0; i < depth; i += 1) {
        current = { _and: [current] };
      }
      return current;
    };

    expect(() => parseFilterInput(buildNestedAnd(33))).toThrow(
      'Filter expression exceeds maximum logical depth of 32',
    );
  });

  it('caps _in and _not_in operand arrays at 5000 items', () => {
    const allowedList = Array.from({ length: 5000 }, (_, i) => i);
    expect(parseFilterInput({ id: { _in: allowedList } })).not.toBeNull();

    const oversizedList = Array.from({ length: 5001 }, (_, i) => i);
    expect(() => parseFilterInput({ id: { _in: oversizedList } })).toThrow(
      '_in/_not_in array exceeds maximum length of 5000',
    );
    expect(() => parseFilterInput({ id: { _not_in: oversizedList } })).toThrow(
      '_in/_not_in array exceeds maximum length of 5000',
    );
  });
});
