import stylistic from '@stylistic/eslint-plugin';
import tseslint from 'typescript-eslint';
import layout from './tooling/eslint-layout.js';

export default [
  { linterOptions: { reportUnusedDisableDirectives: false } },
  { ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**', 'packages/admin-ui/vendor/**'] },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { '@stylistic': stylistic, '@typescript-eslint': tseslint.plugin, layout },
    rules: {
      'layout/one-member-per-line': 'error',
      '@stylistic/quotes': ['error', 'single', { avoidEscape: true, allowTemplateLiterals: 'always' }],
      '@stylistic/semi': ['error', 'always'],
      '@stylistic/comma-dangle': ['error', 'always-multiline'],
      'layout/multiline-ternary': ['error', 'always-multiline', { ignoreJSX: true }],
      '@stylistic/jsx-max-props-per-line': ['error', { maximum: 1, when: 'multiline' }],
      '@stylistic/function-call-argument-newline': ['error', 'consistent'],
    },
  },
];
