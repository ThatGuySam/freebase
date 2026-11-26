# Changelog

## 2026-11-26

### Filter Operator Naming

- Standardized filter comparison operators to explicit full-word names (`_equals`, `_not_equals`, `_less_than`, `_less_than_or_equals`, `_greater_than`, `_greater_than_or_equals`, `_in`, `_not_in`, `_is_null`, `_is_not_null`, `_contains`, `_not_contains`, `_contains_insensitive`, `_starts_with`, `_ends_with`) across `@baas/filters`, `@baas/server`, OpenAPI schemas, policies, and documentation.

### Security & Production Cleanup Pass

- Eliminated connection-pool re-entrancy deadlocks by propagating the active Kysely transaction executor through `AccessGate`, `PolicyProvider`, and nested query/filter compilers, and added `connectionTimeoutMillis` to `pg.Pool`.
- Redacted write-only credentials (`system_users.password_hash`) from all read projections, nested relations, client filters/sorts/aggregates, write responses, plugin lifecycle events, and OpenAPI read schemas.
- Enforced rule-scoped field permissions on multi-policy reads (`CASE WHEN` SQL masking) and writes (per-field `rowFilter` + `checkFilter` intersection) plus M2M junction table read permissions and `rowFilter` predicates.
- Hardened `$CURRENT_USER` handling for anonymous callers (fail-closed `false` instead of `IS NULL`), canonical base64url cursor verification, logical AST depth (`32`) and `_in` array (`5000`) caps, production secret validation (`JWT_SECRET`, `CURSOR_SECRET`), PK syntax concealment (`404 NOT_FOUND` on malformed IDs), case-insensitive unique email indexing, and automatic `.env` loading in `cli.ts`.
- Expanded real-Postgres automated test suite to **100 passing tests** across 9 test files.

### V1 Core Backend Complete (`@baas/server`, `@baas/filters`, `@baas/test-harness`)

- **Server Foundation:** Built Express 5 request pipeline (`CORS → Auth → Request Logger → Access Gate → Query/Write Engine → Error Handler`), `GET /system/health`, structured error catalog & SQLSTATE mapping (`409` duplicate, `422` constraint/type validation, `504` timeout), and `ServerPlugin` hooks (`onServerStart`, `onSchemaRefresh`, `onAfterWrite`, `onServerStop`).
- **Database & Schema Introspection:** Implemented `pg` + Kysely client with SSL/CA support, startup retries, graceful shutdown, PgBouncer-safe transaction-local `statement_timeout`, lossless `int8` string & ISO 8601 UTC date parsers, live table/view/PK/FK/enum introspection, M2O/O2M/M2M relation discovery, `MISSING_FK_INDEX` warnings, and `POST /system/schema/refresh`.
- **Instant REST API (CRUD, Querying, Cursors, Aggregates, Batch & OpenAPI):**
  - Dynamic CRUD routes at `/<table>` and `/system/<table>` (underscores preserved; internal tables concealed; views read-only).
  - Parameterized filter compiler (`_and`, `_or`, `_not`, 15 comparison/null/LIKE ops, `$CURRENT_USER`, `$NOW`, nested M2O/O2M/M2M `EXISTS` subqueries).
  - Single-SQL-query nested relation reads with per-link `deep` (`_sort`, `_limit`, `_filter`) and chunked `jsonb_build_object` supporting 60+ column wide tables.
  - Offset/limit pagination, conditional `meta=total_count`, and HMAC-SHA256 signed keyset `after=` cursors with PK tiebreakers, mixed sort directions, null handling, and first-column index hints.
  - Grouped aggregates (`count`, `sum`, `avg`, `min`, `max` + M2O `groupBy`), `POST /system/batch` all-or-nothing transactions with `$ref` step outputs, and live OpenAPI 3.1 spec at `GET /system/openapi.json`.
- **Access Control, Auth, Email & Docker:**
  - Bootstrapped `system_users`, `system_roles`, `system_policies`, `system_role_policies`, `system_user_roles`, `system_user_policies`, `system_sessions`, and `system_password_resets` with indexed FKs and first-admin bootstrap (`ADMIN_EMAIL` / `ADMIN_PASSWORD`).
  - Live per-request allow-only additive policy evaluation (field allowlists, row filters, after-save `checkFilter` rollback, write-only field redaction, and `404` indistinguishability).
  - Pluggable sign-in (`scrypt` password hashing), HS256 JWTs holding only `sub` (`userId`), DB refresh session rotation & logout, single-use password reset tokens with email delivery (`smtp`, `webhook`, `log`), and verified multi-stage Alpine `Dockerfile`.
- **Integration Suite:** 83 automated tests passing against real Postgres 14 and Postgres 16 containers.

## 2026-11-25

### Project & Specifications

- Added Apache-2.0 `LICENSE` and converted the master design document into `docs/specs/design-decisions.md`.
- Resolved login milestone conflict by deferring magic links to Future Milestones.
- Authored workspace layout (`README.md`) and technical specifications in `docs/specs/rest-api-and-foundation.md` and `docs/specs/access-and-platform.md`.
- Scaffolded `pnpm` monorepo with strict TypeScript, ESLint, Prettier, Vitest, GitHub Actions CI matrix (Postgres 14 + 17), `@baas/filters`, and `@baas/test-harness`.
