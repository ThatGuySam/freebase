# Auth, Users & Permissions

Who can sign in and which rows or columns they can touch lives as plain data inside `system_*` tables in Postgres. Edit roles and policies live over HTTP — changes take effect on the very next request with zero redeploys, passwords never come back on reads, and unauthorized single-row calls look identical to `404 NOT_FOUND`.

---

## Platform Tables (`system_*`)

On boot (when `ENABLE_SYSTEM_TABLES=true`, the default), the server ensures these indexed tables exist in `DATABASE_SCHEMA` (`public` by default):

| Table                    | HTTP Route              | Purpose                                                                      |
| ------------------------ | ----------------------- | ---------------------------------------------------------------------------- |
| `system_users`           | `/system/users`         | Human and AI accounts (`id`, `email`, `kind`, `is_admin`, `status`)          |
| `system_roles`           | `/system/roles`         | Named permission groups (including optional `"public"` role)                 |
| `system_policies`        | `/system/policies`      | Reusable JSONB `rules` arrays                                                |
| `system_role_policies`   | `/system/role_policies` | Links policies to roles                                                      |
| `system_user_roles`      | `/system/user_roles`    | Assigns roles to users                                                       |
| `system_user_policies`   | `/system/user_policies` | Direct policy grants to individual users                                     |
| `system_api_tokens`      | `/system/api_tokens`    | Revocable API token metadata (`id`, `user_id`, `name`, `token_prefix`)       |
| `system_files`           | `/system/files`         | Uploaded file metadata (`id`, `filename_download`, `mime_type`, etc.)        |
| `system_settings`        | `/system/settings`      | Global platform singleton (`websockets_enabled`, default `true`)             |
| `system_tables`          | `/system/tables`        | Auto-synced per-table WebSocket toggles (`id`, `name`, `websockets_enabled`) |
| `system_sessions`        | _(internal — no route)_ | Hashed refresh tokens (`refresh_token_hash`, `expires_at`)                   |
| `system_password_resets` | _(internal — no route)_ | Single-use hashed reset tokens (`token_hash`, `expires_at`, `used_at`)       |
| `system_relations`       | _(internal — no route)_ | Registered `many-to-any` polymorphic links                                   |

---

## First-Boot Admin & Managing Users

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in your environment before first boot. If no admin user (or matching email) exists yet, the server creates an active `is_admin: true` account automatically.

### Creating and Updating Users (`/system/users`)

Pass a plain `password` (`8–256` UTF-8 bytes) on `POST /system/users` or `PATCH /system/users/:id`. The server hashes it with `scrypt` into `password_hash` and strips both `password` and `password_hash` from every read, write response, post-write hook, and OpenAPI schema:

```bash
curl -s -X POST http://localhost:3000/system/users \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "email": "sam@example.com",
    "password": "strong-password-123",
    "kind": "human"
  }'
```

- **Instant session kill:** Changing a user's `password` or setting `"status": "suspended"` via `PATCH /system/users/:id` deletes all of their `system_sessions` rows in the same transaction, logging browser refresh sessions out right away (`system_api_tokens` stay valid across password changes like personal access tokens so scripts and CI pipelines don't break). Suspended users immediately fail both JWT and `baas_...` API-token checks on the very next call (`401 UNAUTHORIZED`).
- **`human` vs `ai` users:** `"kind": "human"` accounts sign in with case-insensitive unique emails and passwords. `"kind": "ai"` accounts represent bots, scripts, and MCP agents — they cannot use password login, authenticate via revocable `baas_...` API tokens, and run strictly under whatever roles and policies you grant them.

---

## Sign-In, Refresh Sessions & Password Reset

### Sign In: `POST /system/login`

Returns a signed 15-minute access token (`ACCESS_TOKEN_TTL_SECONDS`, default `900`, holding only `{ sub, iat, exp }`) and a 30-day rotating refresh token (`REFRESH_TOKEN_TTL_SECONDS`, default `2592000`):

```bash
curl -s -X POST http://localhost:3000/system/login \
  -H "Content-Type: application/json" \
  -d '{"email": "sam@example.com", "password": "strong-password-123"}'
```

