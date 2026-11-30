# TODO

> Session rules: `.cursor/rules/TODO.md` · Vision & specs: `docs/architecture.md` · Done: `docs/TODO-DONE.md`

# V1: Public Release Checklist

### Workflows (Node.js vs Postgres Job Queue vs AWS lambda)

> goal: Trigger multi-step automations from data changes, schedules, or webhooks using a Postgres-backed queue with no Redis dependency.

- [ ] Choose workflow approach (Node.js/server vs Postgres Job Queue vs AWS lambda vs temporal/hatchet) and write spec
  - [ ] Define trigger types
  - [ ] All other details
- [ ] Build the workflow runner and `system_jobs` Postgres queue with retries, delays, and crash recovery
- [ ] Support data triggers, cron schedules, webhooks (`/system/hooks/<name>`), and steps executing under a chosen user's policies
      Definition of Done: Workflows trigger reliably after committed writes or webhooks, survive server restarts via `system_jobs`, and enforce user policies on every step.

### Schema Metadata Tables (`system_columns` & `system_relations`)

> goal: Extend our synced schema metadata layer beyond `system_tables` so Postgres stays the source of truth for structure while platform and Admin UI settings live in `system_*` rows.

- [ ] Add auto-synced `system_columns` table mirroring Postgres columns for Admin UI display, formatting, and column-level settings
- [ ] Expand `system_relations` (currently polymorphic-only) to mirror all discovered foreign-key and join-table relationships with display/UI settings
      Definition of Done: Boot, Schema Builder edits, and `/system/schema/refresh` keep `system_tables`, `system_columns`, and `system_relations` synced with Postgres with zero drift, and `GET /system/schema` surfaces their settings.

### Admin UI & Docs Site

> goal: Pick our frontend stack (React vs Svelte), build the Admin UI (data grid, visual schema editor, policy screens), and ship the public docs site from `docs/`.

- [ ] Pick frontend framework (React vs Svelte) for Admin UI and docs site
- [ ] Write Admin UI spec. Use AI Canvas / SDLC as Code to wireframe it.
- [ ] Key features:
  - [ ] Login page
  - [ ] Tabular date items browsing & managing
  - [ ] Files
  - [ ] Users
  - [ ] Settings
  - [ ] etc.
- [ ] data ERD grid
- [ ] visual schema viewer/editor & content browsing + editing views
- [ ] policy assignment screens
- [ ] Build public docs site rendering our Diataxis `docs/` Markdown + interactive OpenAPI reference
      Definition of Done: Admins can browse/edit data in a grid, manage tables/fields/relationships visually, manage users/roles/policies in the browser, and browse the hosted docs site.

### Extended Access & Enterprise Auth

> goal: Add social/magic-link sign-in, enterprise SSO, and expiring policy grants.

- [ ] Add magic links, Google, and GitHub sign-in providers
- [ ] Add Clerk and enterprise SSO token verification
- [ ] Add expiring policy grants, approval flows, and optional policy lookup caching
      Definition of Done: External providers and revocable user tokens plug into the exact same user identity and permission check.

### Public Release & Registry Push

> goal: Name the project publicly, connect the GitHub remote so CI runs on every push, and publish the V1 Docker image.

- [ ] Pick final public project name and align all prefixes to match (currently `Backend-in-a-Box`, `@baas/*`, `baas_` API tokens, `baas-mcp` CLI, `BAAS_URL` / `BAAS_API_TOKEN`)
- [x] Connect GitHub repository remote and verify GitHub Actions CI matrix (Postgres 14 + 17)
- [ ] Publish tagged V1 Docker image to container registry (GHCR / Docker Hub)
      Definition of Done: Public repo is live with green CI on Postgres 14 and 17, and `docker pull` runs the published V1 image cleanly.

---

## Backlog

### Painless Payments

> goal: (Near) One-click payment integration: supports Stripe & others.

- [ ] tbd
      Done When: We have sensible defaults for payments, Stripe as the default payment platform, and a clear & easy way to support other platforms.

### Advanced Database Capabilities

NOTE: Sounds interesting, but this was a speculative AI-added feature. DO NOT build until thorough human discussion on what the goal is here.

> goal: Support materialized views, partitions, scheduled schema refresh, and read replicas.

- [ ] Introspect materialized views and partitioned tables
- [ ] Add optional scheduled schema refresh
- [ ] Support read replicas and multi-schema / multi-tenant setups
      Definition of Done: Read-only materialized views, partitions, scheduled refreshes, and replica routing work without breaking single-URL simplicity.

### Activity Log

