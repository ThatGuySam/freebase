# Foundation, Database & Instant REST API Spec

> Status: Current Implementation (✅ Built) · Architecture: [`design-decisions.md`](design-decisions.md)

## 1. Request Path & Hooks

Every HTTP call runs through the same steps before touching Postgres:

1. **Request log:** Method, route, status, duration, request ID, and user ID. Never logs tokens, passwords, or query values.
2. **CORS:** Controlled by `CORS_ORIGINS` (`*` or comma-separated origins).
3. **Sign-in check:** Resolves who is calling (user, admin, or anonymous).
4. **Access gate:** Checks table, action, field, and row rules before any query or write. No bypass routes.
5. **Query or write engine:** Parameterized SQL with a per-request timeout (`QUERY_TIMEOUT_MS`, default `10s`).
6. **Post-write hooks:** Fires after a write commits so realtime, workflows, and storage can plug in later without touching CRUD code.
7. **Error handler:** Maps server and Postgres errors into one JSON format.

### Error Shape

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

| HTTP  | Code                         | When It Happens                                                                                    |
| ----- | ---------------------------- | -------------------------------------------------------------------------------------------------- |
| `400` | `BAD_REQUEST`                | Bad query param, broken JSON body, or invalid batch `$ref`                                         |
| `400` | `UNKNOWN_FIELD`              | Column or relation doesn't exist on the table                                                      |
| `400` | `INVALID_FILTER`             | Unknown filter operator or malformed filter object                                                 |
| `400` | `INVALID_CURSOR`             | Tampered, malformed, or sort-mismatched `after` bookmark                                           |
| `400` | `LIMIT_EXCEEDED`             | Exceeds max page size, nesting depth, or field count                                               |
| `401` | `UNAUTHORIZED`               | Missing, invalid, or expired token                                                                 |
| `403` | `READ_ONLY_VIEW`             | Write attempted against a view                                                                     |
| `403` | `RESERVED_TABLE`             | Illegal attempt to create or alter a `system_` table                                               |
| `403` | `INSUFFICIENT_DB_PRIVILEGES` | Database user lacks permission for a schema change                                                 |
| `404` | `NOT_FOUND`                  | Table or row doesn't exist — or caller isn't allowed to see it                                     |
| `409` | `CONFLICT`                   | Duplicate value hits a unique constraint                                                           |
| `422` | `VALIDATION_ERROR`           | Missing required field, broken foreign key/check constraint, bad type, or failed after-save policy |
| `503` | `DATABASE_UNAVAILABLE`       | Postgres unreachable or health check failed                                                        |
| `504` | `QUERY_TIMEOUT`              | Query ran past `QUERY_TIMEOUT_MS`                                                                  |
| `500` | `INTERNAL_ERROR`             | Unexpected server failure                                                                          |

---

## 2. Database & Schema Discovery

Point at any Postgres 14+ database and it learns the tables, views, keys, and links on boot.

### Settings

| Variable                   | Default                            | What It Controls                                                            |
| -------------------------- | ---------------------------------- | --------------------------------------------------------------------------- |
| `PORT`                     | `3000`                             | HTTP port                                                                   |
| `DATABASE_URL`             | _(required)_                       | Postgres 14+ connection URL                                                 |
| `DATABASE_SSL`             | `false`                            | TLS for database connections                                                |
| `DATABASE_SSL_CA`          | _(optional)_                       | Custom CA cert text or file path                                            |
| `DATABASE_POOL_MAX`        | `20`                               | Max open connections in pool                                                |
| `DATABASE_IDLE_TIMEOUT_MS` | `30000`                            | Idle connection timeout (ms)                                                |
| `DATABASE_SCHEMA`          | `public`                           | Target Postgres schema                                                      |
| `QUERY_TIMEOUT_MS`         | `10000`                            | Per-request SQL timeout (ms)                                                |
| `STARTUP_MAX_RETRIES`      | `5`                                | Boot connection retries before giving up                                    |
| `STARTUP_RETRY_DELAY_MS`   | `500`                              | Initial backoff between boot retries (ms)                                   |
| `CURSOR_SECRET`            | _(dev fallback; required in prod)_ | Signs `after` bookmarks                                                     |
| `JWT_SECRET`               | _(dev fallback; required in prod)_ | Signs short-lived access tokens                                             |
| `DEFAULT_PAGE_LIMIT`       | `100`                              | Default `limit` when omitted                                                |
| `MAX_PAGE_LIMIT`           | `1000`                             | Hard cap on `limit`                                                         |
| `MAX_NESTING_DEPTH`        | `5`                                | Max relation hops in `fields` or `filter`                                   |
| `MAX_FIELDS_PER_REQUEST`   | `100`                              | Max total fields selected in one call                                       |
| `CORS_ORIGINS`             | `*`                                | Allowed browser origins                                                     |
| `BOOTSTRAP_OPEN_ACCESS`    | `false`                            | Keep `false` in prod; `true` opens tables locally when policies aren't used |

### Value Formatting

