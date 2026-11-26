# Changelog

## 2026-11-26

### Final Production Cleanup

- **Caller-scoped OpenAPI docs:** Filtered `GET /system/openapi.json` to each caller's permissions so callers only see tables, actions, and fields they are allowed to use.
- **Server-hashed `password` on `/system/users`:** Added a write-only `password` field (`8–256` bytes) when creating or updating users — hashed on the server, never returned on reads, and logs out active sessions when a password changes or an account is suspended.
- **Filter-based deletes:** Added `DELETE /:table?filter=...` and `filter` support on `POST /system/batch` delete steps (including `$ref` step values) so callers can safely remove matching rows and join-table links.
- **Closed multi-policy permission leaks:** Enforced per-rule field masking across write responses, filters, sorts, cursor bookmarks, and summaries, and required before-save and after-save rules to match under the same policy rule on updates.
- **Protected platform tables from wildcards:** Blocked `table: "*"` policies from granting access to `system_*` tables unless named explicitly.
- **Hardened auth, secrets & cursors:** Capped password size before hashing to prevent CPU spikes, rejected `.env.example` placeholder secrets and short secrets in production, kept reset links out of memory outside dev log mode, and guarded cursor bookmarks on keyless views and hidden primary keys.
- **Test & CI coverage:** Expanded real-Postgres and unit suite to **121 passing tests**, added `LICENSE` to the Docker image, and added formatting + Docker build checks to CI.

### Plain-English Docs & Specs

- Rewrote `README.md` and `docs/` in plain, direct English.

### Filter Operator Naming

- Switched all filter operators to clear, full-word names (`_equals`, `_not_equals`, `_less_than`, `_less_than_or_equals`, `_greater_than`, `_greater_than_or_equals`, `_in`, `_not_in`, `_is_null`, `_is_not_null`, `_contains`, `_not_contains`, `_contains_insensitive`, `_starts_with`, `_ends_with`) across the filter parser, server, live OpenAPI docs, policies, and specs.

### Security & Production Hardening

- **No pool deadlocks under load:** Shared the active database transaction across access checks and nested queries so heavy traffic never starves the connection pool.
- **Strict secret stripping:** Blocked `password_hash` and write-only secrets from ever appearing in reads, linked records, filters, sorts, summaries, write responses, post-write hooks, or OpenAPI schemas.
- **Tighter field and join-table permissions:** Scoped field access strictly to the rows each policy rule matches — on both reads and writes — and enforced read rules on join tables in many-to-many queries.
- **Safer edge cases:** Anonymous requests fail closed on `$CURRENT_USER` filters; malformed IDs return `404` instead of leaking column types; production startup rejects weak default secrets (`JWT_SECRET`, `CURSOR_SECRET`); added safety caps on filter depth and `_in` list size; enforced case-insensitive unique user emails; auto-loaded `.env` on CLI startup.
- **Test coverage:** Expanded real-Postgres test suite to **100 passing tests** across 9 test suites.

### V1 Core Backend Complete

- **Server foundation:** Built request pipeline (CORS → sign-in → request log → access check → query/write → clean error JSON), `/system/health`, friendly database constraint errors (`409` duplicate, `422` invalid data, `504` timeout), and post-write hooks for future features.
- **Database & live schema discovery:** Connected to Postgres 14+ with SSL, startup retries, pooler-safe request timeouts, string-formatted 64-bit IDs, automatic table/view/key/relation discovery, missing foreign-key index warnings, and live reload via `POST /system/schema/refresh`.
- **Instant REST API:**
  - Dynamic CRUD routes at `/:table` and `/system/:table` (views read-only; internal tables hidden).
  - Parameterized JSON filtering across columns, linked tables, and server values (`$CURRENT_USER`, `$NOW`).
  - Single-query related reads (parent, child, and join tables) with per-link sort, filter, and limit — tested on wide 60+ column tables.
  - `offset`/`limit` paging, optional `meta=total_count`, and tamper-proof `after=` bookmarks for fast deep paging.
  - Math summaries (`count`, `sum`, `avg`, `min`, `max` + `groupBy`), all-or-nothing `POST /system/batch` writes with `$ref` step references, and live OpenAPI 3.1 docs at `GET /system/openapi.json`.
- **Access control, sign-in & Docker:**
  - `system_*` tables for users, roles, and policies, plus automatic first-admin creation from `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
  - Live per-request allow-only permissions (field allowlists, row filters, after-save checks with rollback, and `404` privacy on unauthorized rows).
  - Email + password login, 15-minute access tokens, revocable DB refresh sessions, password reset emails (`smtp`, `webhook`, `log`), and multi-stage Alpine `Dockerfile`.

## 2026-11-25

### Project Setup & Initial Specs

- Added Apache-2.0 `LICENSE` and captured core architecture rules in `docs/specs/design-decisions.md` (deferring magic links to Future Milestones).
- Wrote initial `README.md` and feature specs (`rest-api-and-foundation.md`, `access-and-platform.md`).
- Set up `pnpm` workspace, strict TypeScript, linting, formatting, GitHub Actions CI (Postgres 14 + 17), filter package, and real-Postgres test runner.
