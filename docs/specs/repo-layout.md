# Repository Layout Specification

> Status: Current Implementation (✅ Built in V1 Scaffold) · Reference: `docs/specs/design-decisions.md` § Project

## Goals

1. Keep the Node + Express + TypeScript server clean, modular, and testable in isolation.
2. Share pure logic (like the shared filter AST and types) across the server, future React admin grid, CLI, and MCP server without circular dependencies.
3. Run fast unit checks and real-Postgres integration suites from root `pnpm build` and `pnpm test`.

## Workspace Structure

```text
/
├── apps/
│   └── admin/                 # Planned: React admin UI (data grid + React Flow schema editor)
├── packages/
│   ├── filters/               # ✅ Shared filter parser, validator & AST types
│   ├── server/                # ✅ Express + TypeScript + Kysely + pg Instant REST API server
│   │   └── src/
│   │       ├── app.ts                 # Express app factory & middleware pipeline
│   │       ├── index.ts               # CLI / process entrypoint with graceful shutdown
│   │       ├── config/                # Env var parsing & defaults
│   │       ├── db/                    # pg Pool + Kysely instance + timeout runner
│   │       ├── schema/                # Live Postgres introspection & relation detection
│   │       ├── auth/                  # Identity extraction & pluggable auth context
│   │       ├── access/                # Unified access-check gate & policy evaluator
│   │       ├── query-engine/          # Kysely dynamic SELECT, filters, relations, cursors, aggregates
│   │       ├── write-engine/          # Single core write executor + transactional batch runner
│   │       ├── openapi/               # Live OpenAPI 3.1 generator from introspected schema
│   │       ├── plugins/               # Lifecycle hooks for future realtime, workflows, storage
│   │       ├── routes/                # /system/* routes + dynamic /:table CRUD router
│   │       ├── errors/                # AppError, error catalog, Postgres error mapper
│   │       └── middleware/            # Request logger, JSON body handling, error boundary
│   ├── test-harness/          # ✅ Real-Postgres integration harness (Docker / DATABASE_URL)
│   ├── cli/                   # Planned: CLI management tool
│   └── mcp/                   # Planned: Dedicated AI user MCP server
├── docs/
│   ├── CHANGELOG.md
│   ├── TODO-DONE.md
│   └── specs/
│       ├── design-decisions.md
│       ├── repo-layout.md
│       └── rest-api-and-foundation.md
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── eslint.config.js
```

## Tooling Choices

- **Package manager:** `pnpm` workspaces (`pnpm-workspace.yaml`)
- **HTTP server:** `express` v5 (native async error propagation, lightweight routing) + `cors`
- **Database:** `pg` (`node-postgres`) + `kysely`
- **Language:** TypeScript 5 (`strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: false`)
- **Test runner:** `vitest` + `supertest` against a real Postgres instance managed by `@baas/test-harness`
- **Linter:** ESLint 9 flat config with `typescript-eslint`
