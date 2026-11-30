# Triggers & Automations

Catch database writes, auth events, cron schedules, and custom automation endpoints in Postgres — and hand off workflow steps to external tools (AWS Lambda, Hatchet, Mastra, Cloudflare Workers, or any HTTP service) with automatic retries and dynamic user or bot permissions.

No built-in workflow DSL, no custom Docker builds, and no Redis. Trigger rules and delivery logs live as plain rows in `system_triggers` and `system_jobs`.

```text
Write / Auth / Cron / POST /system/automations/:idOrSlug
  → Match Trigger & Filter/Mask Data Under Target User's Policy
  → Save Job in Postgres (system_jobs)
  → Deliver Signed Event + Fresh Short-Lived Token → External Workflow
```

---

## How It Works

1. **One pipeline for four trigger sources:**
   - **`data`:** Fires inside the same Postgres transaction when rows are created, updated (with optional changed-column checks), or deleted on a watched table and match an optional `@baas/filters` JSON filter.
   - **`auth`:** Fires when a user signs in (`login`), ends a session (`logout`), or completes a password reset (`password_reset`).
   - **`schedule`:** Fires on a standard 5-field UTC cron expression (`0 2 * * *`), coordinated in Postgres so restarts never double-fire a minute slot.
   - **`endpoint`:** Exposes `POST /system/automations/:idOrSlug` (callable by UUID or custom `slug`), gated by policies, sign-in, or an incoming webhook secret, running in either `async` (`202` queued) or `sync` (`200` direct reply) mode.
2. **Never-drop delivery in Postgres (`system_jobs`):** Async triggers write a job row in Postgres alongside the event and wake the background delivery worker right away. If the target URL is down or the server restarts mid-flight, Postgres retries with exponential backoff up to `max_attempts`, and admins can inspect or replay failed jobs over HTTP.
3. **Dynamic permissions per run:** Each trigger chooses who the external workflow acts as — the caller who caused the event (`"actor"`), a dedicated bot/service account (`"user"`), or `"none"`.
   - **Outbound masking:** On `data` events, both `record` and `previous_record` run through that user's live `read` rules and column masks before leaving the server. If that user isn't allowed to read the row, the trigger skips it.
   - **Fresh callback token:** At delivery time, the worker mints a short-lived JWT (`token_ttl_sec`, default `10 minutes`) for that user (never stored at rest in `system_jobs`), so the external workflow can call back into REST, `/system/batch`, `/system/files/upload`, or `/system/mcp` under live permissions.
4. **Three-layer infinite loop protection:**
   - **Self-reentry block:** Callback tokens carry signed ancestor trigger IDs (`trg_ids`). Writes made with a trigger's token never re-fire a trigger already in that chain.
   - **Max chain depth:** Callback tokens track hop depth (`trg_depth`). Once a trigger chain reaches `TRIGGERS_MAX_CHAIN_DEPTH` (default `3`), further downstream triggers are suppressed.
   - **Changed-column check (`watch_columns`):** On `update` triggers, setting `watch_columns` (such as `["status"]`) ignores edits where none of those columns changed between `previous_record` and `record`.

---

## Database Schema (`system_triggers` & `system_jobs`)

When `ENABLE_SYSTEM_TABLES=true` (default), the server bootstraps both tables and their indexes in `DATABASE_SCHEMA`:

### 1. `system_triggers` (`/system/triggers`)

