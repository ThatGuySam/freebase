---
description: "Tech stack and code standards"
alwaysApply: true
---

# Engineering Standards

## Tech Stack

- **Server:** TypeScript on Node
- **Database:** Postgres 14+ only, via `pg` (node-postgres) + Kysely
- **Admin UI:** React
- **Tests:** integration tests against a real Postgres (CI spins one up)
- **Deploy:** Docker image, config through environment variables

## Code Style

- Strictly typed TypeScript
- Descriptive variables: `isLoading`, `hasError`
- Named exports
- Interfaces over types, maps over enums
- Lowercase-with-dashes directories: `query-engine`
- File order: export → subcomponents → helpers → types

## Server

- Every request goes through the same access check before the query or write engine — no bypass routes
- All SQL built through Kysely; user input and filter variables are always parameters, never string-concatenated
- One core write function; batch and nested writes reuse it
- Pooler-safe: no reliance on session-level settings (`SET`, temp tables, advisory session locks)
- Every query runs under a per-request timeout
- Large IDs serialized as strings; dates as ISO 8601

## Database

- Platform tables live in the user's schema, prefixed `system_`
- Config is stored as data in `system_` tables, not as code
- No database roles or row-level security — permissions are enforced by the server
- Index every column used for relations or lookups in `system_` tables

## Documentation & Specs

- Design source of truth: `docs/architecture.md` (with guides in `docs/` and generated reference in `docs/reference.md`)
- Keep specs concise - remove sections that don't apply
- Clear separation: "Current Implementation (✅ Built)" vs "Planned / Brainstorm"
- Data models as TypeScript interfaces
- No duplicate information across sections
