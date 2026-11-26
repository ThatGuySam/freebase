# Access, Sign-In & Deployment Spec

> Status: Current Implementation (✅ Built) · Architecture overview: [`design-decisions.md`](design-decisions.md)

## 1. Users, Roles & Policies (`system_*` Tables)

> **Job:** Let admins control exactly who can see or change each table, row, and field — live in the database, with zero code changes.

All access data lives in `system_*` tables inside the target schema (`public` by default), with every foreign key indexed:

```typescript
export interface SystemUserRow {
  id: string; // UUID
  email: string | null; // unique (case-insensitive) for human users
  password_hash: string | null; // write-only; never returned on reads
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
- `system_user_policies (id, user_id, policy_id)` — grants a policy straight to one user; removing it leaves their roles untouched.
- `system_sessions (id, user_id, refresh_token_hash, expires_at, created_at)` — internal only; never exposed over HTTP.
- `system_password_resets (id, user_id, token_hash, expires_at, used_at, created_at)` — internal only; never exposed over HTTP.

### How Rules Are Checked

1. **Checked live on every request:** Revoking a role, policy, or user status takes effect right away.
2. **Allow-only and additive:** A user gets the combined permissions of their assigned roles plus their direct policies. Anything not granted is denied.
3. **Rule-scoped field safety:** Each rule's allowed fields only apply to rows matching that rule's `rowFilter` (and `checkFilter` on writes). Write-only secrets like `password_hash` are stripped everywhere.
4. **No existence leaks:** Unauthorized single-row calls return `404 NOT_FOUND`; unauthorized rows on list calls are quietly filtered out.
5. **First admin on boot:** Setting `ADMIN_EMAIL` and `ADMIN_PASSWORD` creates the initial admin account automatically if none exists yet.

---

## 2. Sign-In, Tokens & Password Reset

> **Job:** Keep sign-in fast on every request while letting users or admins revoke sessions immediately.

### Token Lifetimes & Tradeoffs

- **Access token (`15 min` default, `ACCESS_TOKEN_TTL_SECONDS`):** Signed token carrying only `{ sub: userId, iat, exp }`. Fast to verify without a session lookup, while user status and policies stay fresh per request.
- **Refresh token (`30 days` default, `REFRESH_TOKEN_TTL_SECONDS`):** Random token returned to the client; only its hash is saved in `system_sessions`. Deleting the row ends the session right away.
- **Password reset token (`1 hour` default, `PASSWORD_RESET_TTL_SECONDS`):** Single-use random token sent by email; only its hash is saved in `system_password_resets`.

### Sign-In Routes

- `POST /system/login` — `{ email, password }` → `{ data: { access_token, refresh_token, expires_in, user } }`
- `POST /system/refresh` — `{ refresh_token }` → rotates session token and returns `{ data: { access_token, refresh_token, expires_in } }`
- `POST /system/logout` — `{ refresh_token }` → deletes session row and returns `{ data: { success: true } }`
- `POST /system/password-reset/request` — `{ email }` → emails reset link (always returns `200` so attackers cannot check which emails exist)
- `POST /system/password-reset/confirm` — `{ token, new_password }` → sets new password, marks token used, and logs out old sessions for that user

---

## 3. Email, Browser Origins & Docker Deploy

> **Job:** Ship and configure the whole server with environment variables and one container image.

### Outbound Email

- `EMAIL_TRANSPORT` — `smtp` (mail server), `webhook` (HTTP email API), or `log` (prints to console in local dev).
- `EMAIL_FROM` — sender address (default `noreply@localhost`).
- `PASSWORD_RESET_URL_BASE` — base link sent in reset emails (e.g. `https://app.example.com/reset-password`).
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` — SMTP server credentials.
- `EMAIL_WEBHOOK_URL` — target URL when using `webhook` delivery.

### Browser Origins (CORS)

- `CORS_ORIGINS` — `*` by default, or comma-separated allowed origins (`https://app.example.com,https://admin.example.com`).

### Production Container

- Multi-stage Node 20 Alpine `Dockerfile` compiles packages, strips dev-only dependencies, runs as a non-root `node` user on `PORT` (`3000`), and checks `GET /system/health` automatically.

---

## Planned Next

- Long-lived revocable API tokens for human and AI users
- Magic links, Google, GitHub, Clerk, and enterprise SSO sign-in
- Expiring policy grants and approval workflows
