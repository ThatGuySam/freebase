# Backend-in-a-Box — Design Decisions & Build Rules

> Canonical design decisions & build rules (Nov 25, 2026 · Eron Powell), with resolved build-time decisions noted inline.

## Vision

Open-source backend in a box: point it at Postgres, get an instant backend.

- Fully open source (Apache-2.0).
- Working name: **Backend-in-a-Box** (`@baas/*` workspace scope until public launch rename).
- AI-first: manage everything through API/CLI.
- Platform config stored as data, not as code.
- Admin panel: a plain spreadsheet-style grid.
- TypeScript server (Node + Express + Kysely + `pg`), built one piece at a time.

## Architecture

Every request goes through the same access check before it reaches the query or write engine:

`HTTP (Express) → Auth → Access Check → Query / Write Engine → Postgres (Kysely + pg)`

Realtime, workflows, and file storage plug into the same server later through clean lifecycle hooks.

---

## V1: Production-ready

The bare minimum to release publicly and run for real.

### Project

- Working name: Backend-in-a-Box (`@baas/*`)
- License: Apache-2.0 (`LICENSE`)
- Monorepo layout: `README.md` § Workspace Structure

### Foundation

- Integration tests against a real Postgres spun up in Docker/CI (Postgres 14+ and latest).
- Request logging: method, route, status, duration, and user ID per request.
- Health check: `/system/health` pings the database for Docker / load balancers.
- Error handling: single structured error shape + error code catalog; database errors mapped cleanly (duplicate → `409`, bad data / check / FK violation → `422`).

### Instant REST API

- **Introspection:** read tables, views, columns, primary keys, foreign keys, and indexes at startup.
- **CRUD routes:** list, read, create, update, delete for every table; views are read-only.
- **Column checks:** only real columns accepted; unknown fields rejected (`400`).
- **Write responses:** writes return the saved row.
- **Default row limit:** `100` rows on lists, max `1000` per page (configurable via env).
- **Relations:** many-to-one, one-to-many, many-to-many.
- **Filters:** JSON filter format (`_and`, `_or`, `_not`, `_equals`, `_greater_than`, `_less_than`, `_in`, `_contains_insensitive`, …) on every list request.
- **Nested filters:** filter on linked tables (e.g. posts by author name).
- **Field selection:** choose which fields come back (`fields=id,title,author.name`).
- **Nested reads:** follow relations in a single database query using nested JSON subqueries.
- **Sorting:** sort by one or more fields (`sort=-created_at,id`).
- **Pagination:** page by row number (`offset` + `limit`) or signed bookmark (`after=`).
- **Total count:** optional total rows (`meta=total_count`) only computed when requested.
- **Aggregates:** `count`, `sum`, `avg`, `min`, `max`, plus `groupBy` own fields or many-to-one links.
- **Request limits:** caps on nesting depth (default `5`), fields per request (default `100`), and page size (default max `1000`).
- **Batch writes:** `POST /system/batch` — multiple writes, all-or-nothing in one transaction, with step output references.
- **Schema refresh:** `POST /system/schema/refresh` — re-reads live Postgres schema after outside DDL changes.
- **OpenAPI docs:** `GET /system/openapi.json` — auto-generated from introspected schema, regenerated on schema refresh.

### Access

- **Users, roles and policies:** allow-only permissions stored in `system_` tables.
- **First admin account:** created from env settings on first start.
- **Login:** email + password; short-lived JWT (~15 min, holding only user ID) + DB-stored refresh token in `system_sessions`.
  - _Resolved spec conflict:_ Magic links are deferred to **Future Milestones → Access** so V1 login stays focused on email + password and password reset.
- **Password reset:** reset link sent by email.

### Platform

- **Email sending:** SMTP or email provider configured through env (used for password reset).
- **CORS:** allowed browser origins configured through env.
- **Deployment:** Docker image with `HEALTHCHECK` wired to `/system/health`, all config via environment variables.

---

## Future Milestones

### Instant REST API — Later

- **Many-to-any relations:** one field pointing to records in different tables; guard malformed IDs.
- **Nested writes:** create or update linked records in one payload by converting nested payloads into a batch; errors name the nested path (`posts.author`).

### Database — Later

- Introspect materialized views and partitions.
- Optional scheduled schema refresh.
- Read replicas, multiple databases or tenants.

### Access — Later

- **Access tokens:** long-lived revocable token per user (person or AI).
- **More login methods:** magic links, Google, GitHub sign-in.
- **Enterprise login:** Clerk and enterprise SSO plugging into the same user verification interface.
- **Policy grants:** expiry dates; request-and-approve flow.
- **Policy caching:** cache policy lookups if per-request lookup becomes a bottleneck.

### Platform — Later

- **Field settings:** extra display/validation metadata in `system_fields`.
- **Multiple schemas:** expose extra Postgres schemas beyond `public`.
- **Config export:** export `system_` settings to files in git.
- **System table migrations:** create and upgrade `system_` tables safely on install and upgrade.
- **Rate limiting:** cap requests per user or IP.
- **Cache layer:** optional Valkey / Redis-compatible cache.

### Built on Top — Later

