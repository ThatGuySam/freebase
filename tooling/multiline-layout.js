export default {
  meta: {
    type: 'layout',
    schema: [],
    messages: { separate: 'Put each {{item}} on its own line in this multiline list.' },
  },
  create(context) {
    function check(items, item, expanded = false) {
      if (items.length < 2) return;
      const shared = items.slice(1).filter((next, i) => {
        return next.loc.start.line === items[i].loc.end.line;
      });
      if (!expanded && shared.length === items.length - 1) return;
      for (const node of shared) {
        context.report({ node, messageId: 'separate', data: { item } });
      }
    }

    function delimited(items, item) {
      if (items.length < 2) return;
      const opening = context.sourceCode.getTokenBefore(items[0]);
      check(items, item, opening.loc.end.line < items[0].loc.start.line);
    }

    function parameters(node) {
      delimited(node.params, 'parameter');
    }

    return {
      FunctionDeclaration: parameters,
      FunctionExpression: parameters,
      ArrowFunctionExpression: parameters,
      CallExpression(node) {
        delimited(node.arguments, 'argument');
      },
      ImportDeclaration(node) {
        delimited(
          node.specifiers.filter((s) => s.type === 'ImportSpecifier'),
          'named import',
        );
      },
      JSXOpeningElement(node) {
        check(
          node.attributes,
          'attribute',
          node.name.loc.end.line < node.attributes[0]?.loc.start.line,
        );
      },
      TSEnumBody(node) {
        check(node.members, 'enum member', node.loc.start.line !== node.loc.end.line);
      },
      TSUnionType(node) {
        check(
          node.types,
          'union member',
          context.sourceCode.getFirstToken(node).value === '|' &&
            node.loc.start.line !== context.sourceCode.getTokenBefore(node)?.loc.end.line,
        );
      },
      ConditionalExpression(node) {
        if (
          node.consequent.type.startsWith('JSX') ||
          node.alternate.type.startsWith('JSX')
        )
          return;
        check([node.test, node.consequent, node.alternate], 'ternary branch');
      },
    };
  },
};
