# TODO

> Session rules: `.cursor/rules/TODO.md` · Vision & specs: `docs/architecture.md` · Done: `docs/TODO-DONE.md`

# V1: Public Release Checklist

### Workflows & Triggers

> goal: Catch data changes, auth events, schedules, and custom automation endpoints in Postgres, and hand off workflow steps to external tools (Lambda, Hatchet, etc.) under the right user or bot permissions.

- [x] Pick workflow approach: reliable triggers and events in Postgres, offload workflow execution to external tools (local file-based workflows optional later)
- [x] Write triggers & events spec (`docs/triggers.md`)
  - [x] Trigger types (data changes, auth events, cron schedules, and access-scoped sync/async automation endpoints)
  - [x] Outbound event contract, short-lived user/bot tokens, and infinite loop protection
- [x] Write simple "Hello World" setup guides for AWS Lambda and Hatchet, plus a note on archiving old jobs via cron
- [x] Build trigger management, Postgres delivery queue with retries and crash recovery, and failed-job replay
- [x] Wire up data, auth, schedule, and automation endpoint triggers with live permission filtering and loop protection
- [ ] Test it in sandbox
      Definition of Done: Events, schedules, and automation endpoints reliably kick off external tools across server restarts, enforce user/bot policies on every run, and ship with Hello World guides for AWS Lambda and Hatchet.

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

--- ## Backlog ## ---

### Schema Migrations

> goal: Amazing Dev to Prod workflow. Ai can do the entire dev to prod.

- [ ] TBD
      Definition of Done: Very clear and painless dev to prod system. AI can handle the entire process.

### Email Service (Spike)

> goal: Turn our basic password-reset mailer into a production-ready email service that apps, bots, and workflows can rely on.

- [ ] Spike & spec what we need for production-ready email:
  - [ ] Send endpoint: (`POST /system/email/send` + MCP tool) so authorized apps, bots, and workflows can send emails. Access-scoped
  - [ ] Queued delivery, automatic retries, and sent/failed logs instead of fire-and-forget
  - [ ] Simple email templates with variables (including customizable password-reset and auth emails)
  - [ ] Clean setup for modern providers alongside SMTP (Resend, SES, Postmark) + bounce/complaint webhooks
  - [ ] Rate limits and recipient safety rails so a compromised token or bot loop can't spam people
        Done When: We have a spec and production-ready email sending, retries, templates, and safety limits.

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

> goal: Clean up awkward column, route, and query names so the API reads naturally and matches Postgres 1-to-1.

- [ ] Rename fields to columns across the platform to match Postgres
- [ ] Rename confusing file and relationship names (like `filename_download` and `many-to-any`) to plain English
- [ ] Unify mixed hyphen and underscore system routes (like `api-tokens` vs `api_tokens`)
- [ ] Simplify nested query syntax (replace `deep` and underscore keys with a cleaner `include` style)
- [ ] Clean up polymorphic field selection and pagination flags (`count` / `cursor`)
- [ ] Review filter placeholders and nested write verbs so naming matches our docs
- [ ] Keep README and future specs centered on our core strengths (AI users + MCP, single-query Postgres engine, Postgres as source of truth)
      Definition of Done: Naming and query params are clean and consistent across the API, MCP tools, OpenAPI docs, and tests.
