# Completed TODOs

> Finished milestones moved from [`TODO.md`](../TODO.md). Architecture & roadmap: [`specs/design-decisions.md`](specs/design-decisions.md)

### Project Setup & Architecture Specs (Completed 2026-11-25)

> goal: Set up license, architecture rules, monorepo build, code checks, and real-Postgres test runner.

- [x] Pick working name (`Backend-in-a-Box` / `@baas/*`) and add Apache-2.0 `LICENSE`
- [x] Capture core design decisions in `docs/specs/design-decisions.md` and defer magic links to Future Milestones
- [x] Write `README.md` plus API and access specs under `docs/specs/`
- [x] Set up `pnpm` workspace, TypeScript build, linter, formatter, and real-Postgres test runner
      Definition of Done: Repo builds cleanly, passes lint, and runs integration tests against real Postgres.

### Server Foundation (Completed 2026-11-26)

> goal: Run every request through one safe front door — logged, signed-in, access-checked, and returning clean errors.

- [x] Write request path & error spec (`docs/specs/rest-api-and-foundation.md`)
- [x] Build request pipeline: HTTP → sign-in check → access check → query/write → Postgres
- [x] Add post-write hooks so realtime, workflows, and file storage can plug in later
- [x] Log method, route, status, duration, and user ID on every request (never secrets)
- [x] Add `GET /system/health` checking live Postgres connectivity
- [x] Return one consistent JSON error format (`409` duplicate, `422` invalid data, `504` timeout)
- [x] Run CI integration tests against Postgres 14 and latest (`.github/workflows/ci.yml`)
      Definition of Done: Every route clears the access check, `/system/health` pings Postgres, errors and logs stay clean, and CI tests pass on real Postgres.

### Database Connection & Schema Discovery (Completed 2026-11-26)

> goal: Point at any Postgres 14+ database and learn its tables, views, keys, and links automatically.

- [x] Write database & schema discovery spec (`docs/specs/rest-api-and-foundation.md`)
- [x] Connect with configurable pool size, SSL + custom CA cert, startup retries, and clean shutdown
- [x] Enforce per-request query timeouts safely with connection poolers
- [x] Block user routes from touching `system_` tables and check create rights when setting up `system_` tables
- [x] Discover tables (read/write), views (read-only), keys, and column types (64-bit IDs as strings, dates as UTC ISO strings)
- [x] Warn on startup when a foreign key column has no index
- [x] Add `POST /system/schema/refresh` to pick up live database changes without restarting
      Definition of Done: Pointing at an existing Postgres discovers schema and missing-index warnings automatically, and `/system/schema/refresh` reloads changes live.

### Instant REST API — CRUD (Completed 2026-11-26)

> goal: Give every table working list, read, create, update, and delete HTTP routes right away.

- [x] Write CRUD & write rules spec (`docs/specs/rest-api-and-foundation.md`)
- [x] Route user tables at root (`/posts`) and exposed `system_` tables under `/system` (`/system/users`), hiding internal tables
- [x] Build parameterized SQL on the fly for list, read, create, update, and delete
- [x] Reject unknown columns, keep views read-only, and return the saved row on writes
- [x] Run single writes and batch writes through one shared write path
- [x] Return large 64-bit IDs as strings, dates as UTC ISO strings, and cap default list size at `100`
      Definition of Done: Every exposed table supports full CRUD over HTTP, protects views, preserves large IDs in JS clients, and passes concurrent write tests.

### Instant REST API — Filtering, Linked Data & Paging (Completed 2026-11-26)

> goal: Filter, sort, pull related records in one query, page deep tables fast, and compute summaries.

- [x] Write filtering, relation, and paging spec (`docs/specs/rest-api-and-foundation.md`)
- [x] Compile JSON filters (`_and`, `_or`, `_not`, `_equals`, `_in`, `_contains_insensitive`, …) and server values (`$CURRENT_USER`, `$NOW`) as safe SQL parameters
- [x] Filter across linked tables (`posts` by `author.name`)
- [x] Discover parent, child, and join-table links and fetch nested records in one SQL query with per-link sort/limit and 60+ column wide-table support
- [x] Support field picking (`fields=`) and multi-column sorting (`sort=`)
- [x] Support `offset` + `limit` paging, tamper-proof `after=` bookmarks for fast deep pages, and optional `meta=total_count`
- [x] Support math summaries (`count`, `sum`, `avg`, `min`, `max` + `groupBy`) and enforce caps on nesting depth, field count, and page size
      Definition of Done: Linked reads run in one query with permissions checked at every level, bookmarks stay fast and reject tampering, and summaries match real Postgres data.

### Instant REST API — Batch Writes & Live Docs (Completed 2026-11-26)

> goal: Save multi-step changes all-or-nothing and keep API docs synced with the live database.

- [x] Write batch & OpenAPI spec (`docs/specs/rest-api-and-foundation.md`)
- [x] Build `POST /system/batch` running creates, updates, and deletes in one transaction
- [x] Let later steps use IDs created in earlier steps (`$ref`) and name the failing step on rollback
- [x] Serve live OpenAPI 3.1 docs at `GET /system/openapi.json` and update them automatically on schema refresh
      Definition of Done: Multi-step batches commit together or roll back cleanly with step details, and `/system/openapi.json` stays synced after `/system/schema/refresh`.

### Access — Users, Roles & Policies (Completed 2026-11-26)

> goal: Control which rows and fields each user can see or edit using live allow-only rules in Postgres.

- [x] Write users, roles & policies spec (`docs/specs/access-and-platform.md`)
- [x] Create `system_users`, `system_roles`, `system_policies`, and link tables with indexed foreign keys
- [x] Check allow-only additive rules (role policies + direct user policies) live on every request
- [x] Enforce allowed fields, row filters, and after-save checks (rolling back disallowed writes) at every nesting level
- [x] Return identical `404` responses for "not allowed" and "not found" so private rows stay invisible
- [x] Create the first admin account on startup from `ADMIN_EMAIL` and `ADMIN_PASSWORD`
      Definition of Done: Users only see and edit rows/fields their rules allow, removing a direct grant leaves roles intact, disallowed writes roll back, and unauthorized single-row calls return `404`.

### Access — Sign-In & Sessions (Completed 2026-11-26)

> goal: Sign users in with email + password, keep requests fast with short tokens, allow instant logout, and handle password resets.

- [x] Write sign-in & session spec (`docs/specs/access-and-platform.md`)
- [x] Build pluggable sign-in interface starting with email + password
- [x] Issue 15-minute access tokens (carrying only user ID) paired with hashed refresh sessions in `system_sessions`
- [x] Add `POST /system/login`, `POST /system/refresh`, and `POST /system/logout` (deleting the session row ends access immediately)
- [x] Add `POST /system/password-reset/request` and `/confirm` with single-use expiring tokens and email delivery
      Definition of Done: Users can sign in, call protected routes, rotate tokens, log out right away, and reset a forgotten password end-to-end.

### Platform & Docker Deploy (Completed 2026-11-26)

> goal: Configure browser origins and email via env vars and ship one production-ready Docker image.

- [x] Write platform & deploy spec (`docs/specs/access-and-platform.md`)
- [x] Support outbound email (`smtp`, `webhook`, or dev `log`) via env vars
- [x] Configure allowed browser origins via `CORS_ORIGINS`
- [x] Build multi-stage `Dockerfile` wired to `/system/health` and document every setting in `.env.example`
      Definition of Done: CORS and email run purely from env vars, `.env.example` covers every V1 setting, and the Docker container builds and passes its health check.