- **AI/MCP access:** AI is a user with kind `"AI"` governed by the same roles and policies; dedicated MCP server (`/system/mcp`) acting solely as its AI user.
- **Admin UI:** Spreadsheet-style grid + React Flow schema view.
- **Realtime:** live updates over WebSockets/SSE filtered by user policies.
- **Workflows:** `system_flows`, `system_flow_steps`, `system_flow_runs`, and `system_jobs` (Postgres-backed queue, no Redis); routes under `/system/flows` and `/system/hooks/<name>`.
- **File storage:** S3 / S3-compatible storage (local disk in dev) tracked in a `system_` table.

---

## Detailed Feature Rules

### Database Connection

- Postgres 14+ only via `pg` + Kysely; nothing to pre-install on the database.
- Single `DATABASE_URL`, optional SSL + CA certificate, pool size and idle timeout via env.
- Pooler-safe (PgBouncer / Supabase pooler): zero reliance on session state (`SET`, temp tables, session advisory locks). Per-request timeout runs inside transactions (`SET LOCAL statement_timeout`) or query-level cancellation.
- Single target schema (`public` by default); platform tables prefixed `system_`. Users cannot create or mutate `system_` tables through user routes.
- Startup retries with backoff, then clear fatal error; graceful shutdown drains HTTP + pool.
- Logs a warning at introspection time when a foreign key column lacks a supporting index.

### URL Routing Canon

| Postgres Table / Action | HTTP Route                                                          |
| ----------------------- | ------------------------------------------------------------------- |
| `posts`                 | `/posts`, `/posts/:id`                                              |
| `comments`              | `/comments`, `/comments/:id`                                        |
| `system_users`          | `/system/users`, `/system/users/:id`                                |
| `system_roles`          | `/system/roles`, `/system/roles/:id`                                |
| `system_policies`       | `/system/policies`, `/system/policies/:id`                          |
| `system_user_roles`     | `/system/user_roles`, `/system/user_roles/:id`                      |
| `system_sessions`       | _(internal, never exposed)_                                         |
| `system_jobs`           | _(internal, never exposed)_                                         |
| Health check            | `GET /system/health`                                                |
| Schema refresh          | `POST /system/schema/refresh`                                       |
| OpenAPI spec            | `GET /system/openapi.json`                                          |
| Batch writes            | `POST /system/batch`                                                |
| Auth actions            | `POST /system/login`, `POST /system/refresh`, `POST /system/logout` |

### Filters

- One JSON format everywhere: `_and`, `_or`, `_not`, `_equals`, `_not_equals`, `_less_than`, `_less_than_or_equals`, `_greater_than`, `_greater_than_or_equals`, `_in`, `_not_in`, `_is_null`, `_is_not_null`, `_contains`, `_not_contains`, `_starts_with`, `_ends_with`, `_contains_insensitive`.
- Nested relation filters (`{ "author": { "name": { "_equals": "Ada" } } }`) compile to parameterized `EXISTS` subqueries respecting target-table read policies.
- Variables (`$CURRENT_USER`, `$NOW`) are resolved on the server and bound strictly as SQL parameters.

### Relations

- Detected automatically from Postgres foreign keys:
  - **Many-to-one (M2O):** FK column on source table pointing to target PK.
  - **One-to-many (O2M):** reverse of M2O where target table has FK pointing to source PK.
  - **Many-to-many (M2M):** junction table with FKs connecting two tables.
- Fetched in a **single SQL query** via correlated `json_build_object` / `coalesce(json_agg(... ORDER BY ...), '[]'::json)` subqueries so nested order, limits, field selection, and permissions are guaranteed at every level without hitting Postgres column caps.

### Pagination

- **Offset pagination:** `limit` (default `100`, max `1000`) + `offset` (default `0`).
- **Bookmark pagination:** `after=<token>` (HMAC-SHA256 signed cursor encoding table, sort spec, and boundary values).
  - Primary key is always appended as final deterministic tiebreaker.
  - Handles mixed `ASC` / `DESC` directions and `NULL` values.
  - Adds a bounding hint on the leading sort column (`col >= $firstVal` or `col <= $firstVal`) so Postgres uses the B-tree index on deep pages.
  - Tampered, malformed, or sort-mismatched cursors return `400 INVALID_CURSOR`.

### Writes

- One core write executor (`executeWrite`) handles single `create`, `update`, and `delete` operations; `POST /system/batch` runs an array of steps through the exact same executor inside one database transaction.
- Later batch steps can reference outputs of earlier steps (`{ "$ref": "steps[0].id" }`).
- Every write runs access checks (allowed fields, row filter before update/delete, after-save check before commit; rule violation rolls back).
- Bigint (`int8`, `numeric` integer IDs) serialized as strings so JS clients never lose precision; timestamps serialized as ISO 8601 UTC strings.

### Users, Roles & Policies

- Allow-only additive model: a user's effective permission on `(table, action)` is the union of policies from their assigned roles plus direct user policies.
- Anything not explicitly granted is denied.
- Unauthorized records and nonexistent records return the exact same `404 NOT_FOUND` response on single-record endpoints and are silently filtered out on list endpoints so existence never leaks.

---

## Proven Baseline (Prototype Reference)

47 checks previously validated the SQL generation approach (12 related-data checks, 10 multi-table link checks, 10 pagination checks on 200k rows, 15 write/batch checks). V1 ports these checks into our real-Postgres integration suite and adds concurrent writer tests.
