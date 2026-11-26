# TODO

> Session rules: `.cursor/rules/TODO.md` · Vision & specs: `docs/specs/design-decisions.md` · Done: `docs/TODO-DONE.md`

# V1: Production-Ready

### Server Foundation
> goal: Set up the core Express server pipeline so every request is logged, authenticated, access-checked, and returns clean errors.
- [x] Write foundation & API spec (`docs/specs/rest-api-and-foundation.md`)
- [ ] Build Express request pipeline: HTTP → auth → access check → query/write engine → Postgres
- [ ] Add lifecycle plugin hooks so realtime, workflows, and file storage can plug in later
- [ ] Log every request with method, route, status, duration, and user ID (never secrets)
- [ ] Add `GET /system/health` endpoint that pings Postgres for Docker and load balancers
- [ ] Enforce one consistent error JSON format and map Postgres errors cleanly (duplicate → 409, bad data → 422, timeout → 504)
- [ ] Wire real-Postgres integration test runner in CI against Postgres 14 and latest
Definition of Done: Every request passes through one access gate, `/system/health` verifies live DB connectivity, errors and logs match the spec, and integration tests pass against a real Postgres instance.

### Database Connection & Schema Introspection
> goal: Connect to any existing Postgres 14+ database via `DATABASE_URL` and automatically learn all its tables, views, columns, keys, and relations.
- [x] Write database & introspection spec (`docs/specs/rest-api-and-foundation.md`)
- [ ] Connect using `pg` + Kysely with configurable pool size, idle timeout, SSL + optional CA cert, startup retries, and graceful shutdown
- [ ] Keep queries pooler-safe (no session settings) and enforce a per-request query timeout
- [ ] Protect `system_` tables from user DDL/route abuse and verify create rights when bootstrapping `system_` tables
- [ ] Introspect live tables (read/write) and views (read-only), primary keys, foreign keys, and column types (bigints as strings, dates as ISO 8601, JSON passthrough, enums & unknown types as strings)
- [ ] Warn at introspection time when a foreign key column has no supporting index
- [ ] Add `POST /system/schema/refresh` to reload table structure after outside SQL changes
Definition of Done: Pointing the server at an existing Postgres database introspects tables, views, types, keys, and missing-index warnings automatically, and `/system/schema/refresh` picks up live DDL changes without restarting.

### Instant REST API — CRUD
> goal: Give every database table instant list, read, create, update, and delete HTTP endpoints out of the box.
- [x] Write CRUD & write-engine spec (`docs/specs/rest-api-and-foundation.md`)
- [ ] Route user tables at root (`/posts`, `/posts/:id`) and exposed `system_` tables under `/system` (`/system/users`), keeping underscores intact and hiding internal tables (`system_sessions`, `system_jobs`)
- [ ] Build dynamic SQL on the fly with Kysely for list, read, create, update, and delete
- [ ] Reject unknown columns, block writes to read-only views, and return the saved row on writes
- [ ] Funnel all writes through one core write function so single writes and batch writes share identical validation and permission rules
- [ ] Serialize 64-bit integer IDs as strings and dates as ISO 8601 UTC strings, with a sensible default row limit (`100`) on lists
Definition of Done: Every exposed table supports full CRUD over HTTP with strict column checks, read-only view protection, exact string serialization for large IDs, and integration tests covering concurrent writers.

### Instant REST API — Querying, Relations & Pagination
> goal: Let clients filter, sort, join related tables in a single SQL query, paginate deeply at speed, and run aggregates.
- [x] Write querying, relations & pagination spec (`docs/specs/rest-api-and-foundation.md`)
- [ ] Compile JSON filters (`_and`, `_or`, `_not`, `_eq`, `_in`, `_icontains`, etc.) and server variables (`$CURRENT_USER`, `$NOW`) strictly as SQL parameters
- [ ] Support nested filters across related tables (`posts` filtered by `author.name`)
- [ ] Detect many-to-one, one-to-many, and many-to-many (junction table) relations and fetch nested reads (`author.name`, `comments`) in one SQL query with per-link sort/limit and wide-table support (60+ columns)
- [ ] Support field selection (`fields=`) and multi-column sorting (`sort=`)
- [ ] Support both `offset` + `limit` pagination and HMAC-signed `after=` bookmark pagination with ID tiebreakers, mixed sort directions, nulls, first-column index hints for deep pages, and optional `meta=total_count`
- [ ] Support aggregates (`count`, `sum`, `avg`, `min`, `max`) with `groupBy` on own fields or many-to-one links, and enforce caps on nesting depth (`5`), field count, and page size
Definition of Done: Related reads execute in a single query with permissions enforced at every level, bookmark walks match full sorts and reject tampering, aggregates return accurate results, and all prototype query/pagination checks pass on real Postgres.

