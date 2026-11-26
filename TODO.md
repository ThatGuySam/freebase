# TODO

> Session rules: `.cursor/rules/TODO.md` · Spec: `docs/specs/design-decisions.md`

# V1: Production-ready
> The bare minimum to release publicly and run for real. Spec: `docs/specs/design-decisions.md` § V1: Production-ready

### Project
> spec § Vision, § V1 → Project
- [ ] Pick a project name
- [ ] Pick an open-source license and add `LICENSE`
- Repo scaffold: TypeScript, Node server + React admin, modular & extensible
  - [ ] Propose repo layout (server, admin UI, CLI, MCP) in `docs/specs/`
  - [ ] Scaffold pnpm workspace, strict TypeScript, lint, test runner
- [ ] Resolve spec conflict: magic links are listed as v1 under § Login but as a future milestone under § Future Milestones → Access
- [ ] Now run /cursor/rules/cleanup

### Foundation
> spec § Architecture, § V1 → Foundation, § Proven so far
- [ ] write/update the relevant spec
- Every request goes through the same access check before it reaches the query or write engine
  - [ ] Server layers: HTTP → auth → access check → query/write engine → Postgres
  - [ ] Plug-in points for realtime, workflows and file storage later
- Integration tests against a real Postgres spun up in CI
  - [ ] Test harness that starts a real Postgres (lowest supported 14 + latest)
  - [ ] CI job runs the integration suite on every PR
  - [ ] Port the 47 prototype checks (related data, multi-table links, pagination, writes)
  - [ ] Add missing coverage: concurrent writers
- Request logging: record each request for debugging
  - [ ] Log method, route, status, duration and user ID per request
- Health check: a URL Docker or a load balancer pings
  - [ ] Health endpoint that pings the database
- Error handling: clear error codes
  - [ ] Single error shape + code catalog
  - [ ] Map database errors (duplicate → 409, bad data → 422)
- [ ] Now run /cursor/rules/cleanup

### Database Connection
> spec § Features → Database connection
- [ ] write/update the relevant spec
- Point it at an existing Postgres 14+; nothing to set up on the database itself
  - [ ] `pg` (node-postgres) driver + Kysely
  - [ ] One `DATABASE_URL`; SSL on/off plus optional CA certificate
  - [ ] Pool size and idle timeout from env, with sensible defaults
  - [ ] Pooler-safe (PgBouncer, Supabase pooler): no reliance on session settings
  - [ ] Per-request query timeout
  - [ ] Startup retries, then a clear error; graceful shutdown
- Platform tables live in the same schema, prefixed `system_`
  - [ ] Reject user-created `system_` tables
  - [ ] Require create rights only for `system_` tables; clear error if missing
- Introspection: read tables, columns and primary keys at startup
  - [ ] Tables read/write, views read-only
  - [ ] Type mapping: JSON passed through, enums as strings, unknown types as text, geo data
  - [ ] Warn when a link between tables has no index
- Schema refresh: re-read tables after outside changes
  - [ ] `POST /system/schema/refresh`
- [ ] Now run /cursor/rules/cleanup

### Instant REST API — CRUD
> spec § Features → Instant REST API, § Writes
- [ ] write/update the relevant spec
- Every table gets read and write endpoints automatically
  - [ ] Routing: user tables at root (`posts` → `/posts`); `system_` tables under `/system` (`system_user_roles` → `/system/user_roles`); underscores kept
  - [ ] SQL built on the fly by Kysely from the stored table structure
  - [ ] List, read, create, update, delete for every table
  - [ ] Column checks: only real columns accepted; unknown fields rejected
  - [ ] Writes return the saved row
  - [ ] One core write function (batch + nested writes reuse it)
  - [ ] Large IDs sent as text; dates as ISO 8601
  - [ ] Default row limit on lists (pick the value)
- [ ] Now run /cursor/rules/cleanup

