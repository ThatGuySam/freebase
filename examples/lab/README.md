# Freebase examples

Run a small business workflow, switch identities, and inspect the exact table and access rules that made it work. Everything runs locally in a temporary PostgreSQL cluster. No SQL, existing account, environment file or external database needed.

## Start with a ride

From the repository root with the [supported Node and pnpm versions](../../package.json), install once as a non-root user on a platform supported by [embedded-postgres](https://github.com/leinelissen/embedded-postgres).

```sh
sh examples/lab/setup.sh demo
```

On subsequent runs use `node --import tsx examples/lab/run.mjs demo`.

Use the example menu to choose Ride dispatch. Add a pickup with a private reminder. Edit it. Switch to another rider and see an empty list. Switch to the assigned driver, accept the trip, then return to the rider. The rider can no longer change the ride. Expand the table and policies to see why.

Only use synthetic data. The random loopback URL deliberately gives its holder all four demo identities. It never includes the bootstrap admin. Keep it local and never publish the session endpoint or copy the identity picker into an app. The runner ignores existing database settings. Stop with Ctrl+C to discard changes.

## Verify from a browser

For a fresh checkout use `sh examples/lab/setup.sh test rides`. For an existing install, install Chromium once with `examples/lab/node_modules/.bin/playwright install chromium` or set CHROMIUM_PATH to an installed Chromium executable. Run one scenario or omit the name for all sixteen.

```sh
node --import tsx examples/lab/run.mjs test rides
node --import tsx examples/lab/run.mjs test
```

Each run starts fresh. The suite uses four browser contexts, a 390px viewport and the actual Freebase HTTP API. It creates, edits, reloads and deletes through the UI. It also checks the underlying API for denied reads and writes, a hidden private note, invalid transitions, and locked final records. Success emits a JSON line per example. Failures exit nonzero.

## Seven starter workflows

| ID      | Example            | Who hands off to whom                            |
| ------- | ------------------ | ------------------------------------------------ |
| rides   | Ride dispatch      | Rider requests, assigned driver accepts          |
| orders  | Northwind          | Buyer places order, shipper sends it             |
| tracks  | Chinook            | Artist submits track, curator features it        |
| rentals | Sakila             | Viewer reserves film, clerk confirms collection  |
| repairs | AdventureWorks     | Customer books repair, mechanic finishes it      |
| stock   | WideWorldImporters | Purchaser expects delivery, receiver confirms it |
| leave   | Employees          | Employee requests time off, manager approves     |

These are original single-table slices inspired by the domains. They share one permission pattern and synthetic examples. They do not import the source databases. Choose one of two staff accounts when creating a record. There is no dispatch matching, billing or GPS tracking.

[Catalog and rules](catalog.mjs) → [HTTP setup](seed.mjs) → [frontend](index.html) → [browser checks](verify.mjs). The server uses [Freebase policies](../../docs/permissions.md). A row filter chooses existing records. A check filter validates the resulting record. Column grants keep private notes out of staff reads. Row filters using `$USER_ID` let two users with identical permissions see different data.

## Agent evaluation

Run `node examples/lab/evals.mjs` for three tasks, independent acceptance criteria and provisional budgets. Give the candidate only the prompt in a fresh context. Use a clean checkout for discovery and setup, and an installed checkout for extension. Keep the grading file out of candidate context. Reject altered tests, unsafe shortcuts or secrets in output. Verify the actual tool trace and diff before marking a task correct.

Pipe a JSON record to `node examples/lab/evals.mjs score`. Use task (discover, setup or extend), input (total billed and cached input tokens counted once), output (total output tokens), elapsedMs (prompt to completion), tools (tool call count), and verified (reviewer's boolean). Use provider counts, never estimates from source file size. Missing measurements are unscored. A failed correctness or budget check exits nonzero.

Compare three runs per task with the skill present and absent, holding the model, tools, network and cache state fixed. Record completion rate first, then median tokens and elapsed time among successes. Track download and queue delays separately. The budgets are proposed targets. No agent efficiency result has been measured.

## Nine advanced workflows

Open the local demo in two tabs and switch roles in each. Refresh to see another tab’s committed changes. The channel also subscribes over WebSockets.

| ID       | Try it                                            | Browser assertion                                                        |
| -------- | ------------------------------------------------- | ------------------------------------------------------------------------ |
| dispatch | Claim one airport pickup as two drivers           | The rider sees one winning driver                                        |
| seats    | Let two fans buy balcony A12                      | Exactly one 201 and one 409                                              |
| stays    | Reserve Friday–Saturday against Sunday–Saturday   | The loser keeps neither night                                            |
| billing  | Record one invoice event twice                    | One ledger row, duplicate rejected                                       |
| checkout | Submit a duplicate item, then correct it          | Broken batch rolls back. Corrected header and both lines survive a retry |
| channel  | Send a live update, then make the channel private | A stale member cannot post and the next private update stays hidden      |
| board    | Move Design above Research                        | A second contributor sees both positions change                          |
| photos   | Publish a private photo, then withdraw it         | The follower loses visibility on refresh                                 |
| drafts   | Save from two copies of revision one              | The second save fails and the author sees the first edit                 |

The race tests hold both browser requests before releasing them together. Unique slot constraints arbitrate claims. Bookings and checkout use atomic Freebase batches. The document demo locks after one revision. Sharing uses one row’s visibility flag. The ledger records synthetic events and does not contact a payment provider. Each scenario intentionally covers a narrow behavior.

## Progress

All sixteen workflows passed together on native Postgres and Chromium. The updater also passed the suite with Playwright 1.66.0 and embedded PostgreSQL 17.12. The repair test restored a damaged inventory and lockfile and rejected removal of a required workflow. A local Git mirror verified branch creation, a no-op and an advance. See [automatic maintenance](maintenance.md) for the release gate and verification steps.

Review follow-up added host-only oversight of contests, explicit member filters, owner-created shared fixtures and browser denial checks. See [activation](maintenance.md#activation-and-local-checks) for the remaining default-branch check.
