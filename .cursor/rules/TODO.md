---
description: "Session rules — work from TODO.md at the repo root"
alwaysApply: true
---

## Session Rules
1. **Read this file first, then `TODO.md` (repo root) for the task list.**
2. **No spec → no build.** Design source of truth: `docs/specs/design-decisions.md`. New or changed features get proposed in `docs/specs/` and signed off first.
3. **Before push:** run `pnpm build` and `pnpm test` (integration tests against a real Postgres) locally.
4. CRITICAL!
   - `TODO.md` is to contain clear, actionable TODOs and the link to an external spec ONLY.
   - Extra context always goes in the linked spec doc(s).
   - Once finished with a series of tasks, move them to `docs/TODO-DONE.md`.
5. TODO Format:
      ### Title of Effort
      > references
      - [ ] write/update the relevant spec
      - Product logic / task in plain English
        - [ ] technical action 1
        - [ ] technical action 2
        - [ ] ...
      - [ ] Now run /cursor/rules/cleanup
---
