# TODO

> Session rules: `.cursor/rules/TODO.md` · Vision & specs: `docs/specs/design-decisions.md` · Done: `docs/TODO-DONE.md`

# V1: Public Release Checklist

### Public Release & Registry Push

> goal: Name the project publicly, connect the GitHub remote so CI runs on every push, and publish the V1 Docker image.

- [ ] Pick final public project name (currently `Backend-in-a-Box` / `@baas/*`)
- [ ] Connect GitHub repository remote and verify GitHub Actions CI matrix (Postgres 14 + 17)
- [ ] Publish tagged V1 Docker image to container registry (GHCR / Docker Hub)
      Definition of Done: Public repo is live with green CI on Postgres 14 and 17, and `docker pull` runs the published V1 image cleanly.

---

# Future Milestones

### Polymorphic Relations & Nested Writes

> goal: Support fields that point to multiple tables (many-to-any) and nested create/update payloads in a single request.

- [ ] Support many-to-any relations with per-table permissions and guards against malformed IDs
- [ ] Convert nested write payloads into transactional batches and report nested error paths (`posts.author`)
      Definition of Done: Many-to-any reads and nested create/update/delete payloads pass integration tests on real Postgres.

### Advanced Database Capabilities

> goal: Support materialized views, partitions, scheduled schema refresh, and read replicas.

- [ ] Introspect materialized views and partitioned tables
- [ ] Add optional scheduled schema refresh
- [ ] Support read replicas and multi-schema / multi-tenant setups
      Definition of Done: Read-only materialized views, partitions, scheduled refreshes, and replica routing work without breaking single-URL simplicity.

### Extended Access & Enterprise Auth

> goal: Add revocable API tokens, social/magic-link sign-in, enterprise SSO, and expiring policy grants.

- [ ] Add revocable long-lived access tokens per user (human or AI)
- [ ] Add magic links, Google, and GitHub sign-in providers
- [ ] Add Clerk and enterprise SSO token verification
- [ ] Add expiring policy grants, approval flows, and optional policy lookup caching
      Definition of Done: External providers and revocable user tokens plug into the exact same `RequestActor` and policy check pipeline.

### Platform Extensions

> goal: Store UI/validation metadata, export config to git, migrate system tables across upgrades, and add rate limiting and caching.

- [ ] Store column display and validation settings in `system_fields`
- [ ] Export and import `system_` configuration as version-controlled files
- [ ] Add safe `system_` table upgrade migrations, per-user/IP rate limiting, and optional Valkey caching
      Definition of Done: Operators can version-control config, upgrade safely across releases, and rate-limit public traffic.

### AI / MCP Server

> goal: Let AI agents interact with the backend safely as `"ai"` users governed by the exact same roles and policies.

- [ ] Write AI tool selection & destructive-action safeguard spec
- [ ] Build dedicated MCP server (`/system/mcp` and standalone package) authenticating with an AI user token
      Definition of Done: An MCP client can inspect schema and read/write permitted tables strictly within its AI user's policies.

### Admin UI

> goal: Provide a fast spreadsheet-style data grid, visual React Flow schema editor, and policy management UI.

- [ ] Write Admin UI spec
- [ ] Build React data grid, React Flow schema viewer/editor, content editing views, and policy assignment screens
      Definition of Done: Admins can browse/edit data in a grid, inspect relations visually, and manage users/roles/policies in the browser.

### Realtime Subscriptions

> goal: Push live row changes to subscribed clients filtered by each user's read policies.

- [ ] Write realtime change-detection and per-user filtering spec
- [ ] Stream policy-filtered live updates over WebSockets / SSE
      Definition of Done: Subscribed clients receive live creates, updates, and deletes only for rows and fields their policies allow.

### Workflows & Postgres Job Queue

> goal: Trigger multi-step automations from data changes, schedules, or webhooks using a Postgres-backed queue with no Redis dependency.

- [ ] Write workflows spec
- [ ] Build `system_flows`, `system_flow_steps`, `system_flow_runs`, and `system_jobs` queue with retries, delays, and crash recovery
- [ ] Support data triggers, cron schedules, webhooks (`/system/hooks/<name>`), and steps executing under a chosen user's policies
      Definition of Done: Workflows trigger reliably after committed writes or webhooks, survive server restarts via `system_jobs`, and enforce user policies on every step.

### File Storage

> goal: Handle file uploads to S3-compatible storage (or local disk in dev) tracked in a `system_` table under standard policies.

- [ ] Write file storage spec
- [ ] Build S3 / local-disk storage adapter and `system_files` metadata & upload/download endpoints
      Definition of Done: Authenticated users can upload and fetch files governed by `system_files` policies against S3 or local disk.