```json
{
  "data": {
    "access_token": "eyJhbGciOi...",
    "refresh_token": "8fK2...",
    "expires_in": 900,
    "user": {
      "id": "d290f1ee-6c54-4b01-90e6-d701748f0851",
      "email": "sam@example.com",
      "kind": "human",
      "is_admin": false
    }
  }
}
```

### Rotate Tokens & Log Out

Swap a refresh token for a fresh pair (atomically deleting the old session hash and inserting a new one), or end the session immediately:

```bash
curl -s -X POST http://localhost:3000/system/refresh \
  -H "Content-Type: application/json" \
  -d '{"refresh_token": "8fK2..."}'
```

```bash
curl -s -X POST http://localhost:3000/system/logout \
  -H "Content-Type: application/json" \
  -d '{"refresh_token": "8fK2..."}'
```

### Password Reset Flow

1. **Request a reset link:** `POST /system/password-reset/request` sends `${PASSWORD_RESET_URL_BASE}?token=<token>` (valid for `PASSWORD_RESET_TTL_SECONDS`, default `1 hour`, with a 60-second cooldown per user). Always returns `200 { "data": { "success": true } }` even if the email doesn't exist so callers can't probe valid accounts:

```bash
curl -s -X POST http://localhost:3000/system/password-reset/request \
  -H "Content-Type: application/json" \
  -d '{"email": "sam@example.com"}'
```

2. **Confirm new password:** `POST /system/password-reset/confirm` hashes the new password (`8–256` bytes), burns the single-use reset token, and clears all existing `system_sessions` refresh sessions for that user (leaving any `baas_...` API tokens intact until explicitly revoked or the user is suspended):

```bash
curl -s -X POST http://localhost:3000/system/password-reset/confirm \
  -H "Content-Type: application/json" \
  -d '{"token": "reset-token-from-email", "new_password": "new-strong-password-456"}'
```

---

## Revocable API Tokens (`baas_...`)

Short 15-minute JWTs fit browser sessions that rotate refresh tokens, while AI agents (Cursor, Claude Desktop), CLI tools, and CI jobs need a revocable Bearer token that doesn't expire mid-task.

Mint a `baas_...` API token with `POST /system/api-tokens`. Admins can mint tokens for any `"ai"` or `"human"` `user_id`; signed-in human users can also mint personal tokens for their own scripts and CI pipelines by omitting `user_id` (or passing their own ID):

```bash
curl -s -X POST http://localhost:3000/system/api-tokens \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "user_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    "name": "cursor-triage-agent",
    "expires_in_seconds": 7776000
  }'
```

- **Shown once, hashed at rest:** The plaintext `baas_...` token is returned **only** in the `201` creation response. Postgres stores only `token_prefix` (for identification) and a write-only SHA-256 `token_hash` in `system_api_tokens`, bumping `last_used_at` as requests arrive.
- **Same Bearer header everywhere:** Pass `Authorization: Bearer baas_...` to any REST route, `GET /system/openapi.json` (and the top bar in `GET /system/docs`), `POST /system/mcp`, or the local `@baas/mcp` stdio bridge (`BAAS_API_TOKEN`).
- **Instant revocation:** List metadata rows at `GET /system/api_tokens` and revoke any token immediately with `DELETE /system/api_tokens/:id` (direct `POST` on `/system/api_tokens` is blocked so tokens are only ever minted through `POST /system/api-tokens`). Password resets clear browser `system_sessions` without breaking active API tokens, while suspending a user blocks all of their API tokens on the very next request.

See [`ai-mcp.md`](ai-mcp.md) for the step-by-step AI user + MCP setup guide.

---

## Allow-Only Roles & Policies

Every policy in `system_policies` holds a JSON array of rule objects:

```typescript
interface PolicyRuleDefinition {
  table: string; // e.g. "posts" or "*" (user tables only!)
  action: 'read' | 'create' | 'update' | 'delete' | '*';
  fields: '*' | string[];
  rowFilter?: Record<string, unknown> | null;
  checkFilter?: Record<string, unknown> | null;
}
```