### Instant REST API — Batch Writes & OpenAPI
> goal: Run multi-step writes all-or-nothing in one transaction and keep live OpenAPI documentation synced with the database schema.
- [x] Write batch & OpenAPI spec (`docs/specs/rest-api-and-foundation.md`)
- [ ] Build `POST /system/batch` executing multiple creates, updates, and deletes in one transaction reusing the core write function
- [ ] Allow later batch steps to reference IDs/fields created in earlier steps (`$ref`) and identify the exact failing step on rollback
- [ ] Generate live OpenAPI 3.1 JSON at `GET /system/openapi.json` from the introspected schema and refresh it automatically when the schema changes
Definition of Done: Multi-step batches commit atomically or roll back completely with clear step error details, and `/system/openapi.json` accurately reflects live tables and updates after `/system/schema/refresh`.

### Access — Users, Roles & Policies
> goal: Control exactly which rows and fields each user can read or write using allow-only policies stored as data in Postgres.
- [x] Write users, roles & policies spec (`docs/specs/access-and-platform.md`)
- [ ] Create `system_users`, `system_roles`, `system_policies`, `system_role_policies`, `system_user_roles`, and `system_user_policies` with indexed foreign keys
- [ ] Evaluate allow-only additive rules (union of role policies + direct user policies) per request with zero Postgres roles or RLS
- [ ] Enforce allowed fields, row filters, and after-save validation checks (rolling back rule-breaking writes) at every query and relation nesting level
- [ ] Make "not allowed" and "not found" return the exact same `404` response so hidden data never leaks
- [ ] Bootstrap the first admin account from `ADMIN_EMAIL` and `ADMIN_PASSWORD` on initial startup
Definition of Done: Users only see and modify rows/fields granted by their active roles and direct policies, removing a direct policy leaves roles untouched, rule-breaking writes roll back, and unauthorized single-row access is indistinguishable from `404`.

### Access — Login & Sessions
> goal: Let users sign in with email and password, stay signed in securely with short JWTs and revocable DB refresh sessions, and reset forgotten passwords.
- [x] Write login, JWT & session spec (`docs/specs/access-and-platform.md`)
- [ ] Build a pluggable sign-in provider interface with email + password authentication (`scrypt` password hashing)
- [ ] Issue ~15-minute signed JWT access tokens containing only the user ID (no DB lookup to verify signature) paired with hashed refresh tokens in `system_sessions`
- [ ] Add `POST /system/login`, `POST /system/refresh`, and `POST /system/logout` (deleting the session row logs the user out immediately)
- [ ] Add password reset request & confirmation endpoints (`POST /system/password-reset/request` and `POST /system/password-reset/confirm`) backed by single-use expiring tokens and email delivery
Definition of Done: Users can log in, call protected routes with a Bearer JWT, rotate refresh tokens, log out by revoking their session, and complete a full password reset flow end-to-end.

### Platform & Docker Deployment
> goal: Configure CORS and email through environment variables and ship the server as a production-ready Docker image.
- [x] Write platform & deployment spec (`docs/specs/access-and-platform.md`)
- [ ] Configure outbound email delivery (SMTP, webhook, or dev log transport) through environment variables
- [ ] Configure allowed browser CORS origins through `CORS_ORIGINS`
- [ ] Create multi-stage production `Dockerfile` with `HEALTHCHECK` wired to `/system/health` and document every environment variable in `.env.example`
Definition of Done: Browser CORS rules and email transport work purely from env vars, `.env.example` documents every V1 setting, and the Docker image builds cleanly and passes its healthcheck.

