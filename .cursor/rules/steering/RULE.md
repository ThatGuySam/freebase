---
description: "Steering file: ambient architectural context every agent loads. Trust this and ADRs; don't re-derive decisions."
alwaysApply: true
---

# Backend-in-a-Box steering context

Durable ground truth loaded into every agent's context. Full detail lives in `docs/specs/design-decisions.md`. When an architectural decision changes, update this file (or add an ADR under `docs/architecture/adr/`) — do NOT let truth drift across docs.

## What it is

Fully open-source backend in a box: point it at an existing Postgres, get an instant backend. AI-first (everything manageable through API/CLI), config stored as data, spreadsheet-style admin UI. Modular & extensible.

## Stack

- **Server:** TypeScript on Node; SQL built on the fly by Kysely from the introspected table structure
- **Database:** Postgres 14+ only; `pg` driver; one `DATABASE_URL`
- **Admin UI:** React (grid, React Flow schema editor, plug-and-play content editing)
- **Deploy:** Docker image, env-var config

## Foundational decisions (locked unless an ADR overrides)

1. **One access check for every request** before the query or write engine. Realtime, workflows and file storage plug into the same server later.
2. **Nothing to set up on the user's database.** We read the live schema. The DB user needs create rights only for `system_` tables.
3. **Platform tables are `system_*` in the same schema.** Users can't create `system_` tables.
4. **Config is data, not code.** Policies, flows, settings, field info live in `system_` tables.
5. **Permissions allow-only.** Policy = rules per table + action; role = group of policies; users get several roles plus direct policies. Rules = allowed fields + row filter + after-save check. Enforced by the server at every nesting level. No database roles, no RLS.
6. **"Not allowed" and "not found" look the same** to the caller.
7. **One filter format everywhere** — JSON (`_and`, `_or`, `_equals`, …) for API, permissions, AI tools and the grid. Variables like `$CURRENT_USER` are server-filled and never pasted into SQL.
8. **Nested reads are a single query** of nested subqueries, with per-link sort/limit and guaranteed order.
9. **One core write function**; batches and nested writes reuse it. Batches are all-or-nothing.
10. **Pluggable sign-in, uniform after.** Every method returns the same verified user. Short JWT (~15 min, user ID only) + DB-stored refresh token. Policies looked up per request.
11. **AI is a user** with kind "AI", on the same roles and policies. The MCP server only acts as its AI user.
12. **Pooler-safe.** No reliance on session settings (PgBouncer, Supabase pooler).
13. **No Redis required.** Job queue lives in Postgres; Valkey cache is optional and late.

## Naming canon

- User tables at the root: `posts` → `/posts`
- Platform tables and actions under `/system`, `system_` prefix stripped, underscores kept: `system_user_roles` → `/system/user_roles`
- Platform actions: `/system/login`, `/system/refresh`, `/system/logout`, `/system/batch`, `/system/schema/refresh`, `/system/mcp`
- Internal tables with no route: `system_sessions`, `system_jobs`
- Exact system tables per feature are picked when that feature is built

## Landmines

- **Large IDs** must be serialized as strings or they get rounded in JS clients.
- **Bookmark pagination** must append the ID as the last sort tiebreaker, handle mixed directions and nulls, and be signed; tampered or mismatched bookmarks are rejected.
- **Deep pages** need the first-sort-column hint (2.5 ms vs 149 ms in the prototype).
- **Untested in the prototype:** malformed IDs in many-to-any links, nested updates and deletes, nested one-to-many writes, concurrent writers.
- **Spec conflict:** magic links are listed as v1 under Login but as a future milestone elsewhere. Resolve before building login.
- **Prototype baseline:** 47 checks passed on PGlite with Kysely 0.27.6.

## Open decisions

- Project name and license
- Exact token lifetimes; caching policy lookups if slow
- Which actions become AI tools; safeguards for destructive changes
- Realtime: change detection, WebSockets vs SSE, per-user filtering
- Workflows timing (v1 or after)
- Admin screens for creating and assigning policies
