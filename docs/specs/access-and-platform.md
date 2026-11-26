# Access, Sign-In & Deployment Spec

> Status: Current Implementation (✅ Built) · Architecture: [`design-decisions.md`](design-decisions.md)

## 1. Users, Roles & Policies (`system_*` Tables)

Control who can see or change each table, row, and field right in Postgres — no code deploys.

All access data lives in `system_*` tables in the target schema (`public` by default), with every foreign key indexed:

```typescript
export interface SystemUserRow {
  id: string; // UUID
  email: string | null; // unique (case-insensitive) for human users
  password_hash: string | null; // write-only; set via write-only "password" on /system/users; never returned on reads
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
  rules: PolicyRuleDefinition[]; // stored as JSONB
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

### Link & Internal Tables

- `system_role_policies (id, role_id, policy_id)` — attaches policies to a role.
- `system_user_roles (id, user_id, role_id)` — assigns roles to a user.
- `system_user_policies (id, user_id, policy_id)` — direct grant to one user; deleting it leaves their roles alone.
- `system_sessions (id, user_id, refresh_token_hash, expires_at, created_at)` — internal; no HTTP route.
- `system_password_resets (id, user_id, token_hash, expires_at, used_at, created_at)` — internal; no HTTP route.

### How Rules Work

1. **Checked live per request:** Revoking a role, policy, or user takes effect on the next call.
2. **Allow-only:** A user gets the union of their role policies and direct policies. Anything else is denied.
3. **Scoped per rule:** Allowed fields only apply to rows matching that rule's `rowFilter` (and `checkFilter` on writes). Write-only secrets like `password_hash` never come back.
4. **No existence leaks:** "Not allowed" and "not found" both return `404 NOT_FOUND` on single rows; list calls quietly skip disallowed rows.
5. **First admin on boot:** `ADMIN_EMAIL` + `ADMIN_PASSWORD` creates the first admin account if none exists yet.

---

## 2. Sign-In, Tokens & Password Reset

Fast token checks on every request, instant logout when needed.

### Tokens

- **Access token (`15 min` default, `ACCESS_TOKEN_TTL_SECONDS`):** Signed token holding only `{ sub: userId, iat, exp }`. Verified without a session table lookup; user status and policies are still checked per request.
- **Refresh token (`30 days` default, `REFRESH_TOKEN_TTL_SECONDS`):** Random token sent to the client; only its hash lives in `system_sessions`. Delete the row and the session is dead right away.
- **Password reset token (`1 hour` default, `PASSWORD_RESET_TTL_SECONDS`):** Single-use random token emailed in a link; only its hash lives in `system_password_resets`.

### Routes

- `POST /system/users` & `PATCH /system/users/:id` — accepts a write-only `password` field (`8–256` bytes), hashes it on the server, never returns it on reads, and logs out existing sessions when a user's password changes or account is suspended
- `POST /system/login` — `{ email, password }` → `{ data: { access_token, refresh_token, expires_in, user } }`
- `POST /system/refresh` — `{ refresh_token }` → rotates session token, returns `{ data: { access_token, refresh_token, expires_in } }`
- `POST /system/logout` — `{ refresh_token }` → deletes session row, returns `{ data: { success: true } }`
- `POST /system/password-reset/request` — `{ email }` → emails reset link (always returns `200` so callers can't fish for valid emails)
- `POST /system/password-reset/confirm` — `{ token, new_password }` → updates password, burns the reset token, and clears old sessions for that user

---

## 3. Email, CORS & Docker

Configured through env vars, shipped as a single container.

### Outbound Email

- `EMAIL_TRANSPORT` — `smtp`, `webhook`, or `log` (prints to console in dev).
- `EMAIL_FROM` — sender address (default `noreply@localhost`).
- `PASSWORD_RESET_URL_BASE` — base link for reset emails (e.g. `https://app.example.com/reset-password`).
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` — mail server settings.
- `EMAIL_WEBHOOK_URL` — endpoint when using `webhook`.

### Browser Origins (CORS)

- `CORS_ORIGINS` — `*` by default, or comma-separated origins (`https://app.example.com,https://admin.example.com`).

### Container Image

- Multi-stage Node 20 Alpine `Dockerfile`. Strips dev dependencies, runs as non-root `node` on `PORT` (`3000`), and wires `HEALTHCHECK` to `GET /system/health`.

---

## Planned Next

- Long-lived revocable API tokens for people and AI users
- Magic links, Google, GitHub, Clerk, and enterprise SSO
- Expiring policy grants and approval flows
