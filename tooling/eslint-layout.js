import stylistic from '@stylistic/eslint-plugin';

export const oneMemberPerLine = {
  meta: {
    type: 'layout',
    schema: [],
    messages: { separate: 'Put each member of a multiline union or enum on its own line.' },
  },
  create(context) {
    function check(node, members) {
      if (node.loc.start.line === node.loc.end.line) return;
      for (let index = 1; index < members.length; index++) {
        if (members[index].loc.start.line <= members[index - 1].loc.end.line) {
          context.report({ node: members[index], messageId: 'separate' });
        }
      }
    }
    return {
      TSUnionType(node) {
        if (node.types.length > 2) check(node, node.types);
      },
      TSEnumBody(node) { check(node, node.members); },
    };
  },
};

const multilineTernary = {
  ...stylistic.rules['multiline-ternary'],
  create(context) {
    const listener = stylistic.rules['multiline-ternary'].create(context);
    return {
      ConditionalExpression(node) {
        // Keep the existing parenthesized JSX branch layout, including nested chains.
        for (let parent = node.parent; parent; parent = parent.parent) {
          if (parent.type === 'JSXExpressionContainer') return;
        }
        if (node.consequent.type.startsWith('JSX') || node.alternate.type.startsWith('JSX')) return;
        listener.ConditionalExpression(node);
      },
    };
  },
};

export default {
  rules: {
    'one-member-per-line': oneMemberPerLine,
    'multiline-ternary': multilineTernary,
  },
};
