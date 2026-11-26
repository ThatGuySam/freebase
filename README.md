# Backend-in-a-Box

Point at any Postgres 14+ database and get an instant, policy-governed REST API.

Backend-in-a-Box introspects your live Postgres schema at startup—tables, views, primary keys, foreign keys, and indexes—and exposes relational queries, nested filters, signed cursor pagination, aggregates, transactional batch writes, authentication, and live OpenAPI 3.1 documentation out of the box.

## Features

- **Zero-install Postgres introspection:** Connects to any Postgres 14+ instance (`pg` + Kysely).
- **Instant CRUD & relational reads:** CRUD on every table (read-only views). M2O, O2M, and M2M relations in a single query.
- **Filter Engine:** Structured filter AST (`_and`, `_or`, `_not`, `_equals`, `_in`, `_contains_insensitive`, etc.), nested relation filters, and server-bound variables (`$CURRENT_USER`, `$NOW`).
- **Offset & signed cursor pagination:** Standard `limit`/`offset` or HMAC-SHA256 signed `after` cursors with deterministic primary-key tiebreakers and index-friendly bounds.
- **Aggregates & grouping:** `count`, `sum`, `avg`, `min`, `max`, and `groupBy` across own columns or many-to-one relations.
- **Transactional batch writes:** `POST /system/batch` runs multi-step creates, updates, and deletes in one transaction with `$ref` step output interpolation (`steps[0].id`).
- **Allow-only access control & auth:** Additive user/role policies stored in `system_` tables, email + password login, short-lived JWTs + DB-backed refresh sessions, and password reset emails.
- **Live OpenAPI 3.1 & hot schema refresh:** Auto-generated spec at `GET /system/openapi.json` and zero-downtime `POST /system/schema/refresh` after DDL changes.

## Architecture

Every request passes through the unified access gate before touching the query or write engine:

```text
HTTP (Express 5) → Auth → Access Check → Query / Write Engine → Postgres (Kysely + pg)
```

## Quick Start

### Prerequisites

- **Node.js** `>= 20`
- **pnpm** `>= 9`
- **Postgres** `14+` (or Docker to run the local dev database)

### 1. Install dependencies

```bash
pnpm install
```

### 2. Configure environment & start Postgres

```bash
cp .env.example .env
pnpm db:up
```

`pnpm db:up` starts a local Postgres 16 container on port `54340` matching the default `DATABASE_URL` in `.env.example`.

### 3. Start the server

```bash
pnpm dev
```

Verify the server and database connection:

```bash
curl http://localhost:3000/system/health
```

## Common Commands

| Command             | Description                                                            |
| ------------------- | ---------------------------------------------------------------------- |
| `pnpm dev`          | Run `@baas/server` in watch mode (`tsx watch`)                         |
| `pnpm build`        | Type-check all source/test files and build workspace packages in order |
| `pnpm typecheck`    | Run strict TypeScript compiler check across all source and test files  |
| `pnpm start`        | Run compiled `@baas/server` (`dist/cli.js`)                            |
| `pnpm test`         | Run unit and real-Postgres integration test suites (`vitest run`)      |
| `pnpm test:watch`   | Run tests in interactive watch mode                                    |
| `pnpm lint`         | Lint all workspace packages with ESLint 9 (`strictTypeChecked`)        |
| `pnpm format`       | Format TypeScript and Markdown files with Prettier                     |
| `pnpm format:check` | Verify Prettier formatting across TypeScript and Markdown files        |
| `pnpm db:up`        | Start local dev Postgres via Docker Compose                            |
| `pnpm db:down`      | Stop local dev Postgres                                                |

## API Overview

| Endpoint                        | Description                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `GET /:table`                   | List rows or compute aggregates (`fields`, `filter`, `sort`, `limit`, `offset`, `after`, `meta`, `aggregate`, `groupBy`) |
| `GET /:table/:id`               | Read a single row by primary key (`fields` supported)                                                                    |
| `POST /:table`                  | Insert a row and return the saved record                                                                                 |
| `PATCH /:table/:id`             | Update a row by primary key and return the saved record                                                                  |
| `DELETE /:table/:id`            | Delete a row by primary key                                                                                              |
| `POST /system/batch`            | Execute multiple create/update/delete steps in one transaction                                                           |
| `POST /system/login`            | Authenticate (`email` + `password`) for JWT + refresh token                                                              |
| `POST /system/refresh`          | Rotate refresh token and issue a new access token                                                                        |
| `POST /system/logout`           | Revoke refresh session                                                                                                   |
| `POST /system/password-reset/*` | Request (`/request`) or complete (`/confirm`) a password reset                                                           |
| `GET /system/openapi.json`      | Fetch live OpenAPI 3.1 specification                                                                                     |
| `POST /system/schema/refresh`   | Re-introspect Postgres schema and regenerate OpenAPI spec                                                                |
| `GET /system/health`            | Health check (verifies active Postgres connectivity)                                                                     |
| `/system/:slug`                 | Manage `users`, `roles`, `policies`, `role_policies`, `user_roles`, and `user_policies`                                  |

