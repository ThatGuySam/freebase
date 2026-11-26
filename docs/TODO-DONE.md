# Completed TODOs

> Archive of finished sections from `TODO.md`. Vision & specs: `docs/specs/design-decisions.md`

### Project Setup & Architecture Specs (Completed 2026-11-25)

> goal: Establish project license, master design docs, monorepo structure, strict TypeScript build, linting, formatting, and real-Postgres test harness.

- [x] Pick working name (`Backend-in-a-Box` / `@baas/*`) and add Apache-2.0 `LICENSE`
- [x] Convert design PDF into `docs/specs/design-decisions.md` and resolve login milestone conflict (magic links deferred to Future Milestones)
- [x] Write repo layout (`docs/specs/repo-layout.md`), REST API (`docs/specs/rest-api-and-foundation.md`), and Access/Platform (`docs/specs/access-and-platform.md`) specs
- [x] Scaffold `pnpm` workspace with Express, Kysely, `pg`, strict TypeScript, ESLint, Prettier, Vitest, Testcontainers, and `@baas/test-harness`
      Definition of Done: Repo builds cleanly with strict TypeScript, passes lint, and spins up a real Postgres instance for integration tests.

### Server Foundation (Completed 2026-11-26)

> goal: Set up the core Express server pipeline so every request is logged, authenticated, access-checked, and returns clean errors.

- [x] Write foundation & API spec (`docs/specs/rest-api-and-foundation.md`)
- [x] Build Express request pipeline: HTTP → auth → access check → query/write engine → Postgres
- [x] Add lifecycle plugin hooks (`ServerPlugin`) so realtime, workflows, and file storage can plug in later
- [x] Log every request with method, route, status, duration, and user ID (never secrets)
- [x] Add `GET /system/health` endpoint that pings Postgres for Docker and load balancers
- [x] Enforce one consistent error JSON format and map Postgres errors cleanly (duplicate → 409, bad data → 422, timeout → 504)
- [x] Wire real-Postgres integration test runner in CI against Postgres 14 and latest (`.github/workflows/ci.yml`)
      Definition of Done: Every request passes through one access gate, `/system/health` verifies live DB connectivity, errors and logs match the spec, and integration tests pass against a real Postgres instance.

### Database Connection & Schema Introspection (Completed 2026-11-26)

> goal: Connect to any existing Postgres 14+ database via `DATABASE_URL` and automatically learn all its tables, views, columns, keys, and relations.

- [x] Write database & introspection spec (`docs/specs/rest-api-and-foundation.md`)
- [x] Connect using `pg` + Kysely with configurable pool size, idle timeout, SSL + optional CA cert, startup retries, and graceful shutdown
- [x] Keep queries pooler-safe (transaction-local `set_config('statement_timeout', ..., true)`) and enforce a per-request query timeout
- [x] Protect `system_` tables from user DDL/route abuse and verify create rights when bootstrapping `system_` tables
- [x] Introspect live tables (read/write) and views (read-only), primary keys, foreign keys, and column types (bigints as strings, dates as ISO 8601, JSON passthrough, enums & unknown types as strings)
- [x] Warn at introspection time when a foreign key column has no supporting index (`MISSING_FK_INDEX`)
- [x] Add `POST /system/schema/refresh` to reload table structure after outside SQL changes
      Definition of Done: Pointing the server at an existing Postgres database introspects tables, views, types, keys, and missing-index warnings automatically, and `/system/schema/refresh` picks up live DDL changes without restarting.

### Instant REST API — CRUD (Completed 2026-11-26)

> goal: Give every database table instant list, read, create, update, and delete HTTP endpoints out of the box.

- [x] Write CRUD & write-engine spec (`docs/specs/rest-api-and-foundation.md`)
- [x] Route user tables at root (`/posts`, `/posts/:id`) and exposed `system_` tables under `/system` (`/system/users`), keeping underscores intact and hiding internal tables (`system_sessions`, `system_jobs`, `system_password_resets`)
- [x] Build dynamic SQL on the fly with Kysely for list, read, create, update, and delete
- [x] Reject unknown columns, block writes to read-only views, and return the saved row on writes
- [x] Funnel all writes through one core write function (`executeWriteInTransaction`) so single writes and batch writes share identical validation and permission rules
- [x] Serialize 64-bit integer IDs as strings and dates as ISO 8601 UTC strings, with a sensible default row limit (`100`) on lists
      Definition of Done: Every exposed table supports full CRUD over HTTP with strict column checks, read-only view protection, exact string serialization for large IDs, and integration tests covering concurrent writers.

### Instant REST API — Querying, Relations & Pagination (Completed 2026-11-26)

> goal: Let clients filter, sort, join related tables in a single SQL query, paginate deeply at speed, and run aggregates.