### Instant REST API — Querying
> spec § Filters, § Relations, § Pagination
- [ ] write/update the relevant spec
- Filters: one JSON format everywhere
  - [ ] Filter module (`_and`, `_or`, `_eq`, …) on every list request
  - [ ] Same module reused by permission rules, AI tools and the grid filter panel
  - [ ] Nested filters on linked tables (posts by author name)
  - [ ] Server-filled variables (`$CURRENT_USER`), always parameterized, never pasted into SQL
- Relations: many-to-one, one-to-many, many-to-many
  - [ ] Detect relations from introspected foreign keys and junction tables
  - [ ] Nested reads (`author.name`) as nested subqueries in a single database query
  - [ ] Own sort and limit per link (latest 3 comments); sort order inside nested lists guaranteed
  - [ ] No column limit on wide tables
- Field selection + sorting
  - [ ] Choose which fields come back
  - [ ] Sort by one or more fields
- Pagination: by row number or by bookmark
  - [ ] Default skip + limit
  - [ ] Bookmark (`after=`): signed; tampered or mismatched bookmarks rejected
  - [ ] ID always added as the last sort tiebreaker; mixed sort directions and empty values handled
  - [ ] Extra hint on the first sort column for fast deep pages
  - [ ] Total count only on request
- Aggregates
  - [ ] count, sum, average, min, max; group by own fields or many-to-one links
- Request limits
  - [ ] Caps on nesting depth (default 5), fields per request and page size
- [ ] Now run /cursor/rules/cleanup

### Instant REST API — Batch Writes & OpenAPI
> spec § Writes, § V1 → Instant REST API
- [ ] write/update the relevant spec
- Batch writes: several writes, all-or-nothing
  - [ ] `POST /system/batch` in one transaction
  - [ ] Later steps can use IDs created earlier in the same batch
  - [ ] Errors name the failing step
- OpenAPI docs: always in sync with the tables
  - [ ] Generate from the introspected schema; regenerate on schema refresh
- [ ] Now run /cursor/rules/cleanup

### Access — Users, Roles & Policies
> spec § Users, roles and policies
- [ ] write/update the relevant spec
- Allow-only permissions, stored as data, enforced by the server
  - [ ] `system_users`, `system_roles`, `system_policies` (+ join tables, picked when built)
  - [ ] Policy = rules per table and action; role = group of policies; users get several roles plus direct policies
  - [ ] Allow-only: everything adds up; anything not granted is blocked
  - [ ] Removing a direct grant removes only that policy; roles untouched
  - [ ] Rules: allowed fields, which rows (filter format), after-save check that undoes rule-breaking writes
  - [ ] Applied at every nesting level and on linked-table filters
  - [ ] "Not allowed" and "not found" look the same to the caller
  - [ ] Vanilla Postgres: no database roles, no row-level security
  - [ ] Policies looked up per request so removals take effect at once
- First admin account
  - [ ] Created from env settings on first start
- [ ] Now run /cursor/rules/cleanup

### Access — Login
> spec § Login
- [ ] write/update the relevant spec (incl. exact token lifetimes — open)
- Pluggable sign-in: every method returns the same verified user
  - [ ] Sign-in provider interface; evaluate Better Auth behind it
  - [ ] Email + password
  - [ ] Short-lived JWT (~15 min) holding only the user ID; no database lookup to check it
  - [ ] Refresh token stored in `system_sessions`; deleting it logs the person out
  - [ ] `/system/login`, `/system/refresh`, `/system/logout`
- Password reset: reset link sent by email
  - [ ] Reset token flow (depends on Email sending)
- [ ] Now run /cursor/rules/cleanup

### Platform
> spec § V1 → Platform
- [ ] write/update the relevant spec
- Email sending (needed for password reset)
  - [ ] SMTP or an email provider, configured through env
- CORS: browser apps on other domains can call the API
  - [ ] Allowed origins configured through env