```sql
CREATE TABLE IF NOT EXISTS system_triggers (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                text NOT NULL,
  slug                text UNIQUE,
  enabled             boolean NOT NULL DEFAULT true,
  kind                text NOT NULL CHECK (kind IN ('data', 'auth', 'schedule', 'endpoint')),
  table_name          text,
  actions             text[],
  filter              jsonb,
  watch_columns       text[],
  cron                text,
  endpoint_auth       text NOT NULL DEFAULT 'policy' CHECK (endpoint_auth IN ('public', 'authenticated', 'policy', 'secret')),
  endpoint_mode       text NOT NULL DEFAULT 'async' CHECK (endpoint_mode IN ('async', 'sync')),
  webhook_secret_hash text,
  run_as              text NOT NULL DEFAULT 'actor' CHECK (run_as IN ('actor', 'user', 'none')),
  run_as_user_id      uuid REFERENCES system_users(id) ON DELETE SET NULL,
  token_ttl_sec       integer NOT NULL DEFAULT 600 CHECK (token_ttl_sec >= 10 AND token_ttl_sec <= 86400),
  target_url          text NOT NULL,
  signing_secret      text NOT NULL,
  max_attempts        integer NOT NULL DEFAULT 5 CHECK (max_attempts >= 1 AND max_attempts <= 20),
  timeout_ms          integer NOT NULL DEFAULT 10000 CHECK (timeout_ms >= 500 AND timeout_ms <= 30000),
  last_scheduled_at   timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
```

- **Secret handling:**
  - `signing_secret` and `webhook_secret_hash` are strictly write-only — never returned on reads, filterable, or included in OpenAPI response schemas.
  - For `endpoint_auth: "secret"`, pass plaintext `"webhook_secret"` (`>= 8` bytes) on `POST /system/triggers` or `PATCH /system/triggers/:id`. The server stores only its SHA-256 hash in `webhook_secret_hash` and strips `webhook_secret` from responses.
- **Validation per `kind`:**
  - `kind: "data"` requires `table_name` (any writable user table or exposed `system_*` table except `system_jobs`) and non-empty `actions` from `["create", "update", "delete"]`. Optional `filter` is validated with `@baas/filters`, and optional `watch_columns` must exist on `table_name`.
  - `kind: "auth"` requires non-empty `actions` from `["login", "logout", "password_reset"]`.
  - `kind: "schedule"` requires a valid 5-field UTC `cron` expression (`minute hour day-of-month month day-of-week`) and `run_as` set to `"user"` (with `run_as_user_id`) or `"none"`.
  - `kind: "endpoint"` validates optional `slug` (`^[a-z0-9]+(?:-[a-z0-9]+)*$`, `1–64` chars, non-UUID) and requires `webhook_secret` when `endpoint_auth` is `"secret"`.
  - `run_as: "user"` always requires an active `run_as_user_id`.

### 2. `system_jobs` (`/system/jobs`)

```sql
CREATE TABLE IF NOT EXISTS system_jobs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger_id       uuid NOT NULL REFERENCES system_triggers(id) ON DELETE CASCADE,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  event_type       text NOT NULL,
  actor_user_id    uuid REFERENCES system_users(id) ON DELETE SET NULL,
  target_user_id   uuid REFERENCES system_users(id) ON DELETE SET NULL,
  trigger_depth    integer NOT NULL DEFAULT 1,
  trigger_chain    text[] NOT NULL DEFAULT '{}'::text[],
  payload          jsonb NOT NULL,
  response_body    jsonb,
  attempt          integer NOT NULL DEFAULT 0,
  max_attempts     integer NOT NULL DEFAULT 5,
  next_run_at      timestamptz NOT NULL DEFAULT now(),
  locked_at        timestamptz,
  last_status_code integer,
  last_error       text,
  completed_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
```

- **Queue integrity guardrails:**
  - `GET /system/jobs` and `GET /system/jobs/:id` support standard filtering, sorting, and pagination under normal `AccessGate` rules (admin-only by default).
  - Direct `POST /system/jobs` and `PATCH /system/jobs*` return `400 BAD_REQUEST` (jobs are created only by triggers).
  - `POST /system/jobs/:id/retry` resets a `"failed"` job back to `"pending"` (`attempt = 0`, `next_run_at = now()`, `last_error = null`) and wakes the worker immediately (`409 CONFLICT` if the job is not `"failed"`).
  - `DELETE /system/jobs/:id` and `DELETE /system/jobs?filter=...` clean up finished jobs, returning `409 CONFLICT` if any targeted job currently has `status = 'running'`.

