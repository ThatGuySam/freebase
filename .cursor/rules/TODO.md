---
description: "Session rules — work from TODO.md at the repo root"
alwaysApply: true
---

## Session Rules
1. **Read this file first, then `TODO.md` (repo root) for the task list.**
2. **No spec → no build.** Design source of truth: `docs/architecture.md`. New or changed features get documented in `docs/` first.
3. **Before push:** run `pnpm build` and `pnpm test` (integration tests against a real Postgres) locally.
4. **CRITICAL!**
   - `TODO.md` contains clear, plain-English actionable TODOs ONLY.
   - Extra implementation detail goes in the linked guides under `docs/` (plus `docs/reference.md`).
   - Check items off (`- [x]`) as you complete them. Once a whole section is finished, move it to `docs/TODO-DONE.md`.
5. **TODO Format:**
   ```markdown
   ### Thing to do
   > goal: plain english goal
   - [ ] todo task 1
   - [ ] todo task 2
   Definition of Done: ...
   ```
