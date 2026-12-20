---
name: freebase-examples
description: Run, inspect or extend the disposable Freebase frontend examples and verify permissions with real browser CRUD.
---

From the repository root, run `node --import tsx examples/lab/run.mjs test rides`. For a fresh checkout use `sh examples/lab/setup.sh test rides` instead. See [the guide](../../../examples/lab/README.md). For all examples omit rides. Read examples/lab/examples.json for available commands. Use node examples/lab/maintain.mjs repair after adding a scenario. Use demo instead of test for an interactive local session. Respect host queue rules.

Read the final JSON and require exit zero. Never log session tokens, point at a shared database, or enable open access. Report tested IDs and runtime.

Find fixtures and permissions in examples/lab/catalog.mjs. Add one unique lowercase tuple for a new handoff. Run its ID and then all examples. For other access models change recipe and add both allowed and denied cases in verify.mjs. Use seed.mjs for bootstrap and app.mjs for UI behavior. Keep administrator access in setup only.

For contention, visibility, realtime and revision examples, use challenges.mjs, challenge-ui.mjs and challenge-check.mjs. Keep the independent required IDs in maintain.mjs. The scheduled updater needs no agent.
