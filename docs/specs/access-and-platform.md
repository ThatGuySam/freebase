# Access, Platform & Deployment Specification

> Status: Current Implementation (✅ V1 Core) · Reference: `docs/specs/design-decisions.md` § Access, § Platform, § Deployment

## 1. Users, Roles & Policies (`system_*` Tables)

All permission configuration lives as data in Postgres inside the target schema (`public` by default), with every foreign key column indexed:

```typescript
export interface SystemUserRow {
  id: string; // UUID
  email: string | null; // unique case-insensitive for human users
  password_hash: string | null;
  kind: 'human' | 'ai';
  is_admin: boolean;
  status: 'active' | 'suspended';
  created_at: string;
  updated_at: string;
}

export interface SystemRoleRow {
  id: string; // UUID
  name: string; // unique
  description: string | null;
  created_at: string;
}

export interface SystemPolicyRow {
  id: string; // UUID
  name: string;
  description: string | null;
  rules: PolicyRuleDefinition[]; // JSONB array of table/action rules
  created_at: string;
}

export interface PolicyRuleDefinition {
  table: string; // e.g. "posts" or "*"
  action: 'read' | 'create' | 'update' | 'delete' | '*';
  fields: '*' | string[];
  rowFilter?: Record<string, unknown> | null;
  checkFilter?: Record<string, unknown> | null;
}
```

Join and internal tables:

- `system_role_policies (id, role_id, policy_id)` — unique `(role_id, policy_id)`, indexed on both columns.
- `system_user_roles (id, user_id, role_id)` — unique `(user_id, role_id)`, indexed on both columns.
- `system_user_policies (id, user_id, policy_id)` — direct grants; deleting a row removes only that direct grant without touching roles.
- `system_sessions (id, user_id, refresh_token_hash, expires_at, created_at)` — internal (`INTERNAL_SYSTEM_TABLES`), never exposed via REST routes.
- `system_password_resets (id, user_id, token_hash, expires_at, used_at, created_at)` — internal (`INTERNAL_SYSTEM_TABLES`), never exposed via REST routes.

### Evaluation Rules

1. Policies are queried per request against Postgres so revoking a role, policy, or session takes effect immediately.
2. Permissions are **allow-only and additive**:
   - Effective rules = rules from `system_user_roles → system_role_policies → system_policies` **union** `system_user_policies → system_policies`.
   - Anything not explicitly granted is denied.
3. "Not allowed" and "not found" return the exact same `404 NOT_FOUND` response on single-record operations and silently filter rows on list operations.
4. No Postgres roles or RLS are used; vanilla Postgres connection pool serves all requests.

### First Admin Bootstrap

- On startup, if `ADMIN_EMAIL` and `ADMIN_PASSWORD` are set and `system_users` has no admin user yet, the server creates the initial `is_admin = true` account idempotently.

---

## 2. Pluggable Sign-In, JWT & Sessions

### Token Lifetimes (Resolved for V1)

- **Access token (`JWT`):** HS256 signed with `JWT_SECRET`, default lifetime `900` seconds (`15` minutes, configurable via `ACCESS_TOKEN_TTL_SECONDS`). Payload contains **only** `{ sub: userId, iat, exp }` — zero DB lookup to verify signature, while user status/policies are resolved per request.
- **Refresh token:** 32-byte cryptographically random token returned to client; SHA-256 hash stored in `system_sessions` with default lifetime `30` days (`REFRESH_TOKEN_TTL_SECONDS = 2592000`). Deleting the `system_sessions` row logs the user out immediately.
- **Password reset token:** 32-byte random token sent via email link; SHA-256 hash stored in `system_password_resets` with default lifetime `1` hour (`PASSWORD_RESET_TTL_SECONDS = 3600`), single-use.

### Auth Endpoints

- `POST /system/login` — `{ provider?: "password", email, password }` → `{ data: { access_token, refresh_token, expires_in, user } }`
- `POST /system/refresh` — `{ refresh_token }` → rotates session token and returns `{ data: { access_token, refresh_token, expires_in } }`
- `POST /system/logout` — `{ refresh_token }` → deletes matching `system_sessions` row, returns `{ data: { success: true } }`
- `POST /system/password-reset/request` — `{ email }` → generates reset token and sends reset link email (always returns `200` so email existence never leaks)
- `POST /system/password-reset/confirm` — `{ token, new_password }` → verifies unused unexpired token, updates password hash, invalidates existing sessions for that user

---

## 3. Platform & Docker Deployment

### Email Configuration

- `EMAIL_TRANSPORT`: `smtp` | `webhook` | `log` (default `log` in dev)
- `EMAIL_FROM`: sender address (default `noreply@localhost`)
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`: standard SMTP transport settings
- `PASSWORD_RESET_URL_BASE`: base URL for reset links (e.g. `http://localhost:3000/reset-password`)

### CORS Configuration

- `CORS_ORIGINS`: `*` (default) or comma-separated list of allowed origins (`https://app.example.com,https://admin.example.com`).

### Docker Image

- Multi-stage Node 20 Alpine `Dockerfile` builds `@baas/filters` and `@baas/server`, prunes dev dependencies, runs as non-root `node` user, exposes `PORT` (`3000`), and wires `HEALTHCHECK` to `GET http://127.0.0.1:3000/system/health`.
