import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ESLint } from 'eslint';

const options = { overrideConfigFile: 'eslint.style.config.js' };
const lint = new ESLint(options);
const fix = new ESLint({ ...options, fix: true });

const accepted = {
  'expanded union': "type Kind =\n  | 'image'\n  | 'audio'\n  | 'video';\n",
  'compact union': "type Kind = 'image' | 'audio' | 'video';\n",
  'nullable object': 'type Value = {\n  id: string;\n} | null;\n',
  'multiline enum': 'enum Status {\n  Pending,\n  Done,\n}\n',
  'multiline ternary': 'const value = ready\n  ? first\n  : second;\n',
  'compact ternary': 'const value = ready ? first : second;\n',
  'nested JSX branches': 'const view = <main>{one ? (\n  <First />\n) : two ? (\n  <Second />\n) : null}</main>;\n',
  'standalone JSX branches': 'const view = ready ? (\n  <First />\n) : (\n  <Second />\n);\n',
  'multiline attributes': 'const view = <img\n  src={url}\n  alt={name}\n/>;\n',
  'multiline arguments': 'call(\n  first,\n  second,\n);\n',
  'multiline import': "import {\n  first,\n  second,\n} from 'example';\n",
};

for (const [name, code] of Object.entries(accepted)) {
  test(`accepts and preserves ${name}`, async () => {
    const [checked] = await lint.lintText(code, { filePath: 'example.tsx' });
    assert.deepEqual(checked.messages, []);
    const [fixed] = await fix.lintText(code, { filePath: 'example.tsx' });
    assert.equal(fixed.output ?? code, code);
  });
}

const rejected = [
  ["type Kind =\n  | 'image' | 'audio'\n  | 'video';\n", 'layout/one-member-per-line'],
  ['enum Status {\n  Pending, Done,\n}\n', 'layout/one-member-per-line'],
  ['const value = ready ? first\n  : second;\n', 'layout/multiline-ternary'],
  ['const view = <img\n  src={url} alt={name}\n/>;\n', '@stylistic/jsx-max-props-per-line'],
  ['call(\n  first, second,\n  third,\n);\n', '@stylistic/function-call-argument-newline'],
  ['const value = "text";\n', '@stylistic/quotes'],
  ["const value = 'text'\n", '@stylistic/semi'],
  ['const value = [\n  first\n];\n', '@stylistic/comma-dangle'],
];

for (const [code, rule] of rejected) {
  test(`rejects ${rule} violation`, async () => {
    const [checked] = await lint.lintText(code, { filePath: 'example.tsx' });
    assert.ok(checked.messages.some((message) => message.ruleId === rule));
    const [fixed] = await fix.lintText(code, { filePath: 'example.tsx' });
    if (fixed.output) {
      const [again] = await fix.lintText(fixed.output, { filePath: 'example.tsx' });
      assert.equal(again.output ?? fixed.output, fixed.output);
    }
  });
}
