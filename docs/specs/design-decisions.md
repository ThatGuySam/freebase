# Backend-in-a-Box — Design Decisions & Build Rules

> Source of truth for architecture, rules, and roadmap (Nov 25, 2026 · Eron Powell).

## What It Is

Open-source backend in a box: point it at an existing Postgres 14+ database, get a working backend right away.

- **Apache-2.0 (`LICENSE`).** Working name `Backend-in-a-Box` until public rename.
- **Nothing to set up on your database.** One connection URL. Reads live tables, views, keys, and links on boot.
- **Config is data, not code.** Permissions, roles, and settings live in `system_` tables — edit them live over HTTP or UI.
- **AI-first.** People, scripts, and AI agents share the same routes and permission rules.
- **Spreadsheet-style admin UI** (planned).

## How Requests Flow

One Node + TypeScript server in front of one Postgres 14+ database. No Redis or sidecar services.

```text
Caller → HTTP → Sign-In → Access Check → Query or Write → Postgres
```

Realtime, workflows, and file storage plug into the same server later via post-write hooks.

---

## Core Rules

1. **One access check in the server, no Postgres RLS.** Works with poolers (PgBouncer, Supabase), works identically for future realtime/workflows/AI, and leaves your database clean.
2. **Allow-only permissions.** Denied unless granted. Adding a role or direct policy only opens access — no competing "deny" rules.
3. **"Not allowed" looks just like "not found" (`404`).** Callers can't probe IDs to check if private rows exist.
4. **Live policy lookup per request.** Revoking a role, policy, or session takes effect on the very next call.
5. **One JSON filter format everywhere.** API queries, permission rules, the admin grid, and AI tools all speak the same full-word filter language. Current-user and current-time placeholders are bound as SQL parameters — never pasted into SQL strings.
6. **Related reads in one SQL query.** Avoids N+1 query storms and keeps exact sort and row limits at every nesting level.
7. **Signed bookmarks with a leading-column hint.** Keeps deep pages fast (~2.5 ms vs ~149 ms on 200k rows) and rejects tampered cursors.
8. **One write path for single and batch writes.** Same column and policy checks everywhere; batches commit all-or-nothing.
9. **Short access tokens + DB refresh sessions.** 15-minute signed tokens avoid session lookups on every call, while deleting the session row logs a user out immediately.
10. **Pooler-safe timeouts and string IDs.** Timeouts stay scoped to the current request, and 64-bit IDs come back as strings so JS clients don't round them.

---

## URL Routing

- **User tables at root:** `posts` → `/posts`, `/posts/:id`
- **Exposed `system_` tables under `/system` (prefix stripped, underscores kept):** `system_user_roles` → `/system/user_roles`
- **Internal `system_` tables never routed:** sessions, password resets, and background jobs stay hidden
- **User routes can't create or alter `system_` tables.**

| Table or Action     | HTTP Route                                                          |
| ------------------- | ------------------------------------------------------------------- |
| `posts`             | `/posts`, `/posts/:id`                                              |
| `system_users`      | `/system/users`, `/system/users/:id`                                |
| `system_roles`      | `/system/roles`, `/system/roles/:id`                                |
| `system_policies`   | `/system/policies`, `/system/policies/:id`                          |
| `system_user_roles` | `/system/user_roles`, `/system/user_roles/:id`                      |
| `system_sessions`   | _(internal — no route)_                                             |
| Health check        | `GET /system/health`                                                |
| Schema management   | `GET /system/schema`, `/system/schema/*`                            |
| Schema refresh      | `POST /system/schema/refresh`                                       |
| Live OpenAPI        | `GET /system/openapi.json`                                          |
| Batch writes        | `POST /system/batch`                                                |
| Sign-in & sessions  | `POST /system/login`, `POST /system/refresh`, `POST /system/logout` |
| Password reset      | `POST /system/password-reset/request`, `.../confirm`                |

---

## Current Implementation (✅ Built — V1)

Full wire details live in [`rest-api-and-foundation.md`](rest-api-and-foundation.md), [`polymorphic-and-nested-writes.md`](polymorphic-and-nested-writes.md), [`schema-management.md`](schema-management.md), and [`access-and-platform.md`](access-and-platform.md).

### Foundation & Database

- **Live schema discovery:** Tables, views, columns, keys, and enums read at boot; warns on foreign keys missing an index.
- **Connection pool:** Configurable pool size, SSL + custom CA cert, boot retries, per-request timeouts, clean shutdown.
- **Errors & logs:** Secret-free request logs; clean database error mapping (`409` duplicate, `422` invalid data, `504` timeout).
- **Tested on real Postgres:** 158 unit and integration tests against Postgres 14 and 16+.

### Instant REST API

- **CRUD & nested writes:** Every table gets list, read, create, update, and delete by ID or filter (including two-key join tables), plus nested parent, child, and join-table writes in one transaction with exact nested error paths; views stay read-only; unknown fields rejected (`400`).
- **Relations:** Parent, child, join-table, and polymorphic (many-to-any) links fetched in one SQL query with per-link sort, filter, limit, per-table permissions, and malformed-ID guards.
- **Filtering & sorting:** Full-word camelCase operators, nested filters across links, field picking, and multi-column sorting.
- **Paging & summaries:** Offset paging, signed bookmarks for deep pages, optional total counts, and grouped math summaries.
- **Limits:** Configurable caps on page size, nesting depth, fields per call, filter depth, and list size.
- **Batching, docs & reload:** All-or-nothing batch writes (with step-to-step ID references and filtered deletes), caller-scoped OpenAPI docs, and zero-restart schema reload.

### Access & Platform

- **Policies in Postgres:** Field allowlists, row filters, after-save checks with rollback, and write-only secret stripping.
- **First admin:** Created automatically on first boot when configured.
- **Sign-in & reset:** Server-hashed passwords when creating or updating users, email + password login, 15-minute access tokens, rotating refresh sessions, instant logout, and emailed reset links (magic links deferred to later).
- **Deploy:** Env-var CORS and email delivery (SMTP, webhook, or console log), plus a non-root Alpine `Dockerfile` with a built-in health check.

### Schema Builder API

- **Inspect & edit over HTTP:** Admin-only `/system/schema` and `/system/schema/*` routes to inspect live schema and create, rename, edit, or drop tables, fields, and relationships — no raw SQL or restarts.
- **Safe by default:** Automatic indexes on new foreign keys and join tables, row-count confirmation brakes before dropping non-empty tables or fields, `system_*` protection, and instant REST + OpenAPI reload.

---

## Planned Next

Public V1 launch checklist and upcoming milestones live in [`TODO.md`](../../TODO.md).

After V1 ships:

- **API & data:** Materialized views, partitions, scheduled refresh, read replicas, extra schemas.
- **Access & ops:** Long-lived API tokens; magic links, Google, GitHub, Clerk, SSO; expiring grants & approvals; column display/validation settings; git config export; platform table upgrade migrations; rate limiting; optional Valkey cache.
- **Built on top:** AI / MCP server running under normal user policies; spreadsheet Admin UI + visual schema editor; policy-filtered Realtime (WebSockets/SSE); Postgres-backed Workflows (no Redis); S3 / local File Storage.
