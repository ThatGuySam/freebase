# Changelog

## 2026-11-30

### AI / MCP Server & Revocable API Tokens

- **Revocable API tokens (`system_api_tokens`):** Mint revocable `baas_...` tokens for AI agents or human scripts at `POST /system/api-tokens` — raw token shown once, only its hash stored in Postgres, throttled `last_used_at` tracking for lock-free concurrency, and instant cutoff when revoked or suspended.
- **Built-in & local MCP server (`/system/mcp` & `packages/mcp`):** Connect Cursor, Claude Desktop, or custom agents over HTTP (`POST /system/mcp`) or local stdio (`@baas/mcp`) authenticated strictly as `"ai"` users under the exact same roles and policies as the rest of your app.
- **Policy-scoped tools & delete brakes:** Dynamically hides unpermitted tables, columns, and admin schema tools from the AI agent, requires explicit `confirmDelete: true` on single, filtered, batch, and nested deletes, and expands the suite to **197 passing tests**.

### File Storage

- **Files tracked as real rows (`system_files`):** Upload files to local disk (in dev) or any S3-compatible bucket (AWS S3, R2, MinIO, Tigris) while tracking every file's name, title, type, byte size, checksum, uploader, and custom JSON metadata in Postgres.
- **Same permission rules as the rest of your data:** Private files return `404` to unauthorized callers, public files work through the `"public"` role, per-role file size or file type rules roll back cleanly without leaving stray files behind, and user tables can link straight to `system_files` (like `avatar_id`).
- **Safe streaming, browser docs & slim Docker image:** Configurable upload ceiling (`STORAGE_MAX_FILE_BYTES`), byte-range streaming (`206`) and `ETag` caching (`304`), safe download headers on HTML/SVG uploads, automatic disk/S3 cleanup across direct, batch, and nested deletes, a Bearer token bar in `GET /system/docs` so browser docs reload caller-scoped routes live, a slimmed production Docker image (packaging only Scalar's standalone browser bundle), and **180 passing tests**.

## 2026-11-29

### Conversational Documentation & Live API Reference

- **Unified plain-English guides (`docs/`):** Replaced `docs/specs/` with 7 task-focused guides — [`quickstart.md`](quickstart.md), [`architecture.md`](architecture.md), [`tables-and-links.md`](tables-and-links.md), [`reading-data.md`](reading-data.md), [`writing-data.md`](writing-data.md), [`auth-and-permissions.md`](auth-and-permissions.md), and [`deploying.md`](deploying.md) — with copy-pasteable `curl` workflows and zero duplicated reference tables.
- **Auto-generated reference & interactive docs:** Added [`reference.md`](reference.md) and live `GET /system/docs` interactive Scalar API explorer synced directly to the server's caller-scoped OpenAPI 3.1 spec.

### Polymorphic Relations & Nested Writes

- **Many-to-any polymorphic links:** One link field can now point to rows across multiple tables in a single SQL query — enforcing each target table's read rules and column masking, and safely returning `null` instead of crashing when dirty rows hold malformed IDs.
- **All-or-nothing nested writes:** Create, update, link, unlink, and delete parent, child, and join-table records inside a single request (or batch step) — rolling back cleanly and reporting the exact failing path (like `posts.author` or `organizations.authors[0].posts[1]`) when anything goes wrong.
- **Hardened & verified on real Postgres:** Locked parent rows before running nested updates, enforced join-table rules and cross-parent child ownership checks, synced polymorphic rules across column renames/deletes, and expanded the suite to **158 passing tests** (including concurrent nested writes).

## 2026-11-26

### Schema Builder API

- **Inspect and manage tables over HTTP:** Admins, scripts, and AI tools can read the full live schema and create, rename, or drop user tables — no raw SQL, no restarts.
- **Add, edit, and drop fields:** Manage text, number, boolean, UUID, date/timestamp, JSON, and enum columns — plus defaults, nullability, unique rules, and indexes — in one transaction.
- **Wire relationships in one step:** Create parent-child foreign keys (adding the link column automatically when missing) or many-to-many join tables, with automatic indexes so joins stay fast.
- **Safety brakes & live sync:** Protects platform tables and views, stops non-empty table or column drops with the live row count unless confirmed, serializes concurrent schema edits safely, keeps table policies in sync across renames/deletes, reloads REST routes and OpenAPI docs right away, and expands real-Postgres coverage to **144 passing tests**.

### Final Production Cleanup

- **Caller-scoped API docs:** Filtered live OpenAPI docs to each caller's permissions so people and tools only see tables, actions, and fields they are allowed to use.
- **Plain passwords when managing users:** Admins and CLI tools can pass a plain password when creating or updating users — the server hashes it, strips it from every response, and logs out active sessions when a password changes or an account is suspended.
- **Filter-based deletes:** Added filtered deletes on table routes and inside batch writes so callers can safely remove matching rows and join-table links.
- **Closed multi-policy permission leaks:** Enforced per-rule field masking across write responses, filters, sorting, cursor bookmarks, and summaries, and required before-save and after-save rules to pass under the same policy rule on updates.
- **Protected platform tables from wildcards:** Blocked wildcard table policies from opening platform user/role/policy tables unless an admin names them directly.
- **Hardened login, secrets, and cursors:** Capped password size before hashing to prevent CPU spikes, blocked example placeholder secrets and short secrets in production, kept reset links out of memory outside dev log mode, and guarded cursor bookmarks on keyless views and hidden IDs.
- **Test & CI coverage:** Expanded the automated suite to **121 passing tests**, added `LICENSE` to the Docker image, and added formatting and Docker build checks to CI.

### Plain-English Docs & Specs

- Rewrote `README.md` and `docs/` in plain, direct English.

### Filter Operator Naming

- Switched all filter operators to full-word camelCase names (like `_equals`, `_notEquals`, and `_lessThanOrEquals`) instead of cryptic abbreviations across the parser, server, policies, tests, and specs.

### Security & Production Hardening

- **No pool deadlocks under load:** Shared one database transaction across access checks and nested queries per request so heavy traffic never starves the connection pool.
- **Strict secret stripping:** Blocked password hashes and write-only secrets from ever appearing in reads, linked records, filters, sorts, summaries, write responses, post-write hooks, or API docs.
- **Tighter field and join-table permissions:** Scoped field access strictly to the rows each policy rule matches — on both reads and writes — and enforced read rules on join tables in many-to-many queries.
- **Safer edge cases:** Anonymous calls fail closed on current-user filters; malformed IDs return `404` instead of leaking column types; production startup rejects default signing secrets; added safety caps on filter depth and list size; enforced case-insensitive unique user emails; auto-loaded `.env` on startup.
- **Test coverage:** Expanded real-Postgres test suite to **100 passing tests** across 9 test suites.

### V1 Core Backend Complete

- **Server foundation:** Built the request pipeline (CORS → sign-in → request log → access check → query or write → clean error JSON), database health check, clear constraint errors (`409` duplicate, `422` invalid data, `504` timeout), and post-write hooks for future features.
- **Database & live schema discovery:** Connected to Postgres 14+ with SSL, startup retries, pooler-safe request timeouts, string-formatted 64-bit IDs, automatic table/view/key/relation discovery, missing foreign-key index warnings, and zero-restart schema reload.
- **Instant REST API:**
  - Dynamic CRUD routes for user tables and exposed platform tables (views read-only; internal tables hidden).
  - Parameterized JSON filtering across columns, linked tables, and current user or time values.
  - Single-query related reads (parent, child, and join tables) with per-link sort, filter, and limit — tested on wide 60+ column tables.
  - Offset paging, optional total counts, and tamper-proof signed bookmarks for fast deep paging.
  - Grouped math summaries, all-or-nothing batch writes with step-to-step ID references, and live OpenAPI 3.1 docs.
- **Access control, sign-in & Docker:**
  - Platform tables for users, roles, and policies, plus automatic first-admin setup on initial boot.
  - Live per-request allow-only permissions (field allowlists, row filters, after-save checks with rollback, and `404` privacy on unauthorized rows).
  - Email and password login, 15-minute access tokens, revocable refresh sessions, password reset emails, and multi-stage Alpine `Dockerfile`.

## 2026-11-25

### Project Setup & Initial Specs

- Added Apache-2.0 `LICENSE` and captured core architecture rules in `docs/architecture.md` (deferring magic links to Future Milestones).
- Wrote initial `README.md` and feature documentation under `docs/`.
- Set up `pnpm` workspace, strict TypeScript, linting, formatting, GitHub Actions CI (Postgres 14 + 17), filter package, and real-Postgres test runner.
