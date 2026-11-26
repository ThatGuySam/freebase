# Foundation, Database & Instant REST API Specification

> Status: Current Implementation (✅ V1 Core) · Reference: `docs/specs/design-decisions.md`

## 1. Request Pipeline & Plugin Hooks

Every HTTP request flows through one deterministic pipeline in `@baas/server`:

1. **Request ID & Logger (`requestLogger`):** records `method`, `route`, `status`, `durationMs`, `requestId`, and `userId`. Never logs tokens, passwords, or raw SQL parameters.
2. **CORS (`corsMiddleware`):** configured via `CORS_ORIGINS` (`*` or comma-separated origins).
3. **Auth (`authenticateRequest`):** resolves `RequestActor` (user ID, roles, or anonymous/admin bootstrap context).
4. **Access Gate (`AccessGate`):** EVERY table or `/system/*` data operation calls `accessGate.authorize(...)` before touching the query or write engine. No route bypasses this layer.
5. **Query / Write Engine:** executes parameterized SQL via Kysely under a per-request timeout (`QUERY_TIMEOUT_MS`, default `10000` ms).
6. **Plugin Hooks (`ServerPlugin`):** `onAfterWrite` hook receives committed write events so realtime, workflows, and file storage attach cleanly without modifying core CRUD logic.
7. **Error Boundary (`errorHandler`):** maps `AppError` and Postgres `DatabaseError` codes into a single JSON response shape.

### Core Interfaces

```typescript
export interface RequestActor {
  userId: string | null;
  isAdmin: boolean;
  roleIds: string[];
}

export interface AccessDecision {
  allowed: boolean;
  allowedFields: ReadonlySet<string> | '*';
  rowFilter: FilterNode | null;
  checkFilter: FilterNode | null;
}

export interface ApiErrorResponse {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
}
```

### Error Code Catalog

| HTTP  | Code                   | Meaning                                                                                                                    |
| ----- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `400` | `BAD_REQUEST`          | Malformed query param, invalid JSON, or invalid batch reference                                                            |
| `400` | `UNKNOWN_FIELD`        | Column or relation name does not exist on the target table                                                                 |
| `400` | `INVALID_FILTER`       | Unsupported filter operator or malformed filter tree                                                                       |
| `400` | `INVALID_CURSOR`       | Tampered, expired, or mismatched `after` bookmark                                                                          |
| `400` | `LIMIT_EXCEEDED`       | Nesting depth, field count, or page size exceeds server cap                                                                |
| `401` | `UNAUTHORIZED`         | Invalid or expired credentials                                                                                             |
| `403` | `READ_ONLY_VIEW`       | Write attempted against a Postgres view                                                                                    |
| `403` | `RESERVED_TABLE`       | Attempt to create or mutate reserved `system_` table illegally                                                             |
| `404` | `NOT_FOUND`            | Table or record does not exist OR caller lacks permission                                                                  |
| `409` | `CONFLICT`             | Unique constraint violation (`23505`)                                                                                      |
| `422` | `VALIDATION_ERROR`     | Foreign key (`23503`), not-null (`23502`), check (`23514`), invalid text representation (`22P02`), or policy check failure |
| `503` | `DATABASE_UNAVAILABLE` | Database unreachable or health check failed                                                                                |
| `504` | `QUERY_TIMEOUT`        | Statement exceeded `QUERY_TIMEOUT_MS` (`57014`)                                                                            |
| `500` | `INTERNAL_ERROR`       | Unexpected server failure                                                                                                  |

---

## 2. Database Connection & Schema Introspection

### Environment Configuration

| Variable                   | Default                            | Description                                                                                                              |
| -------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `PORT`                     | `3000`                             | HTTP server port                                                                                                         |
| `DATABASE_URL`             | _(required)_                       | Postgres 14+ connection string                                                                                           |
| `DATABASE_SSL`             | `false`                            | Enable TLS (`true` / `false`)                                                                                            |
| `DATABASE_SSL_CA`          | _(optional)_                       | PEM-encoded CA cert or path                                                                                              |
| `DATABASE_POOL_MAX`        | `20`                               | Max connections in `pg.Pool`                                                                                             |
| `DATABASE_IDLE_TIMEOUT_MS` | `30000`                            | Pool idle client timeout                                                                                                 |
| `DATABASE_SCHEMA`          | `public`                           | Target Postgres schema                                                                                                   |
| `QUERY_TIMEOUT_MS`         | `10000`                            | Per-request SQL timeout                                                                                                  |
| `STARTUP_MAX_RETRIES`      | `5`                                | Startup DB connection retries                                                                                            |
| `STARTUP_RETRY_DELAY_MS`   | `1000`                             | Initial retry delay (exponential backoff)                                                                                |
| `CURSOR_SECRET`            | `dev-cursor-secret-change-in-prod` | HMAC secret used to sign `after` bookmarks                                                                               |
| `DEFAULT_PAGE_LIMIT`       | `100`                              | Default `limit` on list requests                                                                                         |
| `MAX_PAGE_LIMIT`           | `1000`                             | Maximum `limit` on list requests                                                                                         |
| `MAX_NESTING_DEPTH`        | `5`                                | Max relation depth in `fields` or `filter`                                                                               |
| `MAX_FIELDS_PER_REQUEST`   | `100`                              | Max total selected fields across query                                                                                   |
| `CORS_ORIGINS`             | `*`                                | Allowed CORS origins                                                                                                     |
| `BOOTSTRAP_OPEN_ACCESS`    | `true` (until Access module)       | Default full-access policy when `system_policies` is not yet configured; overridden whenever policies/hooks are supplied |

