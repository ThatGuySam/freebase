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

### External Auth & Enterprise SSO

> goal: Trust tokens from Clerk and company SSO providers without making users sign in twice.

- [ ] Write external auth & SSO spec (`docs/auth.md`)
- [ ] Unify HTTP and WebSocket Bearer token checks behind one shared verifier
- [ ] Verify Clerk and OIDC / JWKS company SSO tokens (Okta, Auth0, Microsoft, Google Workspace) and map them via `system_identities`
      Definition of Done: External Clerk and SSO tokens work across REST and live WebSockets, map cleanly to `system_users`, and cut off immediately on token expiry or user suspension.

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
- [ ] Swap jargon (`filename_download` -> `original_filename`, `many-to-any` -> `polymorphic`) for plain English
- [ ] Pick one style for system routes (no more mixing `api-tokens` and `api_tokens`)
- [ ] Simplify nested queries (swap `deep` + underscores for a clean `include` style)
- [ ] Tidy up polymorphic selection and pagination flags (`count` / `cursor`)
- [ ] Align filter placeholders and nested write verbs with our docs
- [ ] Keep README and specs focused on our core strengths (AI + MCP, single-query engine, Postgres as source of truth)
      Definition of Done: Names and query params feel clean and consistent across the API, MCP, OpenAPI, and tests.

### Post-V1 Ideas Spike

> goal: Gut-check the big ideas before building — decide what gets a spec, what gets parked, and what gets cut.

- [ ] **Temporary access & approval flows**
  - expiring role and policy grants (`expires_at`) with automatic live WebSocket cutoff
  - lightweight access sign-offs vs Trigger + Email recipes
  - policy lookup dedup and optional caching vs keeping live revocation instant
- [ ] **Payments**
  - Stripe out of the box, easy to plug in other providers later
- [ ] **Direct webhooks**
  - fire triggers straight to Slack, Discord, or partner APIs with no middleware
  - secret-safe custom headers (`Authorization`, `X-Api-Key`)
  - simple fill-in-the-blank JSON payloads (placeholders only, no code)
- [ ] **Activity log**
  - one audit trail for reads, writes, deletes, and workflow runs
  - store in Postgres or stream to an external tool
- [ ] **Whitelabeling**
  - swap `system_` for your own app prefix via `.env` (like `acme_users`)
  - figure out what else in the API needs rebranding
- [ ] **Platform extensibility**
  - keep adding new services, system tables, and UIs dead simple
  - let users add custom columns to `system_` tables
  - lock built-in columns so nobody (even admins) can delete them
- [ ] **Dev-to-prod workflow**
  - smooth schema migrations across environments
  - git-tracked `system_` config export/import (CLI, API, or MCP)
  - safe `system_` table upgrades across releases
- [ ] **Speed & safety guardrails**
  - per-user and per-IP rate limits
  - optional Redis/Valkey caching (weighed against keeping deploys simple)
- [ ] **Advanced Postgres**
  - materialized views and partitioned tables
  - scheduled schema refresh and read replicas
  - multi-schema / multi-tenant setups (without breaking single-URL simplicity)
- [ ] **Multi-data-source support**
  - plug non-Postgres backends behind the same permission gate
  - MySQL, Dolt/Doltgres (Git-style DB branching), or any JSON-speaking source
  - weigh against keeping our single-query engine fast and simple

Definition of Done: Every idea gets a call (build, park, or cut), and keepers get their own scoped TODO + spec.
