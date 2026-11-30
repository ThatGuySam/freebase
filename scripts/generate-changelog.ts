import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';

interface ParsedCommit {
  authorDate: string;
  subject: string;
  bodyLines: string[];
  areas: string[];
}

const RECORD_SEP = '\x1e';
const FIELD_SEP = '\x1f';

const TRAILER_PATTERN =
  /^(?:co-authored-by|signed-off-by|reviewed-by|acked-by|tested-by):/i;

const AREA_ORDER = ['server', 'mcp', 'filters', 'testing', 'docs', 'ops'] as const;
type AreaTag = (typeof AREA_ORDER)[number];

function classifyFileArea(filePath: string): AreaTag | null {
  const normalized = filePath.trim().replace(/\\/g, '/');
  if (normalized === '' || normalized === 'docs/CHANGELOG.md') {
    return null;
  }
  if (normalized.startsWith('packages/server/')) {
    return 'server';
  }
  if (normalized.startsWith('packages/mcp/')) {
    return 'mcp';
  }
  if (normalized.startsWith('packages/filters/')) {
    return 'filters';
  }
  if (normalized.startsWith('testing/')) {
    return 'testing';
  }
  if (
    normalized.startsWith('docs/') ||
    normalized === 'README.md' ||
    normalized === 'TODO.md' ||
    normalized === 'LICENSE'
  ) {
    return 'docs';
  }
  return 'ops';
}

function parseGitHistory(repoRoot: string): ParsedCommit[] {
  const rawLog = execFileSync(
    'git',
    [
      'log',
      '--no-merges',
      '--date=short',
      `--pretty=format:${RECORD_SEP}%ad${FIELD_SEP}%s${FIELD_SEP}%b${FIELD_SEP}`,
      '--name-only',
    ],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    },
  );

  const commits: ParsedCommit[] = [];
  const rawRecords = rawLog.split(RECORD_SEP);

  for (const record of rawRecords) {
    const trimmedRecord = record.trim();
    if (trimmedRecord === '') {
      continue;
    }

    const parts = record.split(FIELD_SEP);
    const authorDate = (parts[0] ?? '').trim();
    const subject = (parts[1] ?? '').trim();
    const rawBody = parts[2] ?? '';
    const rawFiles = parts[3] ?? '';

    if (authorDate === '' || subject === '') {
      continue;
    }

    const bodyLines = rawBody
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '' && !TRAILER_PATTERN.test(line));

    const areaSet = new Set<AreaTag>();
    for (const fileLine of rawFiles.split(/\r?\n/)) {
      const area = classifyFileArea(fileLine);
      if (area !== null) {
        areaSet.add(area);
      }
    }

    const areas = AREA_ORDER.filter((area) => areaSet.has(area));

    commits.push({
      authorDate,
      subject,
      bodyLines,
      areas,
    });
  }

  return commits;
}

function escapeMarkdownInline(text: string): string {
  return text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderChangelogMarkdown(commits: readonly ParsedCommit[]): string {
  const lines: string[] = [
    '<!-- AUTO-GENERATED FROM GIT COMMITS — DO NOT EDIT MANUALLY. -->',
    '<!-- Updated automatically on every `git commit` via `.githooks/post-commit` (or `pnpm changelog:generate`). -->',
    '',
    '# Changelog',
    '',
    'Every commit on `main` is captured here automatically from its commit message — newest first.',
    '',
  ];

  const byDate = new Map<string, ParsedCommit[]>();
  for (const commit of commits) {
    let group = byDate.get(commit.authorDate);
    if (!group) {
      group = [];
      byDate.set(commit.authorDate, group);
    }
    group.push(commit);
  }

  for (const [date, dayCommits] of byDate.entries()) {
    lines.push(`## ${date}`, '');
    for (const commit of dayCommits) {
      const areaSuffix =
        commit.areas.length > 0
          ? ` _(${commit.areas.map((a) => `\`${a}\``).join(', ')})_`
          : '';
      lines.push(`- ${escapeMarkdownInline(commit.subject)}${areaSuffix}`);

      for (const bodyLine of commit.bodyLines) {
        const cleaned = bodyLine.replace(/^[-*]\s+/, '');
        lines.push(`  - ${escapeMarkdownInline(cleaned)}`);
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}

async function main(): Promise<void> {
  const isCheckMode = process.argv.includes('--check');
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, '..');
  const changelogPath = path.join(repoRoot, 'docs', 'CHANGELOG.md');

  const commits = parseGitHistory(repoRoot);
  const rawMarkdown = renderChangelogMarkdown(commits);
  const prettierConfig = await prettier.resolveConfig(changelogPath);
  const formatted = await prettier.format(rawMarkdown, {
    ...prettierConfig,
    parser: 'markdown',
  });

  if (isCheckMode) {
    let current = '';
    try {
      current = await readFile(changelogPath, 'utf8');
    } catch {
      current = '';
    }
    if (current !== formatted) {
      process.stderr.write(
        'docs/CHANGELOG.md is out of date with git history. Run "pnpm changelog:generate".\n',
      );
      process.exitCode = 1;
      return;
    }
    process.stdout.write('docs/CHANGELOG.md is up to date.\n');
    return;
  }

  await writeFile(changelogPath, formatted, 'utf8');
  process.stdout.write(`Updated docs/CHANGELOG.md (${commits.length} commits).\n`);
}

await main();
