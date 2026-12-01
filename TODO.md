# TODO

> Session rules: `.cursor/rules/TODO.md` · Vision & specs: `docs/architecture.md` · Done: `TODO-DONE.md`

# V1: Public Release Checklist

### Schema Metadata Tables (`system_columns` & `system_relations`)

> goal: Keep Postgres as the source of truth for structure, while platform and Admin UI settings live as synced `system_*` rows.

- [ ] Add auto-synced `system_columns` table
  - [ ] mirrors Postgres columns
  - [ ] stores formatting, validation, and column-level settings
- [ ] Expand `system_relations` beyond polymorphic links
  - [ ] mirrors every discovered foreign key and join table
  - [ ] stores display and Admin UI settings per link
        Definition of Done: Boot, Schema Builder edits, and `/system/schema/refresh` keep `system_tables`, `system_columns`, and `system_relations` in lockstep with Postgres, and `GET /system/schema` surfaces their settings.

### Admin UI & Docs Site

> goal: Pick a frontend stack, build the Admin UI, and ship a hosted docs site from `docs/`.

- [ ] Pick frontend framework (React vs Svelte vs Web Components)
- [ ] Write Admin UI spec (use AI Canvas / SDLC as Code to wireframe)
- [ ] Build core Admin UI screens
  - [ ] Login
  - [ ] Content — table-style data browsing & editing
  - [ ] File management
  - [ ] Users
  - [ ] Roles & policies
  - [ ] System settings
  - [ ] Data Schema / ERD Canvas — visual schema editor + data browsing
- [ ] Build public docs site (our `docs/` Markdown + live OpenAPI explorer)
      Definition of Done: Admins can browse/edit data, manage tables and links visually, manage users/roles/policies in the browser, and read the hosted docs site.

### Extended Access & Enterprise Auth

> goal: Support social/magic-link login, company SSO, and temporary access grants.

- [ ] Add magic links, Google, and GitHub sign-in
- [ ] Add Clerk and enterprise SSO token verification
- [ ] Add expiring policy grants, approval flows, and optional policy caching
      Definition of Done: External login providers and revocable tokens run through the exact same user identity and permission check.

### Public Release & Registry Push

> goal: Pick a real public name, wire up GitHub CI, and ship the V1 Docker image.

- [ ] Pick final public name and align every prefix
  - [ ] replace `Backend-in-a-Box`, `@baas/*`, `baas_` tokens, `baas-mcp`, and `BAAS_*` env vars
- [x] Connect GitHub remote and verify CI on Postgres 14 + 17
- [ ] Publish tagged V1 Docker image (GHCR / Docker Hub)
      Definition of Done: Public repo is live with green CI on Postgres 14 and 17, and `docker pull` runs V1 cleanly.

--- ## Backlog ## ---

### Email Advanced

> goal: Decide what's worth building to turn basic email into a full email service.

- [ ] Reusable templates
  - [ ] fill-in-the-blank vs full logic, stored in Postgres
  - [ ] let admins customize auth emails without breaking reset links
- [ ] More providers & config
  - [ ] SES, SendGrid, Postmark, Mailgun, etc.
  - [ ] harden custom `webhook` forwarding
  - [ ] code + `.env` vs `system_` table so admins can configure providers in the UI
- [ ] Bounce & spam webhooks
  - [ ] auto-block bad addresses
  - [ ] decide if bounces should fire Triggers
- [ ] Anti-spam & rate limits
  - [ ] send caps and bot guardrails (approved templates, domains, or existing users only)
  - [ ] plug into platform-wide rate limiting
- [ ] Nice-to-haves
  - [ ] custom `from`/`replyTo`, CC/BCC, `system_files` attachments, idempotency keys
        Definition of Done: Clear call on what to build next and what to skip.

### API & Naming Cleanup

> goal: Clean up awkward names so the API reads like plain English and matches Postgres 1-to-1.

- [ ] Rename "fields" to "columns" everywhere to match Postgres
- [ ] Swap jargon (`filename_download`, `many-to-any`) for plain English
- [ ] Pick one style for system routes (no more mixing `api-tokens` and `api_tokens`)
- [ ] Simplify nested queries (swap `deep` + underscores for a clean `include` style)
- [ ] Tidy up polymorphic selection and pagination flags (`count` / `cursor`)
- [ ] Align filter placeholders and nested write verbs with our docs
- [ ] Keep README and specs focused on our core strengths (AI + MCP, single-query engine, Postgres as source of truth)
      Definition of Done: Names and query params feel clean and consistent across the API, MCP, OpenAPI, and tests.

### Post-V1 Ideas Spike

> goal: Gut-check the big ideas before building — decide what gets a spec, what gets parked, and what gets cut.

- [ ] **Painless payments** — Stripe out of the box, with room for other providers later
- [ ] **Direct third-party webhooks** — hit Slack, Discord, or partner APIs straight from triggers with no middleware
  - secret-safe custom headers (`Authorization`, `X-Api-Key`)
  - simple fill-in-the-blank JSON templates (placeholders only, no code)
- [ ] **Activity log** — one audit trail for reads, writes, deletes, and workflow runs
  - stream to Postgres or an external tool
- [ ] **Whitelabeling** — swap the `system_` prefix via `.env` (like `yourapp_users`)
  - check what else in the API needs rebranding
- [ ] **Platform extensibility** — keep adding new services, system tables, and UIs dead simple
  - let users add custom columns to `system_` tables while locking built-in columns from deletion (even for admins)
- [ ] **Dev-to-prod workflow** — smooth schema migrations and safe `system_` upgrades across releases
  - git-tracked `system_` config export/import (CLI, API, or MCP)
- [ ] **Speed & safety guardrails** — per-user/IP rate limits and optional Redis/Valkey caching
  - weigh against keeping deploys dead simple
- [ ] **Advanced Postgres** — gut-check materialized views, partitioned tables, scheduled refresh, read replicas, and multi-schema/multi-tenant
  - don't break single-URL simplicity
- [ ] **Multi-data-source support** — plug in backends beyond Postgres behind the same permission gate
  - MySQL, Dolt/Doltgres (for Git-style DB branching), or any JSON-speaking source
  - weigh against keeping our single-query engine fast and simple
    Definition of Done: Every idea has a call (build, park, or cut), and keepers get their own scoped TODO + spec.