- [ ] Now run /cursor/rules/cleanup

### Deployment
> spec § V1 → Platform → Deployment
- [ ] write/update the relevant spec
- Dockerized deployment, config through environment variables
  - [ ] Dockerfile + published image
  - [ ] Docker `HEALTHCHECK` wired to the health endpoint
  - [ ] Document every env var
- [ ] Now run /cursor/rules/cleanup

---

# Future Milestones
> spec § Future Milestones

### Instant REST API — Later
- Many-to-any relations: one field pointing to records in different tables
  - [ ] Pick the right table per row, skip missing records, keep lookups fast
  - [ ] Guard malformed IDs + test
- Nested writes: create or update linked records in one request
  - [ ] Convert nested payloads into a batch
  - [ ] Errors name the nested path (`posts.author`)
  - [ ] Tests: nested updates and deletes, nested one-to-many writes

### Database — Later
- [ ] Introspect materialized views and partitions
- [ ] Optional scheduled schema refresh
- [ ] Read replicas, multiple databases or tenants

### Access — Later
- [ ] Access tokens: long-lived per user (person or AI), revocable
- [ ] More login methods: magic links, Google, GitHub
- [ ] Enterprise login: Clerk and enterprise SSO, tokens plug into the same check
- [ ] Policy grants: expiry dates; request-and-approve flow
- [ ] Cache policy lookups if they get slow (open)

### Platform — Later
- [ ] Field settings: per-column display/validation info in `system_fields`
- [ ] Multiple schemas: expose extra Postgres schemas
- [ ] Config export: settings to files in git
- [ ] System table migrations: create and upgrade `system_` tables safely on install and upgrade
- [ ] Rate limiting per user or IP
- [ ] Cache layer: optional, Valkey by default, any Redis-compatible server

### AI/MCP Access
> spec § AI/MCP access
- [ ] write/update the relevant spec (which actions become AI tools; safeguards for destructive changes — open)
- AI is a user with kind "AI", on the same roles and policies
  - [ ] User kind "AI"
  - [ ] Dedicated MCP server that only acts as its AI user (access token in its env)
  - [ ] `/system/mcp`
- [ ] Now run /cursor/rules/cleanup

### Admin UI
> spec § Admin UI
- [ ] write/update the relevant spec
- [ ] Spreadsheet-style data grid
- [ ] Data schema management in React Flow
- [ ] Plug-and-play docs/content editing UIs
- [ ] Screens for creating and assigning policies (open)
- [ ] Now run /cursor/rules/cleanup

### Realtime
> spec § Realtime / Websockets
- [ ] write/update the relevant spec (change detection, WebSockets vs SSE, per-user filtering — open)
- [ ] Live updates pushed to clients, filtered by the user's policies
- [ ] Now run /cursor/rules/cleanup

### Workflows
> spec § Workflows
- [ ] write/update the relevant spec (timing: v1 or after — open)
- Events that kick off a chain of steps, stored as data
  - [ ] `system_flows`, `system_flow_steps`, `system_flow_runs`; routes under `/system/flows`
  - [ ] Triggers: record created/updated/deleted, schedule, webhook (`/system/hooks/<name>`), manual, another flow
  - [ ] Steps: condition, transform, read/write data, call URL, send email, run code, call AI model
  - [ ] Postgres job queue (`system_jobs`) for retries, delays and resume after restart; no Redis
  - [ ] Runs as a chosen user so its policies apply
  - [ ] Data triggers fire after a successful save
- [ ] Now run /cursor/rules/cleanup

### File Storage
> spec § Future Milestones → Built on top
- [ ] write/update the relevant spec
- [ ] Uploads to S3 or any S3-compatible storage; local disk for development
- [ ] File info kept in a `system_` table
- [ ] Now run /cursor/rules/cleanup

---

> Spec: `docs/specs/design-decisions.md` · Done: `docs/TODO-DONE.md`
