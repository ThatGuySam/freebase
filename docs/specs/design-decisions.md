# Backend-in-a-Box — Design Decisions & Build Rules

> Source of truth for system architecture, tradeoffs, and roadmap (Nov 25, 2026 · Eron Powell).

## System Context (Why This Exists)

Give developers, admins, and AI agents an instant, safe backend on top of any existing Postgres 14+ database — without touching their database setup, generating code, or redeploying to change rules.

- **Open source:** Apache-2.0 (`LICENSE`). Working name `Backend-in-a-Box` (`@baas/*` until public rename).
- **Zero setup on your database:** Point at one `DATABASE_URL`. Reads live tables, views, keys, and links automatically.
- **Settings as data, not code:** Permissions, roles, and platform config live in `system_` tables. Edit them live over HTTP or UI.
- **AI-first:** Humans, scripts, and AI agents use the exact same API and permission model.
- **Spreadsheet-style admin:** Plain data grid and visual schema editor (planned).

## Containers & Request Flow

One TypeScript server talking to one Postgres 14+ database. No Redis or sidecar services required.

```text
Caller (App / Admin UI / CLI / AI)
  → HTTP Server (Express)
    → Sign-In Check (who is calling?)
    → Access Check (what rows and fields are allowed?)
    → Query or Write Engine (parameterized SQL via Kysely)
  → Postgres 14+ (`pg`)
```

Realtime, workflows, and file storage plug into the same server later through clean post-write hooks.

---

## Core Architecture Tradeoffs

Every foundational choice trades complexity for **speed**, **safety**, or **simplicity**:

- **One access gate in the server, zero Postgres RLS:**
  - _Why:_ Works with connection poolers (PgBouncer, Supabase), works identically across HTTP, batching, realtime, workflows, and AI tools, and keeps your database clean.
- **Allow-only additive permissions:**
  - _Why:_ Denied by default. Adding a role or direct policy only grants access — no hidden "deny" rules fighting each other.
- **"Not allowed" looks identical to "not found" (`404`):**
  - _Why:_ Attackers cannot probe IDs to discover whether private rows exist.
- **Live policy lookup per request:**
  - _Why:_ Revoking a role, policy, or session takes effect on the very next request. No stale permission caches.
- **One JSON filter format everywhere:**
  - _Why:_ API callers, permission rules, the admin grid, and AI tools all speak the same filter language (`_and`, `_or`, `_equals`, …). Server variables (`$CURRENT_USER`, `$NOW`) are bound safely as SQL parameters — never pasted into SQL strings.
- **Related reads in one database query:**
  - _Why:_ Eliminates N+1 query storms, preserves exact sort and row caps per link, and stays fast on wide tables.
- **Signed bookmarks with a leading-column hint:**
  - _Why:_ Deep pages stay fast (~2.5 ms vs ~149 ms on 200k rows) and callers cannot tamper with cursors.
- **One shared write path for single and batch writes:**
  - _Why:_ Single saves and multi-step `POST /system/batch` saves enforce the exact same column and permission checks. Batches commit all-or-nothing.
- **Short access tokens + database refresh sessions:**
  - _Why:_ 15-minute signed tokens verify user identity without extra token-table lookups, while deleting the session row in Postgres logs a user out right away.
- **Pooler-safe timeouts and string IDs:**
  - _Why:_ Timeouts stay scoped to the active request so pooled connections never leak state. 64-bit IDs come back as strings so browsers never round large numbers.

---

## URL Routing Rules

- **User tables at root:** `posts` → `/posts`, `/posts/:id`
- **Exposed `system_` tables under `/system` (prefix stripped, underscores kept):** `system_user_roles` → `/system/user_roles`
- **Internal `system_` tables never routed:** `system_sessions`, `system_password_resets`, `system_jobs`
- **Users cannot create or alter `system_` tables** through user routes.

| Database Table / Job | HTTP Route                                                          |
| -------------------- | ------------------------------------------------------------------- |
| `posts`              | `/posts`, `/posts/:id`                                              |
| `system_users`       | `/system/users`, `/system/users/:id`                                |
| `system_roles`       | `/system/roles`, `/system/roles/:id`                                |
| `system_policies`    | `/system/policies`, `/system/policies/:id`                          |
| `system_user_roles`  | `/system/user_roles`, `/system/user_roles/:id`                      |
| `system_sessions`    | _(internal — never exposed)_                                        |
| Health check         | `GET /system/health`                                                |
| Reload schema        | `POST /system/schema/refresh`                                       |
| Live API docs        | `GET /system/openapi.json`                                          |
| Multi-step writes    | `POST /system/batch`                                                |
| Sign-in & sessions   | `POST /system/login`, `POST /system/refresh`, `POST /system/logout` |
| Password reset       | `POST /system/password-reset/request`, `.../confirm`                |

