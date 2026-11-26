# Foundation, Database & Instant REST API Spec

> Status: Current Implementation (✅ Built) · Architecture overview: [`design-decisions.md`](design-decisions.md)

## 1. Request Path & Extension Hooks

> **Job:** Give every HTTP call the same predictable safety checks, timeouts, and error format before touching Postgres.

1. **Request logging:** Records method, route, status, duration, request ID, and user ID. Never logs tokens, passwords, or query values.
2. **Browser access (CORS):** Controlled by `CORS_ORIGINS` (`*` or comma-separated allowed origins).
3. **Sign-in check:** Identifies who is calling (logged-in user, admin, or anonymous visitor).
4. **Access gate:** Checks table, action, field, and row rules before any query or write runs. Zero bypass routes.
5. **Query or write engine:** Runs parameterized SQL under a per-request timeout (`QUERY_TIMEOUT_MS`, default `10s`).
6. **Post-write hooks:** Fires after a write commits so future pieces (realtime, workflows, storage) can react without changing core CRUD logic.
7. **Error handler:** Turns server and database errors into one clean JSON response shape.

### Error Response Shape

Every failed request returns the same JSON envelope:

```typescript
export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}
```

### Error Codes

| HTTP  | Code                   | When Callers See It                                                                                |
| ----- | ---------------------- | -------------------------------------------------------------------------------------------------- |
| `400` | `BAD_REQUEST`          | Malformed query parameter, broken JSON body, or invalid batch `$ref`                               |
| `400` | `UNKNOWN_FIELD`        | Column or relation name does not exist on the table                                                |
| `400` | `INVALID_FILTER`       | Unknown filter operator or invalid filter structure                                                |
| `400` | `INVALID_CURSOR`       | Tampered, malformed, or sort-mismatched `after` bookmark                                           |
| `400` | `LIMIT_EXCEEDED`       | Request exceeds max page size, nesting depth, or field count                                       |
| `401` | `UNAUTHORIZED`         | Missing, invalid, or expired sign-in token                                                         |
| `403` | `READ_ONLY_VIEW`       | Attempted write against a read-only database view                                                  |
| `403` | `RESERVED_TABLE`       | Illegal attempt to create or alter a reserved `system_` table                                      |
| `404` | `NOT_FOUND`            | Table or row does not exist — or caller is not allowed to see it                                   |
| `409` | `CONFLICT`             | Duplicate value violates a unique constraint                                                       |
| `422` | `VALIDATION_ERROR`     | Missing required value, broken foreign key/check rule, bad type, or failed after-save policy check |
| `503` | `DATABASE_UNAVAILABLE` | Postgres unreachable or health check failed                                                        |
| `504` | `QUERY_TIMEOUT`        | Request took longer than `QUERY_TIMEOUT_MS`                                                        |
| `500` | `INTERNAL_ERROR`       | Unexpected server error                                                                            |

---

## 2. Database Connection & Schema Discovery

> **Job:** Connect to any Postgres 14+ database and learn its tables, views, keys, and relationships automatically.

### Runtime Settings

| Variable                   | Default                            | Job                                                                           |
| -------------------------- | ---------------------------------- | ----------------------------------------------------------------------------- |
| `PORT`                     | `3000`                             | HTTP port                                                                     |
| `DATABASE_URL`             | _(required)_                       | Postgres 14+ connection URL                                                   |
| `DATABASE_SSL`             | `false`                            | Turn on TLS for database connections                                          |
| `DATABASE_SSL_CA`          | _(optional)_                       | Custom CA cert text or file path                                              |
| `DATABASE_POOL_MAX`        | `20`                               | Max open connections in pool                                                  |
| `DATABASE_IDLE_TIMEOUT_MS` | `30000`                            | Close idle connections after this time (ms)                                   |
| `DATABASE_SCHEMA`          | `public`                           | Target Postgres schema                                                        |
| `QUERY_TIMEOUT_MS`         | `10000`                            | Max runtime per request query (ms)                                            |
| `STARTUP_MAX_RETRIES`      | `5`                                | Connection retries on boot before failing                                     |
| `STARTUP_RETRY_DELAY_MS`   | `500`                              | Starting backoff delay between boot retries (ms)                              |
| `CURSOR_SECRET`            | _(dev fallback; required in prod)_ | Signs `after` bookmarks so callers cannot tamper with them                    |
| `JWT_SECRET`               | _(dev fallback; required in prod)_ | Signs short-lived access tokens                                               |
| `DEFAULT_PAGE_LIMIT`       | `100`                              | Default row count when `limit` is omitted                                     |
| `MAX_PAGE_LIMIT`           | `1000`                             | Hard ceiling on `limit`                                                       |
| `MAX_NESTING_DEPTH`        | `5`                                | Max relation hops in `fields` or `filter`                                     |
| `MAX_FIELDS_PER_REQUEST`   | `100`                              | Max total columns selected in one call                                        |
| `CORS_ORIGINS`             | `*`                                | Allowed browser origins                                                       |
| `BOOTSTRAP_OPEN_ACCESS`    | `false`                            | Keep `false` in prod; `true` opens tables during local setup without policies |

