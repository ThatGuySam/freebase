import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import layout from './multiline-layout.js';

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

tester.run('multiline-items', layout, {
  valid: [
    'type Kind =\n  "audio" | "video" | "image";',
    'type Kind =\n  | "audio"\n  | "video"\n  | "image";',
    'enum Kind {\n Audio,\n Video,\n}',
    'const value = ok ? a : b;',
    'call(\n ok ? a : b,\n c,\n);',
    'const value = ok\n  ? a\n  : b;',
    'const f = (a, b) => call(a, b);',
    'call(a, {\n key: value,\n});',
    'import {\n a,\n b,\n} from "lib";',
    '<img src={src} alt={alt} />;',
    '<img\n src={src}\n alt={alt}\n />;',
  ],
  invalid: [
    ['type Kind =\n | "audio" | "video"\n | "image";', 'union member'],
    ['type Kind =\n | "audio" | "video";', 'union member'],
    ['enum Kind {\n Audio, Video,\n}', 'enum member'],
    ['const value = ok\n ? a : b;', 'ternary branch'],
    ['function f(\n a, b\n) {}', 'parameter'],
    ['call(a, b,\n c);', 'argument'],
    ['import {\n a, b\n} from "lib";', 'named import'],
    ['<img\n src={src} alt={alt}\n />;', 'attribute'],
  ].map(([code, item]) => ({
    code,
    errors: [{ messageId: 'separate', data: { item } }],
  })),
});
