# Backend-in-a-Box

Point at an existing Postgres 14+ database. Get a working, access-controlled backend right away.

No setup on your database. No code generation. Permissions and settings live as rows in Postgres — edit them live, no redeploy.

## What You Can Do

- **Read and write any table right away:** Instant CRUD and all-or-nothing nested writes over HTTP. Views stay read-only.
- **Build and change schema over HTTP:** Create, rename, edit, and drop tables, fields, and relationships (`many-to-one`, `many-to-many`, and `many-to-any`) — with automatic link indexes, safety brakes on non-empty drops, and live route reloads.
- **Fetch related data in one trip:** Parent, child, join-table, and multi-table polymorphic records come back in one request and one database query.
- **Filter, sort, and summarize:** One plain JSON filter format across columns, linked tables, and the current user or time — plus built-in counts, totals, averages, and grouped breakdowns.
- **Page any table size:** Offset paging for small lists, or signed bookmarks for fast, tamper-proof deep pages.
- **Save multi-step work safely:** Nested relation payloads and batch creates, updates, and deletes run all-or-nothing, passing new IDs forward between steps.
- **Lock down rows and fields:** Allow-only rules per table, action, row, and field — stored in Postgres and checked live on every request.
- **Upload and stream files:** Upload files to local disk or any S3-compatible bucket tracked in `system_files` under normal policies, with byte-range streaming, safe browser headers, and automatic delete cleanup.
- **Stream live row changes over WebSockets:** Subscribe at `ws://<host>/system/websockets` for live `create`, `update`, and `delete` events filtered by each user's `read` policies and column masks — toggled globally in `/system/settings` or per table in `/system/tables`.
- **Sign users in (and issue API tokens):** Email and password login, short access tokens, revocable refresh sessions, password reset emails, and revocable `baas_...` API tokens for AI agents and scripts.
- **Connect AI agents safely over MCP:** Built-in `/system/mcp` endpoint and zero-dependency `@baas/mcp` stdio bridge so Cursor, Claude Desktop, and CLI agents work as `"ai"` users under your exact row and field rules.
- **Stay synced with schema changes:** Live interactive API explorer (`/system/docs`), permission-filtered OpenAPI docs, and zero-restart schema reloads when your tables change.

## How It Works

One Node + TypeScript server in front of one Postgres 14+ database.

```text
Client / Admin / AI → HTTP → Sign-in Check → Access Check → Query or Write → Postgres
```

- **One front door:** Same access check before any query or write.
- **No existence leaks:** "Not allowed" and "not found" return the same `404`.
- **Pooler-safe:** No session state — works with PgBouncer and managed poolers out of the box.
- **One moving part:** Postgres only. No Redis.

## Repo Layout

