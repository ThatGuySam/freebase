<!-- AUTO-GENERATED FROM GIT COMMITS — DO NOT EDIT MANUALLY. -->
<!-- Updated automatically on every `git commit` via `.githooks/post-commit` (or `pnpm changelog:generate`). -->

# Changelog

Every commit on `main` is captured here automatically with its commit link — newest first.

## 2026-11-30

- [`latest`](https://github.com/freetalk-fun/BaaS/commits/main) — Include clickable commit hashes in generated docs/CHANGELOG.md _(`ops`)_
- [`27a0737`](https://github.com/freetalk-fun/BaaS/commit/27a0737604d095099da2473c6ab5edd91ac0879b) — Auto-generate docs/CHANGELOG.md on every git commit _(`docs`, `ops`)_
- [`b95971a`](https://github.com/freetalk-fun/BaaS/commit/b95971a8cf30536de8d0b350357c14bfa362eff8) — Harden MCP/file CORS headers, open-access system_ guards, and baas-mcp binary permissions _(`server`, `mcp`, `docs`, `ops`)_
- [`ba23436`](https://github.com/freetalk-fun/BaaS/commit/ba23436a3a6f13b9a4ebf93c9975e6d5ccc3ed97) — Add revocable API tokens and policy-scoped MCP server (HTTP and stdio) _(`server`, `mcp`, `docs`, `ops`)_
- [`e7634b8`](https://github.com/freetalk-fun/BaaS/commit/e7634b8fc59a9e31a87a46eb0522abd1d7a56cab) — Add production file storage notes to deploying guide and polish README _(`docs`)_
- [`4e789f8`](https://github.com/freetalk-fun/BaaS/commit/4e789f8a99c3898c51dd9040bfad6f1c81403828) — Add token reload bar to /system/docs, slim Docker image by 190MB, and polish guards _(`server`, `docs`, `ops`)_
- [`6c00ae9`](https://github.com/freetalk-fun/BaaS/commit/6c00ae94cfdb4f079ef532995eca29123ea523c4) — Add local and S3 file storage governed by system_files policies _(`server`, `docs`, `ops`)_
- [`746083e`](https://github.com/freetalk-fun/BaaS/commit/746083e57d12442f8fb586988994e8ab8da6fe8f) — Replace docs/specs with 8-file docs, auto-generated reference, and live Scalar UI _(`server`, `docs`, `ops`)_

## 2026-11-29

- [`a7c1192`](https://github.com/freetalk-fun/BaaS/commit/a7c1192049b49c565641c9ee346edcc99ad142b4) — Add many-to-any relations and all-or-nothing nested writes _(`server`, `filters`, `docs`, `ops`)_
- [`55c6c3c`](https://github.com/freetalk-fun/BaaS/commit/55c6c3cbe14d700cb748c702d5f11183314d7996) — Drop duplicate boolean flags from schema column responses _(`server`)_

## 2026-11-26

- [`91489e2`](https://github.com/freetalk-fun/BaaS/commit/91489e2a1c11be51a4d2cba965cb1138d1e1e4bd) — Resolve workspace source types in CI before build _(`docs`, `ops`)_
- [`2015206`](https://github.com/freetalk-fun/BaaS/commit/20152061ddea67cc83d6ab0c7bde668d249cfd37) — Harden schema changes across concurrent edits, defaults, and policies _(`server`, `docs`, `ops`)_
- [`d4e5fe4`](https://github.com/freetalk-fun/BaaS/commit/d4e5fe49b69cf847c02342ba2ba32bfa4d3cecc3) — Add admin HTTP endpoints to inspect and manage tables, fields, and relationships _(`server`, `docs`)_
- [`db51a7d`](https://github.com/freetalk-fun/BaaS/commit/db51a7d595eb9bc8dd7aab9261b1b18fbb413cc0) — Move Postgres test helper out of packages into testing/postgres _(`testing`, `docs`, `ops`)_
- [`ea8b6f8`](https://github.com/freetalk-fun/BaaS/commit/ea8b6f893e6a10acbc0e768c709d956cf4ef1d6f) — Show only real folders in README repo layout _(`docs`)_
- [`818a34b`](https://github.com/freetalk-fun/BaaS/commit/818a34b5551b9c470188b08fe706845a1f9d75db) — Remove inline syntax clutter from README and docs _(`docs`, `ops`)_
- [`f5726ab`](https://github.com/freetalk-fun/BaaS/commit/f5726ab7ab6701b5578261c8cbc261735c2421f2) — Switch multi-word filter operators to camelCase _(`server`, `filters`, `docs`)_
- [`5ff2b6d`](https://github.com/freetalk-fun/BaaS/commit/5ff2b6d0ed40770345fd40277a998f92b438645d) — Scope OpenAPI per caller, hash user passwords on server, and add filter deletes _(`server`, `docs`)_
- [`62cb4c7`](https://github.com/freetalk-fun/BaaS/commit/62cb4c70dcb1e45ae6840e2de3525baa52aafddd) — Close multi-policy leaks, block wildcard system access, and harden production checks _(`server`, `filters`, `docs`, `ops`)_
- [`7901b6c`](https://github.com/freetalk-fun/BaaS/commit/7901b6c7f719a84491c273d55579604bd2e429b2) — Drop framework labels in README and docs for a casual tone _(`docs`)_
- [`7dafc9d`](https://github.com/freetalk-fun/BaaS/commit/7dafc9d90cbb37618f287675dd11052340960670) — Rewrite README and docs in plain whiteboard English _(`docs`, `ops`)_
- [`6589081`](https://github.com/freetalk-fun/BaaS/commit/6589081c555dd5066db57f6b2d37e4fcfc852c59) — Use full words for all filter operators _(`server`, `filters`, `docs`, `ops`)_
- [`daed892`](https://github.com/freetalk-fun/BaaS/commit/daed89251a366feb6f5d414051c6333c2c1614f5) — Harden request logger safety, guard test container teardown, and slim Docker package files _(`server`, `filters`, `ops`)_
- [`b93c5e8`](https://github.com/freetalk-fun/BaaS/commit/b93c5e857eab27d5ed512af2aee42a84ebb5ddec) — Add README, remove separate repo-layout spec, and sync docs, specs, and CI _(`docs`, `ops`)_
- [`5bf3a86`](https://github.com/freetalk-fun/BaaS/commit/5bf3a8652f628a34584c57fe6e5c3df5ddc8ad24) — Add strict response types and remove all non-null assertions across unit and integration tests _(`server`, `ops`)_
- [`67530b9`](https://github.com/freetalk-fun/BaaS/commit/67530b92e08751e24f7b9e6a5a857738a100f079) — Remove all unsafe any values, non-null assertions, and lint suppressions in server and filter code _(`server`, `filters`)_
- [`c79d377`](https://github.com/freetalk-fun/BaaS/commit/c79d3776dd5eea812322ef8cd9afc2eab9310ba8) — Turn on strict type-checked ESLint and full TypeScript compiler checks across source and test files _(`ops`)_
- [`0b69fbb`](https://github.com/freetalk-fun/BaaS/commit/0b69fbb57059c8c8c1eefbbc12672e26d829e659) — Harden database pool timeouts, production secret checks, automatic .env loading, and add 11 security tests _(`server`)_
- [`e14dd9d`](https://github.com/freetalk-fun/BaaS/commit/e14dd9dabb64542f62c3869c59f07750f801c721) — Enforce rule-scoped write permissions, strict 404 concealment, and safe SQL identifiers _(`server`)_
- [`3ef88da`](https://github.com/freetalk-fun/BaaS/commit/3ef88da6e42993b10732edf3cead80560d3e9746) — Harden query engine, filters, and cursors against pool deadlocks, secret leaks, and anonymous filter bugs _(`server`, `filters`)_
- [`039f086`](https://github.com/freetalk-fun/BaaS/commit/039f0867798b0ddf7b125068e276f501635150ab) — Mark all V1 sections complete, move finished items to TODO-DONE, and update changelog _(`docs`)_
- [`722f914`](https://github.com/freetalk-fun/BaaS/commit/722f9145fc6ed55d329308034b52d5474fcd5a10) — Format codebase with Prettier and add write-only policy regression test _(`server`, `filters`, `docs`, `ops`)_
- [`b12b3dc`](https://github.com/freetalk-fun/BaaS/commit/b12b3dc664233250d68b0013b1e954981bb70efa) — Add end-to-end real Postgres integration tests for REST CRUD, querying, cursors, batches, policies, and login _(`server`)_
- [`bd1d5b7`](https://github.com/freetalk-fun/BaaS/commit/bd1d5b710f1871e14628ac52f3e1f2ec68b86bda) — Fix write-only field filtering, non-negative env parsing, OpenAPI auth fields, and pnpm Docker deploy _(`server`, `ops`)_
- [`c3ea44e`](https://github.com/freetalk-fun/BaaS/commit/c3ea44e859bffcbcc0e7158223cf194affa1e3b5) — Wire the Express server, dynamic table routes, system endpoints, and graceful CLI startup _(`server`, `ops`)_
- [`4bd535e`](https://github.com/freetalk-fun/BaaS/commit/4bd535e9cfb0f37eefc17a9c6fb5cf63f0ef43cc) — Add users, roles, policies, JWT login, sessions, password reset, email mailer, and Dockerfile _(`server`, `ops`)_
- [`541328d`](https://github.com/freetalk-fun/BaaS/commit/541328d260a52beaa0de09079f1ca0ed1228e3e7) — Add transactional write engine, all-or-nothing batch runner, and live OpenAPI generator _(`server`)_
- [`fe252a0`](https://github.com/freetalk-fun/BaaS/commit/fe252a0509552f146dd73709882710c4fe7aa355) — Add dynamic SQL query engine with filters, single-query relations, signed cursors, and aggregates _(`server`)_
- [`b706885`](https://github.com/freetalk-fun/BaaS/commit/b7068855dd33112519f14c1151b1c3c6a34a427f) — Add Postgres connection pool with timeouts and live schema introspection _(`server`)_

## 2026-11-25

- [`b7e5687`](https://github.com/freetalk-fun/BaaS/commit/b7e56873a8cdeecdf74d4f9b9460bffc827e5398) — Rewrite TODO.md with clear goals, plain-English tasks, and Definition of Done per section _(`server`, `docs`, `ops`)_
- [`52991fd`](https://github.com/freetalk-fun/BaaS/commit/52991fd156e576e1b790f480004d6a2ada6b0657) — Finish Project setup, add Foundation pipeline and shared contracts, and check off Project in TODO _(`server`, `docs`, `ops`)_
- [`1b14e3b`](https://github.com/freetalk-fun/BaaS/commit/1b14e3bf061fcbe5bf48fc8f1976825819d95aff) — Add the real Postgres integration test harness and local dev database container _(`ops`)_
- [`c834d14`](https://github.com/freetalk-fun/BaaS/commit/c834d14304481d9990825492be1a5de07a60e342) — Set up the pnpm monorepo, strict TypeScript, CI workflow, and shared filter parser _(`server`, `filters`, `ops`)_
- [`f816044`](https://github.com/freetalk-fun/BaaS/commit/f81604497e0fd572624f1602a79e03616508c951) — Add Apache 2.0 license and write the design, repo layout, and REST API specs _(`docs`)_
- [`1c458a7`](https://github.com/freetalk-fun/BaaS/commit/1c458a7573952488d2b493784d86156c7b919c98) — Start the repo with the initial TODO list and project rules _(`docs`, `ops`)_
