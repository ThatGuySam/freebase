# Freebase examples

Run a small business workflow, switch identities, and inspect the exact table and access rules that made it work. Everything runs locally in a temporary PostgreSQL cluster. No SQL, existing account, environment file or external database needed.

## Start with a ride

From the repository root with the [supported Node and pnpm versions](../../package.json), install once as a non-root user on a platform supported by [embedded-postgres](https://github.com/leinelissen/embedded-postgres).

```sh
pnpm install --frozen-lockfile
pnpm --filter @freebase-fun/filters build
npm ci --prefix examples/lab
node --import tsx examples/lab/run.mjs demo
```

The local URL opens on ride dispatch. Add a pickup with a private reminder. Edit it. Switch to another rider and see an empty list. Switch to the assigned driver, accept the trip, then return to the rider. The rider can no longer change the ride. Expand the table and policies to see why.

Only use synthetic data. The random loopback URL deliberately gives its holder all four demo identities. It never includes the bootstrap admin. Keep it local and never publish the session endpoint or copy the identity picker into an app. The runner ignores existing database settings. Stop with Ctrl+C to discard changes.

## Verify from a browser

Install Chromium once with `examples/lab/node_modules/.bin/playwright install chromium` or set CHROMIUM_PATH to an installed Chromium executable. Run one scenario or omit the name for all seven.

```sh
node --import tsx examples/lab/run.mjs test rides
node --import tsx examples/lab/run.mjs test
```

Each run starts fresh. The suite uses four browser contexts, a 390px viewport and the actual Freebase HTTP API. It creates, edits, reloads and deletes through the UI. It also checks the underlying API for denied reads and writes, a hidden private note, invalid transitions, and locked final records. Success emits a JSON line per example. Failures exit nonzero.

## What the examples cover

| ID | Example | Who hands off to whom |
| --- | --- | --- |
| rides | Ride dispatch | Rider requests, assigned driver accepts |
| orders | Northwind | Buyer places order, shipper sends it |
| tracks | Chinook | Artist submits track, curator features it |
| rentals | Sakila | Viewer reserves film, clerk confirms collection |
| repairs | AdventureWorks | Customer books repair, mechanic finishes it |
| stock | WideWorldImporters | Purchaser expects delivery, receiver confirms it |
| leave | Employees | Employee requests time off, manager approves |

These are original single-table slices inspired by the domains. They share one permission pattern and synthetic examples. They do not import the source databases. Each worker is preassigned. There is no dispatch matching, billing or GPS tracking.

[Catalog and rules](catalog.mjs) → [HTTP setup](seed.mjs) → [frontend](index.html) → [browser checks](verify.mjs). The server uses [Freebase policies](../../docs/permissions.md). A row filter chooses existing records. A check filter validates the resulting record. Column grants keep private notes out of staff reads. Direct grants let two users with identical permissions see different data.

## Progress

The seven flows passed in headless Chromium with native PostgreSQL 17.5. Next add a stale ride screen and a measurable agent setup exercise.