---

## HTTP Routes

### 1. Manage Triggers: `/system/triggers`

Standard CRUD at `GET`, `POST`, `DELETE /system/triggers` and `GET`, `PATCH`, `DELETE /system/triggers/:id` (plus `PATCH /system/triggers?filter=...` to enable or pause matching triggers in bulk). Governed by `AccessGate` (`system_triggers` defaults to admin-only).

### 2. Invoke Custom Automation Endpoints: `POST /system/automations/:idOrSlug`

Looks up an enabled `kind = 'endpoint'` trigger by UUID `id` or `slug`. Disabled, missing, or unauthorized calls all return `404 NOT_FOUND`.

#### Access Modes (`endpoint_auth`)

- **`"policy"` (default):** Admins are allowed; non-admins must match a `system_policies` rule on `"table": "system_automations"`, `"action": "create"` whose `rowFilter` / `checkFilter` matches `{ id, slug, name }`:
  ```json
  {
    "table": "system_automations",
    "action": "create",
    "fields": "*",
    "rowFilter": { "slug": { "_equals": "refund-order" } }
  }
  ```
- **`"authenticated"`:** Any signed-in active user (`Bearer` JWT or `baas_...` token).
- **`"public"`:** Anonymous and signed-in callers alike.
- **`"secret"`:** Caller must pass the trigger's secret in `X-Automation-Secret: <secret>` (or `Authorization: Bearer <secret>`), verified in constant time against `webhook_secret_hash`.

#### Execution Modes (`endpoint_mode`)

- **`"async"` (default):** Enqueues a `system_jobs` row (`event_type: "endpoint.invoke"`) containing `{ body, query }` and returns `202 Accepted` immediately:
  ```json
  {
    "data": {
      "job_id": "6f9d2b14-4e81-4f9b-9a22-7c0e5a1d3b44",
      "status": "pending"
    }
  }
  ```
- **`"sync"`:** Mints the callback token and sends the signed `POST` directly to `target_url` (capped at `min(timeout_ms, 10000)` ms without holding a Postgres connection open), records the finished `"completed"` or `"failed"` row in `system_jobs`, and returns `200 OK`:
  ```json
  {
    "data": {
      "job_id": "6f9d2b14-4e81-4f9b-9a22-7c0e5a1d3b44",
      "status": "completed",
      "result": { "ok": true }
    }
  }
  ```
  - Non-`2xx` responses from `target_url` return `502 UPSTREAM_ERROR`; timeouts return `504 QUERY_TIMEOUT`.

### 3. Inspect, Retry & Prune Jobs: `/system/jobs`

- `GET /system/jobs` & `GET /system/jobs/:id` — Filter by `status`, `trigger_id`, `event_type`, or `created_at`.
- `POST /system/jobs/:id/retry` — Replay a `"failed"` delivery right away.
- `DELETE /system/jobs/:id` & `DELETE /system/jobs?filter=...` — Delete `"completed"`, `"failed"`, or `"pending"` jobs (blocks `"running"` jobs with `409 CONFLICT`).

---

## Outbound Event Contract

Every outbound `POST` to `target_url` sends a UTF-8 JSON body with these headers:

