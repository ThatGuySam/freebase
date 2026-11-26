# Completed TODOs

> Archive of finished sections from `TODO.md`. Vision & specs: `docs/specs/design-decisions.md`

### Project Setup & Architecture Specs (Completed 2026-11-25)
> goal: Establish project license, master design docs, monorepo structure, strict TypeScript build, linting, formatting, and real-Postgres test harness.
- [x] Pick working name (`Backend-in-a-Box` / `@baas/*`) and add Apache-2.0 `LICENSE`
- [x] Convert design PDF into `docs/specs/design-decisions.md` and resolve login milestone conflict (magic links deferred to Future Milestones)
- [x] Write repo layout (`docs/specs/repo-layout.md`), REST API (`docs/specs/rest-api-and-foundation.md`), and Access/Platform (`docs/specs/access-and-platform.md`) specs
- [x] Scaffold `pnpm` workspace with Express, Kysely, `pg`, strict TypeScript, ESLint, Prettier, Vitest, Testcontainers, and `@baas/test-harness`
Definition of Done: Repo builds cleanly with strict TypeScript, passes lint, and spins up a real Postgres instance for integration tests.