---

# Future Milestones

### Polymorphic Relations & Nested Writes
> goal: Support fields that point to multiple tables (many-to-any) and nested create/update payloads in a single request.
- [ ] Support many-to-any relations with per-table permissions and guards against malformed IDs
- [ ] Convert nested write payloads into transactional batches and report nested error paths (`posts.author`)
Definition of Done: Many-to-any reads and nested create/update/delete payloads pass integration tests on real Postgres.

### Advanced Database Capabilities
> goal: Support materialized views, partitions, scheduled schema refresh, and read replicas.
- [ ] Introspect materialized views and partitioned tables
- [ ] Add optional scheduled schema refresh
- [ ] Support read replicas and multi-schema / multi-tenant setups
Definition of Done: Read-only materialized views, partitions, scheduled refreshes, and replica routing work without breaking single-URL simplicity.

### Extended Access & Enterprise Auth
> goal: Add revocable API tokens, social/magic-link sign-in, enterprise SSO, and expiring policy grants.
- [ ] Add revocable long-lived access tokens per user (human or AI)
- [ ] Add magic links, Google, and GitHub sign-in providers
- [ ] Add Clerk and enterprise SSO token verification
- [ ] Add expiring policy grants, approval flows, and optional policy lookup caching
Definition of Done: External providers and revocable user tokens plug into the exact same `RequestActor` and policy check pipeline.

### Platform Extensions
> goal: Store UI/validation metadata, export config to git, migrate system tables across upgrades, and add rate limiting and caching.
- [ ] Store column display and validation settings in `system_fields`
- [ ] Export and import `system_` configuration as version-controlled files
- [ ] Add safe `system_` table upgrade migrations, per-user/IP rate limiting, and optional Valkey caching
Definition of Done: Operators can version-control config, upgrade safely across releases, and rate-limit public traffic.

### AI / MCP Server
> goal: Let AI agents interact with the backend safely as `"ai"` users governed by the exact same roles and policies.
- [ ] Write AI tool selection & destructive-action safeguard spec
- [ ] Build dedicated MCP server (`/system/mcp` and standalone package) authenticating with an AI user token
Definition of Done: An MCP client can inspect schema and read/write permitted tables strictly within its AI user's policies.

### Admin UI
> goal: Provide a fast spreadsheet-style data grid, visual React Flow schema editor, and policy management UI.
- [ ] Write Admin UI spec
- [ ] Build React data grid, React Flow schema viewer/editor, content editing views, and policy assignment screens
Definition of Done: Admins can browse/edit data in a grid, inspect relations visually, and manage users/roles/policies in the browser.

### Realtime Subscriptions
> goal: Push live row changes to subscribed clients filtered by each user's read policies.
- [ ] Write realtime change-detection and per-user filtering spec
- [ ] Stream policy-filtered live updates over WebSockets / SSE
Definition of Done: Subscribed clients receive live creates, updates, and deletes only for rows and fields their policies allow.

### Workflows & Postgres Job Queue
> goal: Trigger multi-step automations from data changes, schedules, or webhooks using a Postgres-backed queue with no Redis dependency.
- [ ] Write workflows spec
- [ ] Build `system_flows`, `system_flow_steps`, `system_flow_runs`, and `system_jobs` queue with retries, delays, and crash recovery
- [ ] Support data triggers, cron schedules, webhooks (`/system/hooks/<name>`), and steps executing under a chosen user's policies
Definition of Done: Workflows trigger reliably after committed writes or webhooks, survive server restarts via `system_jobs`, and enforce user policies on every step.

### File Storage
> goal: Handle file uploads to S3-compatible storage (or local disk in dev) tracked in a `system_` table under standard policies.
- [ ] Write file storage spec
- [ ] Build S3 / local-disk storage adapter and `system_files` metadata & upload/download endpoints
Definition of Done: Authenticated users can upload and fetch files governed by `system_files` policies against S3 or local disk.