- **64-bit integers (`bigint`):** Returned as strings so JS clients don't round large IDs.
- **Timestamps:** UTC ISO 8601 strings (`YYYY-MM-DDTHH:mm:ss.sssZ`).
- **JSON columns:** Passed straight through.
- **Enums, spatial types, custom types:** Strings or GeoJSON/text.

### What Startup Discovery Tracks

- **Route & visibility:** User table (`/posts`), exposed system table (`/system/users`), or hidden internal table (`system_sessions`).
- **Writeability:** Table (read/write) vs view (read-only).
- **Columns & keys:** Primary keys, column types, nullability, defaults.
- **Links & warnings:** Foreign keys, join tables, and a startup warning for any foreign key missing an index.

### How Links Get Named

- **Parent (many-to-one):** `author_id` → `users(id)` exposes `author` alongside raw `author_id` (falls back to `<table>_<column>` on name clash).
- **Children (one-to-many):** Reverse of `posts.author_id` exposes `posts` on `users` (or `posts_by_author_id` if `posts` points to `users` more than once).
- **Join table (many-to-many):** `post_tags` linking `posts` and `tags` exposes `tags` on `posts` and `posts` on `tags`.

---

## 3. HTTP Endpoints

### List or Summarize: `GET /:table` (or `GET /system/:table`)

Query params:

- `fields` — columns and linked paths, e.g. `id,title,author.name,comments.body` or `*` (all allowed columns on the current table).
- `filter` — JSON filter, e.g. `{"_and":[{"published":{"_equals":true}},{"author":{"name":{"_containsInsensitive":"ada"}}}]}`.
  - Logical: `_and`, `_or`, `_not`
  - Operators: `_equals`, `_notEquals`, `_lessThan`, `_lessThanOrEquals`, `_greaterThan`, `_greaterThanOrEquals`, `_in`, `_notIn`, `_isNull`, `_isNotNull`, `_contains`, `_notContains`, `_containsInsensitive`, `_startsWith`, `_endsWith`
  - Server values: `$CURRENT_USER`, `$NOW`
- `sort` — comma-separated columns, `-` for descending, e.g. `-created_at,id`.
- `limit` — rows per page (`0..MAX_PAGE_LIMIT`, default `DEFAULT_PAGE_LIMIT`).
- `offset` — rows to skip (can't combine with `after`).
- `after` — signed bookmark from `meta.next_cursor`.
- `deep` — per-link sort, limit, or filter, e.g. `{"comments":{"_sort":"-created_at","_limit":3,"_filter":{"approved":{"_equals":true}}}}`.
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

### Read One: `GET /:table/:id`

- Supports `fields` and `deep`.
- Returns `{ "data": { ... } }` or `404 NOT_FOUND`.

### Create: `POST /:table`

- Body: JSON column values.
- Checks allowed fields and after-save rules in a transaction. Returns `201` `{ "data": savedRow }`.

### Update: `PATCH /:table/:id`

- Body: changed columns.
- Checks row access, allowed fields, and after-save rules in a transaction. Returns `200` `{ "data": savedRow }` or `404 NOT_FOUND`.

### Delete: `DELETE /:table/:id`

- Checks row access in a transaction. Returns `200` `{ "data": deletedRow }` or `404 NOT_FOUND`.

### Delete by Filter: `DELETE /:table?filter=...`

- Removes every matching row the caller is allowed to delete — including links in two-key join tables like `post_tags` that don't have a single `:id`.
- Requires a non-empty `filter` (`400 BAD_REQUEST` if missing or `{}`) so a stray call can't wipe a whole table.
- Returns `200` `{ "data": deletedRows, "meta": { "deleted_count": 2 } }`.

### Batch Writes: `POST /system/batch`

Runs multiple creates, updates, and deletes in one transaction. If any step fails, nothing is saved.

```json
{
  "operations": [
    { "action": "create", "table": "authors", "data": { "name": "Ada" } },
    {
      "action": "create",
      "table": "posts",
      "data": { "title": "Notes", "author_id": { "$ref": "steps[0].id" } }
    },
    {
      "action": "delete",
      "table": "post_tags",
      "filter": { "post_id": { "_equals": { "$ref": "steps[1].id" } } }
    }
  ]
}
```

- `delete` steps accept either `id` (one row) or a non-empty `filter` (matching rows, including `$ref` step values inside `filter`).
- Reuses the exact same validation and permission checks as single writes.
- On failure, rolls everything back and includes `details.stepIndex` and `details.table`.

### Schema Refresh: `POST /system/schema/refresh`

- Re-reads live tables, views, keys, and links, swaps in the updated schema without dropping traffic, and returns table count + index warnings.

### Live OpenAPI: `GET /system/openapi.json`

- OpenAPI 3.1 doc generated from the current schema and filtered to the caller's permissions so callers only see tables, actions, and fields they are allowed to use.

---

## Related Specs

- Polymorphic (many-to-any) links & nested writes: [`polymorphic-and-nested-writes.md`](polymorphic-and-nested-writes.md)
- Schema Builder API: [`schema-management.md`](schema-management.md)