- [x] Write querying, relations & pagination spec (`docs/specs/rest-api-and-foundation.md`)
- [x] Compile JSON filters (`_and`, `_or`, `_not`, `_eq`, `_in`, `_icontains`, etc.) and server variables (`$CURRENT_USER`, `$NOW`) strictly as SQL parameters
- [x] Support nested filters across related tables (`posts` filtered by `author.name`)
- [x] Detect many-to-one, one-to-many, and many-to-many (junction table) relations and fetch nested reads (`author.name`, `comments`) in one SQL query with per-link sort/limit and wide-table support (60+ columns via chunked `jsonb_build_object`)
- [x] Support field selection (`fields=`) and multi-column sorting (`sort=`)
- [x] Support both `offset` + `limit` pagination and HMAC-signed `after=` bookmark pagination with ID tiebreakers, mixed sort directions, nulls, first-column index hints for deep pages, and optional `meta=total_count`
- [x] Support aggregates (`count`, `sum`, `avg`, `min`, `max`) with `groupBy` on own fields or many-to-one links, and enforce caps on nesting depth (`5`), field count, and page size
      Definition of Done: Related reads execute in a single query with permissions enforced at every level, bookmark walks match full sorts and reject tampering, aggregates return accurate results, and all prototype query/pagination checks pass on real Postgres.

### Instant REST API — Batch Writes & OpenAPI (Completed 2026-11-26)

> goal: Run multi-step writes all-or-nothing in one transaction and keep live OpenAPI documentation synced with the database schema.

- [x] Write batch & OpenAPI spec (`docs/specs/rest-api-and-foundation.md`)
- [x] Build `POST /system/batch` executing multiple creates, updates, and deletes in one transaction reusing the core write function
- [x] Allow later batch steps to reference IDs/fields created in earlier steps (`$ref`) and identify the exact failing step on rollback
- [x] Generate live OpenAPI 3.1 JSON at `GET /system/openapi.json` from the introspected schema and refresh it automatically when the schema changes
      Definition of Done: Multi-step batches commit atomically or roll back completely with clear step error details, and `/system/openapi.json` accurately reflects live tables and updates after `/system/schema/refresh`.

### Access — Users, Roles & Policies (Completed 2026-11-26)

> goal: Control exactly which rows and fields each user can read or write using allow-only policies stored as data in Postgres.

- [x] Write users, roles & policies spec (`docs/specs/access-and-platform.md`)
- [x] Create `system_users`, `system_roles`, `system_policies`, `system_role_policies`, `system_user_roles`, and `system_user_policies` with indexed foreign keys
- [x] Evaluate allow-only additive rules (union of role policies + direct user policies) per request with zero Postgres roles or RLS
- [x] Enforce allowed fields, row filters, and after-save validation checks (rolling back rule-breaking writes) at every query and relation nesting level
- [x] Make "not allowed" and "not found" return the exact same `404` response so hidden data never leaks
- [x] Bootstrap the first admin account from `ADMIN_EMAIL` and `ADMIN_PASSWORD` on initial startup
      Definition of Done: Users only see and modify rows/fields granted by their active roles and direct policies, removing a direct policy leaves roles untouched, rule-breaking writes roll back, and unauthorized single-row access is indistinguishable from `404`.

### Access — Login & Sessions (Completed 2026-11-26)

> goal: Let users sign in with email and password, stay signed in securely with short JWTs and revocable DB refresh sessions, and reset forgotten passwords.

- [x] Write login, JWT & session spec (`docs/specs/access-and-platform.md`)
- [x] Build a pluggable sign-in provider interface with email + password authentication (`scrypt` password hashing)
- [x] Issue ~15-minute signed JWT access tokens containing only the user ID (no DB lookup to verify signature) paired with hashed refresh tokens in `system_sessions`
- [x] Add `POST /system/login`, `POST /system/refresh`, and `POST /system/logout` (deleting the session row logs the user out immediately)
- [x] Add password reset request & confirmation endpoints (`POST /system/password-reset/request` and `POST /system/password-reset/confirm`) backed by single-use expiring tokens and email delivery
      Definition of Done: Users can log in, call protected routes with a Bearer JWT, rotate refresh tokens, log out by revoking their session, and complete a full password reset flow end-to-end.

### Platform & Docker Deployment (Completed 2026-11-26)

> goal: Configure CORS and email through environment variables and ship the server as a production-ready Docker image.

- [x] Write platform & deployment spec (`docs/specs/access-and-platform.md`)
- [x] Configure outbound email delivery (SMTP, webhook, or dev log transport) through environment variables
- [x] Configure allowed browser CORS origins through `CORS_ORIGINS`
- [x] Create multi-stage production `Dockerfile` with `HEALTHCHECK` wired to `/system/health` and document every environment variable in `.env.example`
      Definition of Done: Browser CORS rules and email transport work purely from env vars, `.env.example` documents every V1 setting, and the Docker image builds cleanly and passes its healthcheck.
