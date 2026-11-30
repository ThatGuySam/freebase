<!-- AUTO-GENERATED FROM GIT COMMITS — DO NOT EDIT MANUALLY. -->
<!-- Updated automatically on every `git commit` via `.githooks/post-commit` (or `pnpm changelog:generate`). -->

# Changelog

Every commit on `main` is captured here automatically from its commit message — newest first.

## 2026-11-30

- Auto-generate docs/CHANGELOG.md on every git commit _(`docs`, `ops`)_
- Harden MCP/file CORS headers, open-access system_ guards, and baas-mcp binary permissions _(`server`, `mcp`, `docs`, `ops`)_
- Add revocable API tokens and policy-scoped MCP server (HTTP and stdio) _(`server`, `mcp`, `docs`, `ops`)_
- Add production file storage notes to deploying guide and polish README _(`docs`)_
- Add token reload bar to /system/docs, slim Docker image by 190MB, and polish guards _(`server`, `docs`, `ops`)_
- Add local and S3 file storage governed by system_files policies _(`server`, `docs`, `ops`)_
- Replace docs/specs with 8-file docs, auto-generated reference, and live Scalar UI _(`server`, `docs`, `ops`)_

## 2026-11-29

- Add many-to-any relations and all-or-nothing nested writes _(`server`, `filters`, `docs`, `ops`)_
- Drop duplicate boolean flags from schema column responses _(`server`)_

## 2026-11-26

- Resolve workspace source types in CI before build _(`docs`, `ops`)_
- Harden schema changes across concurrent edits, defaults, and policies _(`server`, `docs`, `ops`)_
- Add admin HTTP endpoints to inspect and manage tables, fields, and relationships _(`server`, `docs`)_
- Move Postgres test helper out of packages into testing/postgres _(`testing`, `docs`, `ops`)_
- Show only real folders in README repo layout _(`docs`)_
- Remove inline syntax clutter from README and docs _(`docs`, `ops`)_
- Switch multi-word filter operators to camelCase _(`server`, `filters`, `docs`)_
- Scope OpenAPI per caller, hash user passwords on server, and add filter deletes _(`server`, `docs`)_
- Close multi-policy leaks, block wildcard system access, and harden production checks _(`server`, `filters`, `docs`, `ops`)_
- Drop framework labels in README and docs for a casual tone _(`docs`)_
- Rewrite README and docs in plain whiteboard English _(`docs`, `ops`)_
- Use full words for all filter operators _(`server`, `filters`, `docs`, `ops`)_
- Harden request logger safety, guard test container teardown, and slim Docker package files _(`server`, `filters`, `ops`)_
- Add README, remove separate repo-layout spec, and sync docs, specs, and CI _(`docs`, `ops`)_
- Add strict response types and remove all non-null assertions across unit and integration tests _(`server`, `ops`)_
- Remove all unsafe any values, non-null assertions, and lint suppressions in server and filter code _(`server`, `filters`)_
- Turn on strict type-checked ESLint and full TypeScript compiler checks across source and test files _(`ops`)_
- Harden database pool timeouts, production secret checks, automatic .env loading, and add 11 security tests _(`server`)_
- Enforce rule-scoped write permissions, strict 404 concealment, and safe SQL identifiers _(`server`)_
- Harden query engine, filters, and cursors against pool deadlocks, secret leaks, and anonymous filter bugs _(`server`, `filters`)_
- Mark all V1 sections complete, move finished items to TODO-DONE, and update changelog _(`docs`)_
- Format codebase with Prettier and add write-only policy regression test _(`server`, `filters`, `docs`, `ops`)_
- Add end-to-end real Postgres integration tests for REST CRUD, querying, cursors, batches, policies, and login _(`server`)_
- Fix write-only field filtering, non-negative env parsing, OpenAPI auth fields, and pnpm Docker deploy _(`server`, `ops`)_
- Wire the Express server, dynamic table routes, system endpoints, and graceful CLI startup _(`server`, `ops`)_
- Add users, roles, policies, JWT login, sessions, password reset, email mailer, and Dockerfile _(`server`, `ops`)_
- Add transactional write engine, all-or-nothing batch runner, and live OpenAPI generator _(`server`)_
- Add dynamic SQL query engine with filters, single-query relations, signed cursors, and aggregates _(`server`)_
- Add Postgres connection pool with timeouts and live schema introspection _(`server`)_

## 2026-11-25

- Rewrite TODO.md with clear goals, plain-English tasks, and Definition of Done per section _(`server`, `docs`, `ops`)_
- Finish Project setup, add Foundation pipeline and shared contracts, and check off Project in TODO _(`server`, `docs`, `ops`)_
- Add the real Postgres integration test harness and local dev database container _(`ops`)_
- Set up the pnpm monorepo, strict TypeScript, CI workflow, and shared filter parser _(`server`, `filters`, `ops`)_
- Add Apache 2.0 license and write the design, repo layout, and REST API specs _(`docs`)_
- Start the repo with the initial TODO list and project rules _(`docs`, `ops`)_