### Safe Value Formatting

- **Large 64-bit integers (`bigint`):** Returned as strings so JavaScript clients never round IDs.
- **Timestamps:** Returned as UTC ISO 8601 strings (`YYYY-MM-DDTHH:mm:ss.sssZ`).
- **JSON columns:** Passed straight through as structured JSON.
- **Enums, spatial types, and custom types:** Returned safely as strings or GeoJSON/text.

### What Schema Discovery Tracks

For every table and view in the target schema, startup discovery builds an in-memory map of:

- **Route & visibility:** User table (`/posts`), exposed system table (`/system/users`), or hidden internal table (`system_sessions`).
- **Write safety:** Regular table (read/write) vs database view (read-only).
- **Keys & columns:** Primary keys, column types, nullability, and defaults.
- **Links & warnings:** Outgoing and incoming foreign keys, join tables, and unindexed foreign keys.

### How Table Links Are Named

- **Parent link (many-to-one):** Foreign key `author_id` → `users(id)` adds relation field `author` (keeps `author_id` too; falls back to `<table>_<column>` if names collide).
- **Child list (one-to-many):** Reverse of `posts.author_id` adds `posts` on `users` (or `posts_by_author_id` if `posts` points to `users` twice).
- **Join table (many-to-many):** A join table connecting `posts` and `tags` (like `post_tags`) adds `tags` on `posts` and `posts` on `tags`.
- **Missing index warning:** Logs a warning at startup/refresh if a foreign key column has no matching index, catching slow joins early.

---

## 3. HTTP Endpoints

### List Rows or Summarize: `GET /:table` (or `GET /system/:table`)

> **Job:** Fetch filtered, sorted, paged rows — including linked records or grouped totals — in one call.

Query parameters:

- `fields` — columns and linked paths to return, e.g. `id,title,author.name,comments.body` or `*` (all allowed columns on the current table).
- `filter` — JSON filter object, e.g. `{"_and":[{"published":{"_equals":true}},{"author":{"name":{"_contains_insensitive":"ada"}}}]}`.
- `sort` — comma-separated columns, `-` prefix for descending, e.g. `-created_at,id`.
- `limit` — rows per page (`0..MAX_PAGE_LIMIT`, defaults to `DEFAULT_PAGE_LIMIT`).
- `offset` — rows to skip (cannot combine with `after`).
- `after` — signed bookmark from `meta.next_cursor` for fast deep paging.
- `deep` — per-relation sort, limit, or filter, e.g. `{"comments":{"_sort":"-created_at","_limit":3,"_filter":{"approved":{"_equals":true}}}}`.
- `meta` — comma-separated extras: `total_count`, `cursor`.
- `aggregate` — math summaries (`count`, `sum`, `avg`, `min`, `max`), e.g. `{"count":["*"],"sum":["views"]}`, with optional `groupBy=status,author_id`.

Response:

```json
{
  "data": [{ "id": "1", "title": "Hello" }],
  "meta": {
    "total_count": 42,
    "next_cursor": "eyJ..."
  }
}
```

### Read One Row: `GET /:table/:id`

- Supports `fields` and `deep`.
- Returns `{ "data": { ... } }` or `404 NOT_FOUND`.

### Create a Row: `POST /:table`

- Body: JSON object of column values.
- Checks allowed fields and after-save rules inside a transaction. Returns `201` `{ "data": savedRow }`.

### Update a Row: `PATCH /:table/:id`

- Body: JSON object of changed columns.
- Checks row access, allowed fields, and after-save rules inside a transaction. Returns `200` `{ "data": savedRow }` or `404 NOT_FOUND`.

### Delete a Row: `DELETE /:table/:id`

- Checks row access inside a transaction. Returns `200` `{ "data": deletedRow }` or `404 NOT_FOUND`.

### Multi-Step Batch Write: `POST /system/batch`

> **Job:** Save several linked creates, updates, and deletes together — if any step fails, nothing is saved.

```json
{
  "operations": [
    { "action": "create", "table": "authors", "data": { "name": "Ada" } },
    {
      "action": "create",
      "table": "posts",
      "data": { "title": "Notes", "author_id": { "$ref": "steps[0].id" } }
    }
  ]
}
```

- Every step runs through the exact same validation and permission rules as a single write.
- On failure, rolls back the whole batch and reports `details.stepIndex` and `details.table`.

### Reload Live Schema: `POST /system/schema/refresh`

- Re-reads Postgres tables, views, keys, and links, swaps in the updated schema and OpenAPI spec with zero downtime, and returns table count + index warnings.

### Live API Docs: `GET /system/openapi.json`

- Returns an up-to-date OpenAPI 3.1 document covering all exposed tables, query options, batching, and health routes.

---

## Planned Next

- Many-to-any polymorphic links
- Nested create/update payloads compiled into transactional batches
