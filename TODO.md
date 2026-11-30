# TODO

> Session rules: `.cursor/rules/TODO.md` · Vision & specs: `docs/architecture.md` · Done: `docs/TODO-DONE.md`

# V1: Public Release Checklist

### Public Release & Registry Push

> goal: Name the project publicly, connect the GitHub remote so CI runs on every push, and publish the V1 Docker image.

- [ ] Pick final public project name (currently `Backend-in-a-Box` / `@baas/*`)
- [x] Connect GitHub repository remote and verify GitHub Actions CI matrix (Postgres 14 + 17)
- [ ] Publish tagged V1 Docker image to container registry (GHCR / Docker Hub)
      Definition of Done: Public repo is live with green CI on Postgres 14 and 17, and `docker pull` runs the published V1 image cleanly.

---

# Future Milestones

### File Storage

> goal: Handle file uploads to S3-compatible storage (or local disk in dev) tracked in a `system_` table under standard policies.

- [ ] Write file storage spec. Confirm feature behavior and system table schema. Propose in chat.
- [ ] Build S3 / local-disk storage adapter and `system_files` metadata & upload/download endpoints
      Definition of Done: Authenticated users can upload and fetch files governed by `system_files` policies against S3 or local disk.

### AI / MCP Server

> goal: Let AI agents interact with the backend safely as `"ai"` users governed by the exact same roles and policies.

- MCP server
- Create an "AI User"
- Assign it roles & permissions
- Get access token for your AI
- Let it do MCP stuff

- [ ] Write AI tool selection & destructive-action safeguard spec
- [ ] Build dedicated MCP server (`/system/mcp` and standalone package) authenticating with an AI user token
      Definition of Done: An MCP client can inspect schema and read/write permitted tables strictly within its AI user's policies.
      (NOTE: if this is straightforard, cool! if we are missing anything for this to be a1st class feature, then let me know.)

### Admin UI & Docs Site

> goal: Pick our frontend stack (React vs Svelte), build the Admin UI (data grid, visual schema editor, policy screens), and ship the public docs site from `docs/`.

- [ ] Pick frontend framework (React vs Svelte) for Admin UI and docs site
- [ ] Write Admin UI spec. Use AI Canvas / SDLC as Code to wireframe it.
- [ ] Key features: - [ ] Login page - [ ] Tabular browsing - [ ] Settings panel
- [ ] Build data grid, visual schema viewer/editor, content editing views, and policy assignment screens
- [ ] Build public docs site rendering our Diataxis `docs/` Markdown + interactive OpenAPI reference
      Definition of Done: Admins can browse/edit data in a grid, manage tables/fields/relationships visually, manage users/roles/policies in the browser, and browse the hosted docs site.

### Websockets / Realtime Subscriptions

> goal: Push live row changes to subscribed clients filtered by each user's read policies.

- [ ] Write realtime change-detection and per-user filtering spec
- [ ] Stream policy-filtered live updates over WebSockets / SSE
      Definition of Done: Subscribed clients receive live creates, updates, and deletes only for rows and fields their policies allow.

### Workflows (Node.js vs Postgres Job Queue vs AWS lambda)

> goal: Trigger multi-step automations from data changes, schedules, or webhooks using a Postgres-backed queue with no Redis dependency.

- [ ] Choose workflow approach (Node.js/server vs Postgres Job Queue vs AWS lambda vs temporal/hatchet) and write spec
  - [ ] Define trigger types
  - [ ] All other details
- [ ] Build the workflow runner and `system_jobs` Postgres queue with retries, delays, and crash recovery
- [ ] Support data triggers, cron schedules, webhooks (`/system/hooks/<name>`), and steps executing under a chosen user's policies
      Definition of Done: Workflows trigger reliably after committed writes or webhooks, survive server restarts via `system_jobs`, and enforce user policies on every step.

### Extended Access & Enterprise Auth

> goal: Add revocable API tokens, social/magic-link sign-in, enterprise SSO, and expiring policy grants.

- [ ] Add revocable long-lived access tokens per user (human or AI)
- [ ] Add magic links, Google, and GitHub sign-in providers
- [ ] Add Clerk and enterprise SSO token verification
- [ ] Add expiring policy grants, approval flows, and optional policy lookup caching
      Definition of Done: External providers and revocable user tokens plug into the exact same user identity and permission check.

---

## Backlog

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

NOTE: this was written by AI. I'm not sure what it all means. "Platform extensions" was supposed to be an effor to review th code base to make sure it was architected so we could easily add new services, system tables, UIs, etc.

> goal: Store UI/validation metadata, export config to git, migrate system tables across upgrades, and add rate limiting and caching.

- [ ] Store column display and validation settings in `system_fields`
- [ ] Export and import `system_` configuration as version-controlled files
- [ ] Add safe `system_` table upgrade migrations, per-user/IP rate limiting, and optional Valkey caching
      Definition of Done: Operators can version-control config, upgrade safely across releases, and rate-limit public traffic.

### Whitelabel API

> goal: `system_tablename]` can be adjust so system can be your app name.

- [ ] tbd.
      Definition of Done: - [ ] `system_users` can be `freetalk_users`, `yourapp_users`, or whatever you want. You configure it in .env - [ ] We've review the API and determined other things we'd need to do to whitelabel and made tasks for promising items.
