# Backend-in-a-Box

Point at an existing Postgres 14+ database. Get a working, access-controlled backend right away.

No setup on your database. No code generation. Permissions and settings live as rows in Postgres — edit them live, no redeploy.

## What You Can Do

- **Read and write any table right away:** Instant CRUD over HTTP. Views stay read-only.
- **Fetch related data in one trip:** Parent, child, and join-table records in one request and one SQL query.
- **Filter, sort, and summarize:** One plain JSON filter format (`_and`, `_or`, `_equals`, `_contains_insensitive`, …) across columns, linked tables, and server values (`$CURRENT_USER`, `$NOW`). Built-in `count`, `sum`, `avg`, `min`, `max`, and `groupBy`.
- **Page any table size:** `limit`/`offset` for small lists; signed `after` bookmarks for fast, tamper-proof deep pages.
- **Save multi-step work safely:** `POST /system/batch` runs creates, updates, and deletes all-or-nothing, passing IDs forward between steps.
- **Lock down rows and fields:** Allow-only rules per table, action, row, and field. Stored in `system_` tables, checked live on every request.
- **Sign users in:** Email + password login, short access tokens, revocable refresh sessions, and password reset emails.
- **Stay synced with schema changes:** Live OpenAPI 3.1 docs at `GET /system/openapi.json` and zero-restart reloads at `POST /system/schema/refresh`.

## How It Fits Together

### System View

One Node + TypeScript server in front of one Postgres 14+ database.

```text
Client / Admin / AI → HTTP → Sign-in Check → Access Check → Query or Write → Postgres
```

- **One front door:** Same access check before any query or write.
- **No existence leaks:** Identical `404` for "not allowed" and "not found".
- **Pooler-safe:** No session state — works with PgBouncer and managed poolers out of the box.
- **One moving part:** Postgres only. No Redis.

### Repo Layout

```text
/
├── apps/
│   └── admin/                 # Planned: spreadsheet-style admin UI & schema viewer
├── packages/
│   ├── server/                # HTTP API, auth, access gate, query & write engines, OpenAPI
│   ├── filters/               # Shared JSON filter parser and validator
│   ├── test-harness/          # Real-Postgres test runner
│   ├── cli/                   # Planned: command-line management tool
│   └── mcp/                   # Planned: AI agent server governed by user policies
├── docs/
│   ├── specs/                 # Architecture rules and API / access specs
│   ├── CHANGELOG.md           # Release history
│   └── TODO-DONE.md           # Completed milestones
├── Dockerfile                 # Production container image
└── docker-compose.yml         # Local dev Postgres
```

## Quick Start

### What You Need

- **Node.js** `20+`
- **pnpm** `9+`
- **Postgres** `14+` (or Docker for the local dev database)

### 1. Install

```bash
pnpm install
```

### 2. Start local Postgres

```bash
cp .env.example .env
pnpm db:up
```

Starts Postgres 16 on port `54340` matching `.env.example`.

### 3. Run the server

```bash
pnpm dev
```

Check that server and database are talking:

```bash
curl http://localhost:3000/system/health
```

## Commands

| Command             | Job                                            |
| ------------------- | ---------------------------------------------- |
| `pnpm dev`          | Run server locally with live reload            |
| `pnpm build`        | Type-check and build all packages              |
| `pnpm start`        | Run compiled production server                 |
| `pnpm test`         | Run unit and real-Postgres integration tests   |
| `pnpm test:watch`   | Re-run tests as files change                   |
| `pnpm typecheck`    | Check TypeScript types across source and tests |
| `pnpm lint`         | Check code rules across all packages           |
| `pnpm format`       | Format TypeScript and Markdown files           |
| `pnpm format:check` | Check formatting without changing files        |
| `pnpm db:up`        | Start local dev Postgres in Docker             |
| `pnpm db:down`      | Stop local dev Postgres                        |

## HTTP Routes

| Route                           | What It Does                                                                        |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| `GET /:table`                   | List rows or run aggregates (`fields`, `filter`, `sort`, `limit`, `after`, …)       |
| `GET /:table/:id`               | Fetch one row by ID                                                                 |
| `POST /:table`                  | Create a row and return the saved record                                            |
| `PATCH /:table/:id`             | Update a row by ID and return the saved record                                      |
| `DELETE /:table/:id`            | Delete a row by ID                                                                  |
| `POST /system/batch`            | Run multiple creates, updates, and deletes all-or-nothing                           |
| `POST /system/login`            | Sign in with email + password; returns access and refresh tokens                    |
| `POST /system/refresh`          | Swap a refresh token for a fresh token pair                                         |
| `POST /system/logout`           | End a session immediately                                                           |
| `POST /system/password-reset/*` | Send a reset email (`/request`) or set a new password (`/confirm`)                  |
| `GET /system/openapi.json`      | Fetch live OpenAPI 3.1 docs for your current tables                                 |
| `POST /system/schema/refresh`   | Reload table structure and OpenAPI docs after database changes                      |
| `GET /system/health`            | Verify server and database health                                                   |
| `/system/:slug`                 | Manage `users`, `roles`, `policies`, `role_policies`, `user_roles`, `user_policies` |

## Settings

Configured via environment variables. Full defaults live in [`.env.example`](.env.example).

- **Database:** `DATABASE_URL` (required), `DATABASE_SCHEMA` (`public`), `DATABASE_SSL`, `DATABASE_POOL_MAX`, `QUERY_TIMEOUT_MS`
- **Server & Browser Access:** `PORT` (`3000`), `CORS_ORIGINS`, `LOG_REQUESTS`
- **Auth & Access:** `JWT_SECRET` (required in prod), `CURSOR_SECRET` (required in prod), `ENABLE_SYSTEM_TABLES`, `BOOTSTRAP_OPEN_ACCESS`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`
- **Safety Limits:** `DEFAULT_PAGE_LIMIT` (`100`), `MAX_PAGE_LIMIT` (`1000`), `MAX_NESTING_DEPTH` (`5`), `MAX_FIELDS_PER_REQUEST` (`100`)
- **Email:** `EMAIL_TRANSPORT` (`log` | `smtp` | `webhook`), `EMAIL_FROM`, `PASSWORD_RESET_URL_BASE`, `SMTP_*`, `EMAIL_WEBHOOK_URL`

## Deploy with Docker

Build and run the production image (ships with a `/system/health` container check):

```bash
docker build -t backend-in-a-box .

docker run --rm -p 3000:3000 \
  -e DATABASE_URL="postgres://user:pass@host:5432/dbname" \
  -e JWT_SECRET="replace-with-strong-secret" \
  -e CURSOR_SECRET="replace-with-strong-secret" \
  backend-in-a-box
```

## Docs & Next Steps

- **Check what's next to ship:** [`TODO.md`](TODO.md) — public release checklist and upcoming milestones
- **Understand the architecture & tradeoffs:** [`docs/specs/design-decisions.md`](docs/specs/design-decisions.md)
- **Look up API query, filter, and batch rules:** [`docs/specs/rest-api-and-foundation.md`](docs/specs/rest-api-and-foundation.md)
- **Look up auth, policies, and deploy rules:** [`docs/specs/access-and-platform.md`](docs/specs/access-and-platform.md)

## License

[Apache License 2.0](LICENSE)
