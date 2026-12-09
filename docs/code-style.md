# Code style

Preserve the readable layouts already used in nearby code. A formatter's preferred
output is not, by itself, a reason to rewrite a file.

## TypeScript and JSX

- Keep the existing single quotes, semicolons and trailing commas on multiline lists.
- Short unions can stay inline. In a multiline union with three or more variants,
  put each variant on its own line. Two-member nullable object types can keep
  `} | null` together. Multiline enums have one member per line.
- Keep short ternaries inline. Outside JSX expressions and JSX-valued branches, a multiline ternary puts
  its test and both branches on separate lines. Inside JSX, preserve the existing
  parenthesized branches and nested conditional chains.
- In a multiline JSX opening tag, put each attribute on its own line. Short tags
  can stay inline.
- Keep argument separators consistent within a call: either inline or one per
  line. Existing multiline arguments and imports must not be collapsed merely
  because they fit under a print-width limit.
- Use the surrounding indentation. Prefer about 90 columns when practical;
  do not force a layout change only to satisfy a line-length target.

For example, keep an intentionally expanded union and conditional readable:

```ts
type PreviewKind =
  | 'image'
  | 'audio'
  | 'video';

const filter = triggerId
  ? { trigger_id: { _equals: triggerId } }
  : undefined;
```

## Checks and formatting

Run `pnpm format:check` for the explicit layout rules and existing CSS Stylelint
rules. Run `pnpm lint` for the unchanged type-aware and architecture rules, and
`pnpm test:style` for accepted/rejected examples of the layout policy. CI runs all
three. `pnpm format` applies only the ESLint layout fixes; it does not reflow
Markdown, imports or unions, or collapse multiline constructs just to fit a width.
The union/enum rule reports violations for a person to lay out deliberately.

Prettier no longer gates TypeScript, JSX or Markdown; those files are ignored so
editor integrations do not fight this policy. The existing Prettier configuration
remains available for other file types, but CSS is checked by the existing
Stylelint rules, not by a byte-for-byte formatter comparison. This intentionally
stops enforcing Prettier-specific wrapping and CSS whitespace choices.

## Markdown and contribution scope

Keep tables, emphasis and prose wrapping as authored. Layout-only differences
are not Markdown syntax errors. Reference documentation still has the existing
`pnpm docs:check` generated-content check; this is not a general Markdown syntax
validator. Review links and rendered examples when editing documentation.

Change only the lines needed for the contribution. Put intentional style-policy
changes in a separate PR from runtime or security work. Do not run a whole-repo
formatter to fix an unrelated contribution's CI.

The linter checks the explicit mechanical rules above. Preservation of existing
imports, arguments and Markdown, and the scope of a contribution, also require
diff review: a linter cannot infer why an author chose a line break.