| Header                 | Value                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Content-Type`         | `application/json`                                                                                                                                |
| `X-Baas-Event-Id`      | `<job_uuid>` (stable across retries for deduplication)                                                                                            |
| `X-Baas-Event`         | `data.create` \| `data.update` \| `data.delete` \| `auth.login` \| `auth.logout` \| `auth.password_reset` \| `schedule.tick` \| `endpoint.invoke` |
| `X-Baas-Timestamp`     | Unix timestamp in seconds (`1796070000`)                                                                                                          |
| `X-Baas-Signature`     | `t=<timestamp>,v1=<hex_hmac_sha256(timestamp + "." + rawBody)>`                                                                                   |
| `X-Baas-Signature-256` | `<hex_hmac_sha256(rawBody)>` (compatible out of the box with Hatchet Generic HMAC and GitHub-style verifiers)                                     |

### JSON Envelope

```typescript
interface OutboundTriggerEnvelope {
  id: string; // system_jobs.id (stable across retries)
  event:
    | 'data.create'
    | 'data.update'
    | 'data.delete'
    | 'auth.login'
    | 'auth.logout'
    | 'auth.password_reset'
    | 'schedule.tick'
    | 'endpoint.invoke';
  occurred_at: string; // ISO 8601 UTC timestamp
  trigger: {
    id: string;
    name: string;
    slug: string | null;
    kind: 'data' | 'auth' | 'schedule' | 'endpoint';
  };
  actor: {
    id: string | null;
    kind: 'human' | 'ai' | null;
  };
  auth: {
    baas_url: string;
    user_id: string;
    token: string;
    expires_at: string;
  } | null;
  data: Record<string, unknown>;
}
```

### Event `data` Shapes by Trigger Kind

- **`data.create` / `data.update` / `data.delete`:**
  ```json
  {
    "table": "tasks",
    "action": "update",
    "record": { "id": "42", "title": "Ship triggers", "status": "done" },
    "previous_record": { "id": "42", "title": "Ship triggers", "status": "open" }
  }
  ```
  (`previous_record` is populated on `update` and `null` on `create` and `delete`. On `delete`, `record` holds the deleted row filtered/masked under the target actor's `read` policy.)
- **`auth.login` / `auth.logout` / `auth.password_reset`:**
  ```json
  {
    "action": "login",
    "user_id": "d290f1ee-6c54-4b01-90e6-d701748f0851"
  }
  ```
- **`schedule.tick`:**
  ```json
  {
    "cron": "0 2 * * *",
    "scheduled_for": "2026-12-01T02:00:00.000Z"
  }
  ```
- **`endpoint.invoke`:**
  ```json
  {
    "body": { "order_id": "42" },
    "query": {}
  }
  ```

---

## Retries, Crash Recovery & Environment Variables

- **Claiming jobs safely:** Background workers claim due jobs (`status = 'pending' AND next_run_at <= now()`) or stale crashed jobs (`status = 'running' AND locked_at <= now() - TRIGGERS_STALE_LOCK_MS`) using `FOR UPDATE SKIP LOCKED`, so even multiple server instances never double-deliver the same attempt.
- **Retry backoff:** Any `2xx` response marks the job `"completed"`. Network errors, timeouts, or non-`2xx` statuses increment `attempt`; if `attempt < max_attempts`, `status` returns to `"pending"` with exponential backoff `min(300, 2^(attempt - 1) * 2)` seconds (`2s`, `4s`, `8s`, `16s`...); otherwise `status` becomes `"failed"`.
- **Inactive target user cutoff:** If a trigger is configured to run as a user (`"actor"` or `"user"`) and that user has been suspended or deleted before delivery, the job fails immediately without calling `target_url`.

| Env Var                     | Default                   | Purpose                                                                                  |
| --------------------------- | ------------------------- | ---------------------------------------------------------------------------------------- |
| `BAAS_PUBLIC_URL`           | `http://localhost:<PORT>` | Base URL sent in `auth.baas_url` so external workflows know where to call back.          |
| `TRIGGERS_WORKER_ENABLED`   | `true`                    | Starts the background Postgres delivery and cron loop on server boot.                    |
| `TRIGGERS_POLL_INTERVAL_MS` | `1000`                    | Poll interval in milliseconds for due retries, stale locks, and cron ticks.              |
| `TRIGGERS_CONCURRENCY`      | `5`                       | Maximum concurrent outbound HTTP deliveries per server process.                          |
| `TRIGGERS_STALE_LOCK_MS`    | `60000`                   | Milliseconds before a `"running"` job from a crashed process is reclaimed.               |
| `TRIGGERS_MAX_CHAIN_DEPTH`  | `3`                       | Maximum nested trigger-to-trigger callback depth before suppressing downstream triggers. |