## Configuration

All runtime settings are controlled via environment variables (see [`.env.example`](.env.example) for the full list):

- **Database:** `DATABASE_URL` (required), `DATABASE_SCHEMA` (default `public`), `DATABASE_SSL`, `DATABASE_POOL_MAX`, `QUERY_TIMEOUT_MS`
- **Server & CORS:** `PORT` (default `3000`), `CORS_ORIGINS`, `LOG_REQUESTS`
- **Security & Auth:** `JWT_SECRET` (required in production), `CURSOR_SECRET` (required in production), `ENABLE_SYSTEM_TABLES`, `BOOTSTRAP_OPEN_ACCESS`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`
- **Query Limits:** `DEFAULT_PAGE_LIMIT` (`100`), `MAX_PAGE_LIMIT` (`1000`), `MAX_NESTING_DEPTH` (`5`), `MAX_FIELDS_PER_REQUEST` (`100`)
- **Email:** `EMAIL_TRANSPORT` (`log` | `smtp` | `webhook`), `EMAIL_FROM`, `PASSWORD_RESET_URL_BASE`, `SMTP_*` / `EMAIL_WEBHOOK_URL`

## Docker

Build and run the production image (includes a built-in `HEALTHCHECK` against `/system/health`):

```bash
docker build -t backend-in-a-box .

docker run --rm -p 3000:3000 \
  -e DATABASE_URL="postgres://user:pass@host:5432/dbname" \
  -e JWT_SECRET="replace-with-strong-secret" \
  -e CURSOR_SECRET="replace-with-strong-secret" \
  backend-in-a-box
```

## Workspace Structure

```text
/
├── apps/
│   └── admin/                 # Planned: React admin UI (data grid + React Flow schema editor)
├── packages/
│   ├── filters/               # Shared filters parser, validator & AST types
│   ├── server/                # Express + TypeScript + Kysely + pg Instant REST API server
│   │   └── src/
│   │       ├── app.ts                 # Express app factory & middleware pipeline
│   │       ├── cli.ts                 # CLI / process entrypoint with graceful shutdown
│   │       ├── index.ts               # Public package exports
│   │       ├── config/                # Env var parsing & validation
│   │       ├── db/                    # pg Pool + Kysely instance + timeout runner
│   │       ├── schema/                # Live Postgres introspection & relation detection
│   │       ├── auth/                  # Request actor extraction & auth context
│   │       ├── access/                # Unified access-check gate & filter contract
│   │       ├── system-access/         # system_* tables, JWT/sessions, RBAC policy provider
│   │       ├── query-engine/          # Dynamic SELECT, filters, relations, cursors, aggregates
│   │       ├── write-engine/          # Core write executor + transactional batch runner
│   │       ├── openapi/               # Live OpenAPI 3.1 generator from introspected schema
│   │       ├── email/                 # Pluggable outbound mailer (log, SMTP, webhook)
│   │       ├── plugins/               # Lifecycle hooks for realtime, workflows, storage
│   │       ├── routes/                # /system/* routes + dynamic /:table CRUD router
│   │       ├── errors/                # AppError, error catalog & Postgres error mapper
│   │       └── middleware/            # Request logger & structured error boundary
│   ├── test-harness/          # Real-Postgres integration harness (Docker / TEST_DATABASE_URL)
│   ├── cli/                   # Planned: CLI management tool
│   └── mcp/                   # Planned: Dedicated AI user MCP server
├── docs/
│   ├── CHANGELOG.md
│   ├── TODO-DONE.md
│   └── specs/
│       ├── access-and-platform.md
│       ├── design-decisions.md
│       └── rest-api-and-foundation.md
├── Dockerfile
├── docker-compose.yml
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── eslint.config.js
```

## Tech Stack

- **Package manager:** `pnpm` workspaces
- **HTTP server:** `express` v5 + `cors`
- **Database:** `pg` (`node-postgres`) + `kysely`
- **Language:** TypeScript 5 (`strict: true`, `noUncheckedIndexedAccess: true`, `verbatimModuleSyntax: true`)
- **Testing:** `vitest` + `supertest` against real Postgres (`@baas/test-harness`)
- **Linting & formatting:** ESLint 9 flat config (`typescript-eslint` `strictTypeChecked`) + Prettier

## Documentation

- [`docs/specs/design-decisions.md`](docs/specs/design-decisions.md) — Architecture, design rules, and roadmap
- [`docs/specs/rest-api-and-foundation.md`](docs/specs/rest-api-and-foundation.md) — Query, relation, pagination, and write specifications
- [`docs/specs/access-and-platform.md`](docs/specs/access-and-platform.md) — Authentication, `system_` tables, and policy evaluation
- [`TODO.md`](TODO.md) — Upcoming milestones

## License

Licensed under the [Apache License 2.0](LICENSE).
