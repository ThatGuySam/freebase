# How the examples stay runnable

19 December 2026 · CI design and source review

The lab has two tracks. The repository keeps exact versions for reproducible development. The [examples workflow](../../.github/workflows/examples.yml) can maintain a rolling copy on `examples/verified`. No language model, personal machine, paid agent or long-lived access token is required.

## What runs

- Pushes to main and example development branches, and pull requests, exercise the pinned setup on Node 22 and 24. The original [Freebase CI](../../.github/workflows/ci.yml) continues to cover the server against PostgreSQL 14 and 17.
- Pushes and scheduled runs also build a candidate on Node 24. [The updater](maintain.mjs) reads npm publication times, ignores direct releases younger than seven days, stays on Playwright 1.x stable and the existing embedded-postgres 17 beta line, and keeps exact versions. The age rule is a project choice and applies only to these two direct packages. It does not vet transitive packages.
- The updater rebuilds the [agent index](examples.json) and reconciles npm’s lockfile in a temporary directory. It rejects missing required examples and duplicate IDs. Every successful candidate must install cleanly and run all browser scenarios. A browser assertion failure stops promotion. No script rewrites assertions or weakens permissions.
- At 08:27 UTC on Tuesdays, or on manual dispatch from the default branch, a fresh job revalidates the exact direct versions selected by the candidate and recomputes its lockfile without running downloaded install scripts. It compares the full Git tree against the one selected before testing. Only an exact match can advance the dedicated branch. The writer checks the default head again, requires its own prior commit subject and uses a normal fast-forward push. A failed run leaves the prior branch in place. Review the red Actions job for the failing scenario.
- Promotion depends on the candidate test. Pinned failures are independently visible so a repaired candidate can recover from broken pins. The rolling copy is verified on Node 24 only. Changes to main, major upgrades, incompatible API migrations and production releases remain maintainer decisions.

## Activation and local checks

GitHub runs [scheduled workflows from the default branch](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule). A feature branch gets push checks only. The repository must allow Actions and write access for the promotion job. No default branch or repository settings are changed by installation. Use a branch reserved for automation. Keep other work off `examples/verified`.

After merge, dispatch Freebase examples from the default branch. Verify the promote job succeeds and the tree on `examples/verified` matches the tested tree. The writer rejects staged workflow edits. Both locked CI jobs simulate promotion in a disposable repository. The mirror test cannot certify GitHub token permissions. Check the first Tuesday run and the first promotion after a workflow change on the default branch as well. If GitHub rejects a push, inspect the Actions error and branch rules before enabling scheduled publication.

Run these from the repository root.

| Command | Purpose |
| --- | --- |
| `node examples/lab/maintain.mjs check` | Detect stale generated entries or manifest mismatch |
| `node examples/lab/maintain.mjs repair` | Regenerate the catalog and reconcile the lock with current pins |
| `node examples/lab/maintain.mjs update` | Select eligible versions and regenerate files |
| `node --test examples/lab/maintenance.test.mjs` | Inject drift and prove the guard rejects lost coverage |
| `sh examples/lab/check-promotion.sh` | Simulate first publish, unchanged rerun and advancement in a temporary local Git mirror |
| `sh examples/lab/setup.sh test` | Install from lockfiles and run the full suite |

## What other projects do

| Project and primary source | What I took from it |
| --- | --- |
| Next.js [React poller](https://github.com/vercel/next.js/blob/canary/.github/workflows/update_react_poller.yml) and [React update](https://github.com/vercel/next.js/blob/canary/.github/workflows/update_react.yml) | Version detection dispatches a separate workflow that calls a repository-owned sync command. A small lab can check weekly instead of polling every five minutes. |
| Next.js [build and test](https://github.com/vercel/next.js/blob/canary/.github/workflows/build_and_test.yml) | Supersede stale runs and keep testing distinct from version selection. |
| Vite [CI](https://github.com/vitejs/vite/blob/main/.github/workflows/ci.yml) and [ecosystem trigger](https://github.com/vitejs/vite/blob/main/.github/workflows/ecosystem-ci-trigger.yml) | Check multiple Node versions, install the browser explicitly and distinguish downstream compatibility checks from core tests. |
| Playwright [dependency roll](https://github.com/microsoft/playwright/blob/main/.github/workflows/daily-roll-deps.yml) and [Chromium roll](https://github.com/microsoft/playwright/blob/main/.github/workflows/daily-roll-chromium.yml) | Reuse one update destination and keep the browser paired with the tested package. Playwright uses PRs. This implementation avoids a dependency on permission to create PRs. |
| [Renovate automerge](https://docs.renovatebot.com/key-concepts/automerge/) | A reasonable alternative when a repository already has the app and required checks. The lab uses built-in Actions so installing a third-party integration is optional. |

This is a design comparison, not evidence of comparative failure rates. The branch model deliberately isolates updates from the existing [image publication workflow](../../.github/workflows/docker-publish.yml). A first move to a new PostgreSQL major or a breaking Freebase API change still needs explicit review.

Research receipt · b2ce48d7 · CI maintenance · 2026-12-19. Sam’s Research SHA-256 be17dc0f4ed5b18a0ccefa91e31eee76b866b496e2ffe4740aeac0a22ffa3eb9. GitHub raw file access filled gaps in indexed web results. Repository links refer to moving branches. The production schedule and write policy require verification after adoption.
