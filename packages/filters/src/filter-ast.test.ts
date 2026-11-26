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
});