> goal: Storage (internal or external, tbd) table for all events/activity in the system: create, read, update, detete, workflows/actions, etc.

- [ ] tbd

### Platform Extensions

NOTE: this was written by AI. I'm not sure what it all means. "Platform extensions" was supposed to be an effort to review th code base to make sure it was architected so we could easily add new services, system tables, UIs, etc.

> goal: Export config to git, migrate system tables across upgrades, and add rate limiting and caching.

- [ ] Redis/Valkey for caching performance improvements
- [ ] Export and import `system_` configuration as version-controlled files
- [ ] Ability to add columns to system tables.
- [ ] Add safe `system_` table upgrade migrations, per-user/IP rate limiting, and optional Valkey caching
      Definition of Done: Operators can version-control config, upgrade safely across releases, and rate-limit public traffic.

### Whitelabel API

> goal: `system_tablename]` can be adjust so system can be your app name.

- [ ] tbd.
      Definition of Done: - [ ] `system_users` can be `freetalk_users`, `yourapp_users`, or whatever you want. You configure it in .env - [ ] We've review the API and determined other things we'd need to do to whitelabel and made tasks for promising items.

### API & Naming Cleanup

> goal: Tidy up awkward column, route, and query names — and keep our positioning and future specs centered on our core strengths.

- [ ] **Rename `fields` → `columns` platform-wide:** Align on `columns` everywhere (Schema Builder routes, policy rules, query params, MCP tools, docs, and tests) so our naming matches Postgres 1-to-1 alongside `system_tables` and `system_columns`.
- [ ] **Rename `system_files.filename_download` → `original_filename`:** Update the column, upload/patch handlers, docs, and tests.
- [ ] **Rename `many-to-any` → `polymorphic`:** Update the relationship kind across the schema builder, query/write engines, OpenAPI, MCP tools, docs, and tests.
- [ ] **Unify `/system/api-tokens` and `/system/api_tokens`:** Pick one consistent path (e.g., `POST /system/api_tokens` or `POST /system/api_tokens/mint`, matching `POST /system/files/upload`) instead of mixing hyphens and underscores.
- [ ] **Replace `deep` nested query syntax:** Drop `deep` and its underscore keys (`_sort`, `_limit`, `_filter`) so nested queries match top-level params. Pick one option and implement:
  - Option A — Rename to `include` (or `relations`) with plain keys: `include={"comments":{"sort":"-created_at","limit":3,"filter":{...}}}`
  - Option B — Put nested `fields`, `sort`, `limit`, and `filter` together inside one `include` JSON object instead of splitting across `fields` + `deep`.
- [ ] **Clean up polymorphic field selection:** Decide alongside `include` whether to replace `subject:posts.title` with bracket paths (`subject[posts].title`) or a target map inside `include` (`include={"subject":{"on":{"posts":["id","title"],"projects":["id","name"]}}}`).
- [ ] **Simplify `meta=total_count,cursor` flags:** Decide whether to switch to plain flags like `?count=true` and `?cursor=true` (or always return `next_cursor` on list queries and only opt into `?count=true` since counts cost extra work).
- [ ] **Review filter placeholders:** Keep our full-word camelCase filter operators (`_equals`, `_lessThanOrEquals`, etc.) as-is; decide whether `$CURRENT_USER` should become `$ACTOR_ID` or `$USER_ID` since both `"human"` and `"ai"` accounts use it.
- [ ] **Reconcile nested write verbs:** Decide whether to keep both nested-write syntaxes (array shorthand with `_delete`/`_disconnect` and explicit action objects) and whether to rename `connect`/`disconnect` to `link`/`unlink` to match our docs.
- [ ] **Lead with our core differentiators in `README.md` and docs:** Keep our strongest bets front and center — AI-native `"ai"` users with live policy-scoped MCP tools and delete brakes, a single-process pooler-safe Postgres engine (one-query nested reads, SQL-level per-rule masking, signed cursors, `$ref` batches), and Postgres as the single source of truth with caller-scoped OpenAPI docs.
- [ ] **Review future milestone specs for design originality:** Before writing specs for Workflows, Admin UI, and Activity Log, design them around our own core strengths (AI-inspectable workflows running as `"ai"` actors, spreadsheet grid speaking our filter format + signed cursors, and Postgres as the physical source of truth backed by synced `system_tables`/`system_columns`/`system_relations` metadata).
      Definition of Done: Column, route, relationship, and query parameter names are consistent across the server, OpenAPI spec, MCP tools, docs, and tests, with `pnpm build`, `pnpm test`, and `pnpm docs:check` green.