### How Rules Combine

- **Additive allow-only:** A signed-in user receives the union of their roles (`system_user_roles` → `system_role_policies`), direct grants (`system_user_policies`), and any `"public"` role policies. Removing a direct grant in `system_user_policies` leaves their roles intact.
- **The `"public"` role:** Create a role in `/system/roles` with `"name": "public"` and attach policies via `/system/role_policies` to grant anonymous (and signed-in) callers read or create access on specific tables and fields. (Keep `BOOTSTRAP_OPEN_ACCESS=false` anywhere outside local no-auth prototyping.)
- **Wildcard `"table": "*"` protects `system_*`:** `"table": "*"` matches **user tables only** — it never opens `system_users`, `system_roles`, `system_policies`, `system_api_tokens`, `system_files`, `system_settings`, or `system_tables`. Granting non-admin access to a `system_*` table requires naming that `system_*` table explicitly.

### `rowFilter` vs After-Save `checkFilter`

- **`rowFilter`** decides which existing rows a caller can see, update, or delete.
- **`checkFilter`** runs inside the transaction _after_ an `INSERT` or `UPDATE` and rolls back with `422 VALIDATION_ERROR` if the saved row breaks the rule (for example, stopping a user from assigning `owner_id` to someone else or marking their own post `"featured": true`).
- When a rule uses `"action": "*"` with `rowFilter` and omits `checkFilter`, `create` enforces `rowFilter` as `checkFilter` automatically. On `update`, both the before-save `rowFilter` and after-save `checkFilter` must pass under the **same** policy rule so two narrow rules can't be chained into an unintended edit.

```bash
curl -s -X POST http://localhost:3000/system/policies \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "author-posts",
    "rules": [
      {
        "table": "posts",
        "action": "read",
        "fields": ["id", "title", "slug", "status", "author_id"],
        "rowFilter": {
          "_or": [
            { "status": { "_equals": "published" } },
            { "author_id": { "_equals": "$CURRENT_USER" } }
          ]
        }
      },
      {
        "table": "posts",
        "action": "update",
        "fields": ["title", "slug", "status"],
        "rowFilter": { "author_id": { "_equals": "$CURRENT_USER" } },
        "checkFilter": {
          "_and": [
            { "author_id": { "_equals": "$CURRENT_USER" } },
            { "status": { "_in": ["draft", "published"] } }
          ]
        }
      }
    ]
  }'
```

### Per-Rule Field Masking

Field lists stay scoped to the rows each rule matches. Suppose a user has two `read` rules on `employees`:

1. Own row (`id = $CURRENT_USER`): `fields: ["id", "name", "salary"]`
2. Everyone else (`rowFilter: null`): `fields: ["id", "name"]`

Listing `/employees?fields=id,name,salary` returns `salary` on the caller's own row and masks `salary: null` on every other row. The exact same per-rule mask applies inside write responses, `filter`, `sort`, cursor bookmarks, `aggregate` summaries, and polymorphic joins — so callers can't infer masked values by sorting or filtering on them.

---

## Caller-Scoped Docs & `404` Privacy

- **Caller-scoped `GET /system/openapi.json` (and `/system/docs`):** Generates a live OpenAPI 3.1 spec filtered to the caller's permissions — hiding tables, endpoints, and columns they aren't allowed to touch. Paste a Bearer JWT or `baas_...` API token into the top bar of `/system/docs` to reload the browser explorer with that caller's allowed routes and Try-It credentials.
- **`404` privacy rail:** Unauthorized `GET`, `PATCH`, or `DELETE /:table/:id` calls return the exact same `404 NOT_FOUND` payload whether the row is forbidden or does not exist.

## Next Steps

- **Connect AI agents with `"ai"` users and MCP:** [`ai-mcp.md`](ai-mcp.md)
- **Lock down production secrets, SSL, CORS, and email:** [`deploying.md`](deploying.md)
- **Check every `system_*` column and auth setting:** [`reference.md`](reference.md) or `GET /system/docs`