---

## Current Implementation (✅ Built — V1)

Everything needed to run safely in production today. Full wire details live in [`rest-api-and-foundation.md`](rest-api-and-foundation.md) and [`access-and-platform.md`](access-and-platform.md).

### Foundation & Database

- **Live schema discovery:** Reads tables, views, columns, primary keys, foreign keys, and enums at startup; logs warnings when foreign keys lack an index.
- **Safe database pool:** Configurable pool size, SSL + custom CA cert, startup retries with backoff, per-request timeouts, and clean shutdown.
- **Clean errors & logs:** Request logging without secrets; database constraint errors mapped cleanly (`409` duplicate, `422` invalid data, `504` timeout).
- **Real-Postgres test suite:** 100 integration and unit tests verified against real Postgres 14 and 16+.

### Instant REST API

- **CRUD on every table:** List, read, create, update, and delete; views stay read-only; unknown columns rejected (`400`); writes return the saved row.
- **Relations:** Parent (many-to-one), child (one-to-many), and join-table (many-to-many) links fetched in one SQL query with per-link sort, filter, and limit.
- **Filtering & sorting:** Full-word operators (`_equals`, `_not_equals`, `_greater_than`, `_contains_insensitive`, `_in`, …), nested relation filters, field selection, and multi-column sorting.
- **Paging & summaries:** `offset` + `limit`, signed `after=` bookmarks, optional `meta=total_count`, and `count` / `sum` / `avg` / `min` / `max` with `groupBy`.
- **Safety caps:** Configurable limits on page size (`100` default, `1000` max), relation depth (`5`), fields per request (`100`), filter nesting, and `_in` list size.
- **Batch writes:** `POST /system/batch` runs multi-step saves in one transaction with `$ref` step output references (`steps[0].id`).
- **Live docs & reload:** `GET /system/openapi.json` and zero-downtime `POST /system/schema/refresh`.

### Access & Platform

- **Users, roles, and policies:** Stored in `system_*` tables; enforces field allowlists, row filters, after-save checks (rolling back rule-breaking writes), and write-only secret redaction.
- **First admin setup:** Created automatically on first boot from `ADMIN_EMAIL` and `ADMIN_PASSWORD`.
- **Sign-in & password reset:** Email + password login, 15-minute access tokens, rotating DB refresh tokens, instant logout, and emailed reset links (magic links deferred to Future Milestones).
- **Deploy:** Env-var CORS and email (`smtp`, `webhook`, `log`), plus a non-root multi-stage `Dockerfile` wired to `/system/health`.

---

## Planned / Future Milestones

Next step: ship V1 publicly (see [`TODO.md`](../../TODO.md)), then tackle these in order of user need:

### API & Data

- **Polymorphic links (many-to-any):** One column pointing to rows in multiple tables, guarded against malformed IDs.
- **Nested writes:** Create or update linked rows in one payload by turning nested objects into a batch and reporting exact field paths (`posts.author`).
- **Larger database setups:** Materialized views, partitioned tables, scheduled schema refresh, read replicas, and extra schemas beyond `public`.

### Access & Operations

- **Long-lived API tokens:** Revocable tokens per human or AI user.
- **More sign-in options:** Magic links, Google, GitHub, Clerk, and enterprise SSO plugging into the same verified-user handoff.
- **Policy workflow & scale:** Expiring grants, request-and-approve flows, and optional policy caching if lookup speed ever needs it.
- **Ops tooling:** Extra column settings (`system_fields`), exporting `system_` config to git, automatic `system_` upgrades across releases, rate limiting, and optional Valkey cache.

### Built on the Same Core

- **AI / MCP server (`/system/mcp`):** AI runs as a user with `kind: "ai"` under normal roles and policies, with safeguards on destructive actions.
- **Admin UI:** Fast spreadsheet grid, visual schema map, and policy management screens.
- **Realtime:** Live row updates over WebSockets or SSE, filtered per user's read rules.
- **Workflows:** Multi-step automations triggered by writes, schedules, or webhooks (`/system/hooks/<name>`), backed by `system_jobs` in Postgres (no Redis).
- **File storage:** Uploads to S3-compatible storage (or local disk in dev), tracked in `system_files` under standard policies.