```text
/
├── packages/
│   ├── server/                # HTTP API, auth, access control, query & write engines, MCP, OpenAPI
│   ├── mcp/                   # Standalone stdio MCP bridge for Cursor, Claude Desktop, and CLIs
│   └── filters/               # Shared JSON filter parser and validator
├── testing/
│   └── postgres/              # Disposable real-Postgres container runner for tests
├── docs/
│   ├── quickstart.md          # 5-minute end-to-end build guide
│   ├── architecture.md        # Core rules, tradeoffs, routing, and roadmap
│   ├── tables-and-links.md    # Existing Postgres discovery & HTTP schema builder
│   ├── reading-data.md        # Fields, joins, filters, bookmarks, and summaries
│   ├── writing-data.md        # CRUD, transactional nested writes, and batches
│   ├── auth-and-permissions.md # Users, sessions, API tokens, roles, policies, and masking
│   ├── websockets.md           # Live WebSocket subscriptions, toggles, and policy filtering
│   ├── ai-mcp.md              # AI users, revocable API tokens, and MCP client setup
│   ├── file-storage.md        # Local & S3 file uploads, streaming, and file policies
│   ├── deploying.md           # Docker, secrets, SSL, poolers, CORS, and email
│   ├── reference.md           # Complete API, operator, env var, and error reference
│   └── TODO-DONE.md           # Completed milestones
├── CHANGELOG.md               # Notable changes & releases
├── TODO.md                    # Public release checklist & upcoming milestones
├── .env.example               # Default environment settings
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

| Command              | What It Does                                   |
| -------------------- | ---------------------------------------------- |
| `pnpm dev`           | Run server locally with live reload            |
| `pnpm build`         | Type-check and build all packages              |
| `pnpm start`         | Run compiled production server                 |
| `pnpm test`          | Run unit and real-Postgres integration tests   |
| `pnpm test:watch`    | Re-run tests as files change                   |
| `pnpm typecheck`     | Check TypeScript types across source and tests |
| `pnpm lint`          | Check code rules across all packages           |
| `pnpm format`        | Format TypeScript and Markdown files           |
| `pnpm format:check`  | Check formatting without changing files        |
| `pnpm docs:generate` | Regenerate `docs/reference.md` from source     |
| `pnpm docs:check`    | Verify `docs/reference.md` matches live source |
| `pnpm db:up`         | Start local dev Postgres in Docker             |
| `pnpm db:down`       | Stop local dev Postgres                        |

## HTTP Routes

| Route                           | What It Does                                                            |
| ------------------------------- | ----------------------------------------------------------------------- |
| `GET /:table`                   | List, filter, sort, page, or summarize rows                             |
| `GET /:table/:id`               | Fetch one row by ID                                                     |
| `POST /:table`                  | Create a row and return the saved record                                |
| `PATCH /:table/:id`             | Update a row by ID and return the saved record                          |
| `DELETE /:table/:id`            | Delete a row by ID                                                      |
| `DELETE /:table?filter=...`     | Delete matching rows (including links in join tables)                   |
| `POST /system/batch`            | Run multiple creates, updates, and deletes all-or-nothing               |
| `POST /system/login`            | Sign in with email and password; returns access and refresh tokens      |
| `POST /system/refresh`          | Swap a refresh token for a fresh token pair                             |
| `POST /system/logout`           | End a session right away                                                |
| `POST /system/password-reset/*` | Send a reset email (`/request`) or set a new password (`/confirm`)      |
| `POST /system/api-tokens`       | Mint a revocable `baas_...` API token for an AI agent or script         |
| `POST /system/mcp`              | Streamable HTTP MCP server scoped to the caller's allowed tables/tools  |
| `POST /system/files/upload`     | Upload a file to local disk or S3                                       |
| `GET /system/files/:id/content` | View, stream, or download a file                                        |
| `GET /system/docs`              | Browse interactive API docs in the browser                              |
| `GET /system/openapi.json`      | Fetch live OpenAPI 3.1 docs scoped to what the caller is allowed to see |
| `GET /system/schema`            | Inspect live tables, fields, indexes, and relationships (admin-only)    |
| `/system/schema/*`              | Create, edit, and delete tables, fields, and relationships (admin-only) |
| `POST /system/schema/refresh`   | Reload table structure and OpenAPI docs after database changes          |
| `GET /system/health`            | Verify server and database health                                       |
| `GET`, `PATCH /system/settings` | Read or toggle global platform settings (`websockets_enabled`)          |
| `GET`, `PATCH /system/tables`   | List or filter-update per-table `websockets_enabled` switches           |
| `ws://<host>/system/websockets` | Subscribe to policy-filtered live row `create`, `update`, and `delete`  |
| `/system/:slug`                 | Manage users, roles, policies, assignments, and `api_tokens`            |

## Settings

Everything is configured through environment variables — database URL and pool sizing, port and allowed browser origins, signing secrets, first-boot admin credentials, safety limits, file storage, and email delivery. Copy and edit [`.env.example`](.env.example) for the full list and defaults.

## Deploy with Docker

Build and run the production image (includes a built-in `/system/health` container check):

```bash
docker build -t backend-in-a-box .

docker run --rm -p 3000:3000 \
  -e DATABASE_URL="postgres://user:pass@host:5432/dbname" \
  -e JWT_SECRET="replace-with-32-plus-char-secret" \
  -e CURSOR_SECRET="replace-with-32-plus-char-secret" \
  backend-in-a-box
```

## Docs & Next Steps

- **Build a working app in 5 minutes:** [`docs/quickstart.md`](docs/quickstart.md)
- **Understand the architecture & tradeoffs:** [`docs/architecture.md`](docs/architecture.md)
- **Manage tables, fields, and relationships:** [`docs/tables-and-links.md`](docs/tables-and-links.md)
- **Filter, join, page, and summarize data:** [`docs/reading-data.md`](docs/reading-data.md)
- **Save nested records, batches, and filtered deletes:** [`docs/writing-data.md`](docs/writing-data.md)
- **Configure sign-in, roles, and row/field rules:** [`docs/auth-and-permissions.md`](docs/auth-and-permissions.md)
- **Stream live row changes over WebSockets:** [`docs/websockets.md`](docs/websockets.md)
- **Connect Cursor, Claude Desktop, and AI agents over MCP:** [`docs/ai-mcp.md`](docs/ai-mcp.md)
- **Upload and stream files on local disk or S3:** [`docs/file-storage.md`](docs/file-storage.md)
- **Deploy with Docker, SSL, and poolers:** [`docs/deploying.md`](docs/deploying.md)
- **Look up every route, operator, env var, and error code:** [`docs/reference.md`](docs/reference.md)
- **Check what's next to ship:** [`TODO.md`](TODO.md)

## License

[Apache License 2.0](LICENSE)
