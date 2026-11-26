---
description: "Deployment architecture - Docker image and environment configuration"
alwaysApply: true
---

# Deployment Architecture

## Shape

- Ships as a **Docker image**; all config through **environment variables**.
- Docker or a load balancer pings the **health check**, which also pings the database.
- Startup retries the database, then fails with a clear error. Shutdown is graceful.

## Environment Variables (v1)

- `DATABASE_URL` — the Postgres to serve
- SSL on/off + optional CA certificate
- Connection pool size + idle timeout (sensible defaults)
- First admin account credentials (used on first start only)
- Email: SMTP or provider settings (password reset)
- CORS allowed origins

Exact variable names are decided when each feature is built; document every one.

## Rules

- **Branch strategy:** not decided yet — confirm before wiring CI deploys.
- **No config in code.** Anything an operator sets goes through env; anything an admin edits at runtime lives in `system_` tables.
- **Test against real Postgres** (integration suite) before pushing.