### Type Serialization Rules

- `pg` type parsers configured cleanly so:
  - `int8` (OID `20`) and `int8[]` → serialized as `string` so JavaScript clients never lose 64-bit integer precision.
  - `timestamptz` (OID `1184`) and `timestamp` (OID `1114`) → ISO 8601 UTC string (`YYYY-MM-DDTHH:mm:ss.sssZ`).
  - `json` / `jsonb` → passed through as structured JSON.
  - User-defined Postgres `ENUM` → string.
  - PostGIS `geometry` / `geography` or `point` → GeoJSON / text representation.
  - Unknown Postgres types → string fallback.

### Introspected Schema Model

```typescript
export interface SchemaRegistry {
  schemaName: string;
  tables: ReadonlyMap<string, TableSchema>;
  warnings: SchemaWarning[];
  refreshedAt: string;
}

export interface TableSchema {
  name: string;
  routePath: string; // e.g. "/posts" or "/system/users"
  isSystem: boolean;
  isView: boolean;
  isInternal: boolean; // system_sessions, system_jobs -> never routed
  primaryKey: string[];
  columns: ReadonlyMap<string, ColumnSchema>;
  relations: ReadonlyMap<string, RelationSchema>;
}
```

### Relation Naming Rules

1. **Many-to-one (M2O):**
   - For FK column `author_id` referencing `users(id)`: exposes virtual relation field `author` (stripping `_id` when unambiguous, or `<table>_<column>` on collision) while keeping raw scalar `author_id`.
2. **One-to-many (O2M):**
   - On `users`, reverse of `posts.author_id` exposes `posts` (or `posts_by_author_id` if multiple FKs from `posts` point to `users`).
3. **Many-to-many (M2M):**
   - A table with two FKs connecting `posts` and `tags` (e.g. `post_tags`) exposes `tags` on `posts` and `posts` on `tags` (in addition to direct O2M access to `post_tags`).
4. **Missing Index Warning:**
   - Every FK column list is checked against `pg_index` leading columns; if unindexed, a `MISSING_FK_INDEX` warning is recorded and logged.

---

## 3. Instant REST API Endpoints

### List Records: `GET /:table` (or `GET /system/:table`)

Query parameters:

- `fields`: comma-separated field & nested relation paths, e.g. `id,title,author.id,author.name,comments.id,comments.body` or `*` (all allowed scalar columns at current level).
- `filter`: JSON string format, e.g. `{"_and":[{"published":{"_eq":true}},{"author":{"name":{"_icontains":"ada"}}}]}`.
- `sort`: comma-separated fields, `-` prefix for `DESC`, e.g. `-created_at,id`.
- `limit`: integer (`0..MAX_PAGE_LIMIT`, default `DEFAULT_PAGE_LIMIT`).
- `offset`: integer (`>= 0`, mutually exclusive with `after`).
- `after`: signed bookmark string returned in `meta.next_cursor`.
- `deep`: JSON object for per-relation options, e.g. `{"comments":{"_sort":"-created_at","_limit":3,"_filter":{"approved":{"_eq":true}}}}`.
- `meta`: comma-separated `total_count`, `cursor`.
- `aggregate`: JSON object, e.g. `{"count":["*"],"sum":["views"],"avg":["score"]}` with optional `groupBy=status,author_id`.

Response shape:

```json
{
  "data": [{ "id": "1", "title": "Hello" }],
  "meta": {
    "total_count": 42,
    "next_cursor": "eyJ..."
  }
}
```

### Read Single Record: `GET /:table/:id`

- Supports `fields` and `deep`.
- Returns `{ "data": { ... } }` or `404 NOT_FOUND`.

### Create Record: `POST /:table`

- Body: JSON object of column values.
- Validates columns, enforces create access + after-save check inside a transaction, returns `201` `{ "data": savedRow }`.

### Update Record: `PATCH /:table/:id`

- Body: partial JSON object of column values.
- Enforces row filter + allowed fields + after-save check inside a transaction, returns `200` `{ "data": savedRow }` or `404 NOT_FOUND`.

### Delete Record: `DELETE /:table/:id`

- Enforces row filter inside a transaction, returns `200` `{ "data": deletedRow }` or `404 NOT_FOUND`.

### Batch Writes: `POST /system/batch`

- Body:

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

- Runs all operations sequentially inside **one Postgres transaction** reusing `executeWrite`.
- Any failure rolls back the entire transaction and includes `details.stepIndex` and `details.table` in the error payload.

### Schema Refresh: `POST /system/schema/refresh`

- Re-runs Postgres introspection, atomically swaps the in-memory `SchemaRegistry` and cached OpenAPI document, and returns table count + warnings.

### OpenAPI Spec: `GET /system/openapi.json`

- Returns OpenAPI 3.1 JSON describing all currently exposed user and `/system/*` tables, column schemas, query parameters, batch endpoint, and health endpoint.
