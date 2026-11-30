import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';

interface ParsedCommit {
  shortHash: string;
  fullHash: string;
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

function resolveGitHubRepoUrl(repoRoot: string): string | null {
  try {
    const rawRemote = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }).trim();

    const sshMatch = /^git@github\.com:([^/]+\/[^/]+?)(?:\.git)?$/i.exec(rawRemote);
    if (sshMatch?.[1]) {
      return `https://github.com/${sshMatch[1]}`;
    }

    const httpsMatch =
      /^https?:\/\/(?:[^@]+@)?github\.com\/([^/]+\/[^/]+?)(?:\.git)?$/i.exec(rawRemote);
    if (httpsMatch?.[1]) {
      return `https://github.com/${httpsMatch[1]}`;
    }
  } catch {
    return null;
  }
  return null;
}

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
      `--pretty=format:${RECORD_SEP}%h${FIELD_SEP}%H${FIELD_SEP}%ad${FIELD_SEP}%s${FIELD_SEP}%b${FIELD_SEP}`,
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
    const shortHash = (parts[0] ?? '').trim();
    const fullHash = (parts[1] ?? '').trim();
    const authorDate = (parts[2] ?? '').trim();
    const subject = (parts[3] ?? '').trim();
    const rawBody = parts[4] ?? '';
    const rawFiles = parts[5] ?? '';

    if (shortHash === '' || fullHash === '' || authorDate === '' || subject === '') {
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
      shortHash,
      fullHash,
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

function formatCommitPrefix(
  commit: ParsedCommit,
  isHeadCommit: boolean,
  githubRepoUrl: string | null,
): string {
  if (isHeadCommit) {
    return githubRepoUrl ? `[\`latest\`](${githubRepoUrl}/commits/main)` : '`latest`';
  }
  return githubRepoUrl
    ? `[\`${commit.shortHash}\`](${githubRepoUrl}/commit/${commit.fullHash})`
    : `\`${commit.shortHash}\``;
}

function renderChangelogMarkdown(
  commits: readonly ParsedCommit[],
  githubRepoUrl: string | null,
): string {
  const lines: string[] = [
    '<!-- AUTO-GENERATED FROM GIT COMMITS — DO NOT EDIT MANUALLY. -->',
    '<!-- Updated automatically on every `git commit` via `.githooks/post-commit` (or `pnpm changelog:generate`). -->',
    '',
    '# Changelog',
    '',
    'Every commit on `main` is captured here automatically with its commit link — newest first.',
    '',
  ];

  const byDate = new Map<string, Array<{ commit: ParsedCommit; isHead: boolean }>>();
  commits.forEach((commit, index) => {
    let group = byDate.get(commit.authorDate);
    if (!group) {
      group = [];
      byDate.set(commit.authorDate, group);
    }
    group.push({ commit, isHead: index === 0 });
  });

  for (const [date, dayEntries] of byDate.entries()) {
    lines.push(`## ${date}`, '');
    for (const { commit, isHead } of dayEntries) {
      const commitRef = formatCommitPrefix(commit, isHead, githubRepoUrl);
      const areaSuffix =
        commit.areas.length > 0
          ? ` _(${commit.areas.map((a) => `\`${a}\``).join(', ')})_`
          : '';
      lines.push(`- ${commitRef} — ${escapeMarkdownInline(commit.subject)}${areaSuffix}`);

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

  const githubRepoUrl = resolveGitHubRepoUrl(repoRoot);
  const commits = parseGitHistory(repoRoot);
  const rawMarkdown = renderChangelogMarkdown(commits, githubRepoUrl);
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
