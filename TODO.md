---
AI Instructions: Always use the same short, punchy - plain English writing style you see in the doc.
---

# TODO

> Session rules: `.cursor/rules/TODO.md` · Vision & specs: `docs/architecture.md` · Done: `TODO-DONE.md`

# V1: Public Release Checklist

### Admin UI & Docs Site

> goal: Build the Admin UI. Ship a hosted docs site from `docs/`.

- [ ] Wireframe Admin UI (use AI Canvas)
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

### Local Dev Tooling (owner: Sam)

> goal: Run the whole backend on your laptop with one command. No Docker. Same tooling runs the real Docker stack in CI.

- [ ] Research PGlite as the local Postgres (Sam)
  - one binary you point at, like Convex's local backend, not a whole Docker stack
  - data persists to disk just like a real database
- [ ] Build the Docker-free local dev command on PGlite (Sam)
- [ ] Add a Docker mode to the same tooling for GitHub CI (Sam)
  - spins up the full Docker stack and runs the same checks, so local and CI behave the same
- [ ] Research a standard sample database for seeding (Sam)
  - realistic-looking data, scales to millions of rows (Microsoft's AdventureWorks, Northwind, Pagila, TPC-H, etc.)
- [ ] Seed command with a sensible default size and an option to go bigger (Sam)
- [ ] Wipe command that removes all seed data (Sam)
- [ ] Test-user command: create a test user, optionally open a browser signed in as them (Sam)
- [ ] Separate command to open the app as an existing test user, e.g. in a Chromium app window (Sam)
- [ ] Research migrations: Convex vs Drizzle vs Directus, pick the trade-offs we want (Sam)
      Definition of Done: A new dev can clone, run one command, get a seeded local backend without Docker, sign in as a test user, and CI runs the same checks on the full Docker stack.

### Email Advanced

> goal: Decide what's worth building to turn basic email into a full email service.
> Guiding principle: Don't reinvent SES, SendGrid, Postmark, Mailgun, etc. We should provide minimal services to have 1st class emailing.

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
- [ ] Swap jargon (`filename_download` -> `original_filename`, etc.)
- [ ] Pick one style for system routes (no more mixing `api-tokens` and `api_tokens`)
- [ ] Simplify nested queries (swap `deep` + underscores for a clean `include` style)
- [ ] Tidy up polymorphic selection and pagination flags (`count` / `cursor`)
- [ ] Align filter placeholders and nested write verbs with our docs
- [ ] Keep README and specs focused on our core strengths (AI + MCP, single-query engine, Postgres as source of truth)
      Definition of Done: Names and query params feel clean and consistent across the API, MCP, OpenAPI, and tests.

### Post-V1 Roadmap

> goal: Gut-check the big ideas before building — decide what gets a spec, what gets parked, and what gets cut.

- [ ] **Schema Manager Cleanup** — Split up `schema-manager.ts`
- [ ] **Column validation & cell rules**
  - rules for what a column can hold (formats, ranges, choices)
  - conditional rules based on other columns or row state
- [ ] **Rate Limiting**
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
- [ ] **Dev-to-prod workflow**
  - smooth schema migrations across environments
  - git-tracked `system_` config export/import (CLI, API, or MCP)
  - safe `system_` table upgrades across releases
- [ ] **Speed & safety guardrails**
  - per-user and per-IP rate limits
  - optional Redis/Valkey caching (weighed against keeping deploys simple)
- [ ] **Existing Postgres polish**
  - expose materialized views as read-only (just like normal views)
  - hide child partition sub-tables so only the main parent table shows up
- [ ] **Multi-data-source support**
  - plug non-Postgres backends behind the same permission gate
  - MySQL, Dolt/Doltgres (Git-style DB branching), or any JSON-speaking source
  - weigh against keeping our single-query engine fast and simple
- [ ] **Analytics & read replicas**
  - point heavy analytics or read traffic at a read-only Postgres replica without slowing down writes

Definition of Done: Every idea gets a call (build, park, or cut), and keepers get their own scoped TODO + spec.
