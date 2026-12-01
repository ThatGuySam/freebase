# Triggers Stress Test — Full Data Report

Companion numbers for [`post.md`](post.md). All figures below come directly from the raw machine log in [`results-2026-12-01.json`](results-2026-12-01.json), produced by running [`stress-triggers.ts`](stress-triggers.ts).

---

## Test Environment

| Setting             | Value                                                                                                                                                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run timestamp       | `2026-12-01T00:20:13.545Z`                                                                                                                                                                                           |
| Machine             | Apple M1 Max (`10` cores, `32 GB` RAM), macOS `arm64`                                                                                                                                                                |
| Runtime             | Node.js `v20.19.6`, compiled `packages/server/dist/cli.js`                                                                                                                                                           |
| Database            | Docker `postgres:16-alpine` (`PostgreSQL 16.12`, 64-bit)                                                                                                                                                             |
| Postgres durability | **Default** (`fsync=on`, `synchronous_commit=on`, `full_page_writes=on`)                                                                                                                                             |
| BaaS server config  | `DATABASE_POOL_MAX=20`, `TRIGGERS_CONCURRENCY=5` (except Scenario 6), `TRIGGERS_POLL_INTERVAL_MS=1000`, `LOG_REQUESTS=false`                                                                                         |
| Downstream target   | Local dev dummy HTTP receiver (`node:http`) simulating fast, slow (`1500 ms`), sync (`500 ms`), and flaky (`503 → 200`) workflows; verifies HMAC-SHA256 `X-Baas-Signature` and unique `X-Baas-Event-Id` on every hit |

---

## Scorecard Overview

| Scenario                      | Workload                                                   | Throughput / Drain                                                       | Errors | Duplicates | Bad Signatures |
| ----------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------ | -----: | ---------: | -------------: |
| **1. Write overhead**         | 500 `POST /orders` (baseline vs 1 active trigger)          | `1,083.59` → `898.66 req/s`; 500 jobs in `1,635.37 ms` (`305.74 jobs/s`) |    `0` |        `0` |            `0` |
| **2. Multi-node burst**       | 1,000 `POST /orders` across 2 servers (concurrency 40)     | `1,061.26 req/s` writes; 1,000 jobs in `2,332.39 ms` (`428.74 jobs/s`)   |    `0` |        `0` |            `0` |
| **3. Slow webhook isolation** | 100 × `1,500 ms` webhooks + continuous API traffic         | `GET /orders`: `1,502.48` → `1,432.70 req/s`; 100 jobs in `15,390.77 ms` |    `0` |        `0` |            `0` |
| **4. Sync endpoint burst**    | 60 concurrent `500 ms` sync calls + parallel `GET /orders` | All 60 in `590.96 ms` wall-clock; parallel reads `1,058.62 req/s`        |    `0` |        `0` |            `0` |
| **5. Outage + auto-retry**    | 100 jobs hit `503` on attempt 1, recover on attempt 2      | `100/100` completed in `2,479.44 ms` (`200` total hits)                  |    `0` |        `0` |            `0` |
| **6. Concurrency tuning**     | 500 fast jobs on 1 server (`concurrency=5` vs `20`)        | `305.74` → `418.33 jobs/s` (`1.37x`)                                     |    `0` |        `0` |            `0` |

---

## Scenario 1: Write Overhead (Baseline vs. 1 Active Data Trigger)

500 concurrent `POST /orders` requests (client concurrency `25`) against a single BaaS server.

| Metric              | Baseline (No Triggers) | With 1 Active Data Trigger |       Delta |
| ------------------- | ---------------------: | -------------------------: | ----------: |
| Requests            |                  `500` |                      `500` |         `0` |
| Errors              |                    `0` |                        `0` |         `0` |
| Wall-clock duration |            `461.43 ms` |                `556.39 ms` | `+94.96 ms` |
| Throughput          |       `1,083.59 req/s` |             `898.66 req/s` |   `-17.07%` |
| Min                 |             `11.71 ms` |                 `13.45 ms` |  `+1.74 ms` |
| Mean                |             `22.78 ms` |                 `27.49 ms` |  `+4.71 ms` |
| p50                 |             `20.04 ms` |                 `25.72 ms` |  `+5.68 ms` |
| p95                 |             `45.75 ms` |                 `44.02 ms` |  `-1.73 ms` |
| p99                 |             `69.88 ms` |                 `53.00 ms` | `-16.88 ms` |
| Max                 |             `95.81 ms` |                 `58.25 ms` | `-37.56 ms` |

**Queue drain & end-to-end delivery (`created_at → completed_at`):**

| Metric                                             |                     Value |
| -------------------------------------------------- | ------------------------: |
| Total drain time (500 jobs)                        |             `1,635.37 ms` |
| Drain throughput                                   |           `305.74 jobs/s` |
| Delivery latency p50                               |               `713.71 ms` |
| Delivery latency p95                               |             `1,011.84 ms` |
| Delivery latency p99                               |             `1,044.69 ms` |
| Delivery latency max                               |             `1,055.02 ms` |
| Final `system_jobs` status                         |          `completed: 500` |
| Receiver hits / unique IDs / duplicates / bad sigs | `500` / `500` / `0` / `0` |

---

## Scenario 2: Two BaaS Servers Side-by-Side (1,000-Job Burst)

Two independent BaaS processes (`TRIGGERS_CONCURRENCY=5` each = `10` total worker slots) sharing one Postgres database. 1,000 `POST /orders` requests sent round-robin across both servers at client concurrency `40`.

| Metric                                             |                                                         Value |
| -------------------------------------------------- | ------------------------------------------------------------: |
| Write throughput (combined)                        |                          `1,061.26 req/s` (`942.27 ms` total) |
| Write latency (min / mean / p50 / p95 / p99 / max) | `9.88` / `37.29` / `30.00` / `82.39` / `135.15` / `188.02 ms` |
| Write errors                                       |                                                           `0` |
| Full 1,000-job drain duration                      |                                                 `2,332.39 ms` |
| Drain throughput                                   |                                               `428.74 jobs/s` |
| Work split across nodes                            |          Server A: `531` (`53.1%`), Server B: `469` (`46.9%`) |
| Final `system_jobs` status                         |                                             `completed: 1000` |
| Receiver hits / unique IDs / duplicates / bad sigs |                                 `1,000` / `1,000` / `0` / `0` |

---

## Scenario 3: Slow Downstream Webhooks & Pool Isolation

Dummy receiver set to `1,500 ms` delay per webhook. `100` jobs enqueued across both servers (pinning all `10` worker slots for ~15 seconds). Simultaneously ran `15` concurrent `GET /orders?limit=20` clients and `5` concurrent `POST /notes` clients for `6,000 ms`.

| Metric         | Baseline `GET /orders` (`3 s`) | Saturated `GET /orders` (`6 s`) | Saturated `POST /notes` (`6 s`) |
| -------------- | -----------------------------: | ------------------------------: | ------------------------------: |
| Total requests |                        `4,520` |                         `8,609` |                         `2,371` |
| Errors         |                            `0` |                             `0` |                             `0` |
| Throughput     |               `1,502.48 req/s` |                `1,432.70 req/s` |                  `394.79 req/s` |
| Min            |                      `5.67 ms` |                       `6.34 ms` |                       `5.83 ms` |
| Mean           |                      `9.97 ms` |                      `10.46 ms` |                      `12.66 ms` |
| p50            |                      `9.33 ms` |                       `9.85 ms` |                      `11.97 ms` |
| p95            |                     `14.67 ms` |                      `14.58 ms` |                      `17.89 ms` |
| p99            |                     `23.52 ms` |                      `23.93 ms` |                      `29.00 ms` |
| Max            |                     `35.78 ms` |                      `45.00 ms` |                      `42.41 ms` |

**Postgres connection pool & slow drain (`pg_stat_activity` sampled every `200 ms`, `30` samples):**

| Metric                                                                                                   |                                      Value |
| -------------------------------------------------------------------------------------------------------- | -----------------------------------------: |
| Max total pooled connections (2 servers × pool 20)                                                       |                                       `40` |
| Max active SQL queries                                                                                   |                                        `4` |
| Average active SQL queries                                                                               |                                     `1.43` |
| Max `idle in transaction` (short per-request `withTimeout` transactions under 20 concurrent API clients) |                                       `17` |
| Slow jobs completed                                                                                      | `100 / 100` (`allSlowJobsCompleted: true`) |
| Total slow drain time (100 jobs ÷ 10 slots × 1.5 s)                                                      |                             `15,390.77 ms` |

---

## Scenario 4: Sync Custom Endpoint Saturation (`POST /system/automations/sync-bench`)

`60` simultaneous `sync` automation calls hitting a `500 ms` dummy receiver (exceeding the `40`-connection combined Postgres pool), plus `10` concurrent `GET /orders?limit=20` probes for `1,000 ms`.

| Metric              | 60 Concurrent `sync` Calls | Parallel `GET /orders?limit=20` |
| ------------------- | -------------------------: | ------------------------------: |
| Total requests      |                       `60` |                         `1,065` |
| Errors              |                        `0` |                             `0` |
| Wall-clock duration |                `590.96 ms` |                   `1,006.03 ms` |
| Throughput          |             `101.53 req/s` |                `1,058.62 req/s` |
| Min                 |                `557.06 ms` |                       `5.62 ms` |
| Mean                |                `573.31 ms` |                       `9.42 ms` |
| p50                 |                `570.56 ms` |                       `8.50 ms` |
| p95                 |                `586.74 ms` |                      `13.82 ms` |
| p99                 |                `587.44 ms` |                      `34.32 ms` |
| Max                 |                `587.44 ms` |                      `44.91 ms` |

**Postgres pool during the 60-call sync burst (`10` samples at `100 ms` intervals):**

- `maxTotalConnections: 40`
- `maxActiveConnections: 1` (`avgActiveConnections: 0.2`)
- `maxIdleInTransaction: 10` (matching the 10 concurrent `GET /orders` probes, confirming `sync` calls hold **0** Postgres connections during the `500 ms` upstream HTTP wait)

---

## Scenario 5: Outage Burst & Automatic Retry Recovery

`100` `POST /orders` writes where the dummy receiver returned `503` on the first delivery of every `X-Baas-Event-Id` and `200` on retry.

| Metric                                                  |                                 Value |
| ------------------------------------------------------- | ------------------------------------: |
| Jobs enqueued                                           |                                 `100` |
| First-attempt `503` failures simulated                  |                                 `100` |
| Total recovery wall-clock time (includes `2 s` backoff) |                         `2,479.44 ms` |
| Total webhook hits received                             | `200` (`100` × `503` + `100` × `200`) |
| Hits by server                                          |      Server A: `100`, Server B: `100` |
| Unique succeeded event IDs / duplicates / bad sigs      |                     `100` / `0` / `0` |
| Final `system_jobs` status                              |                      `completed: 100` |
| Attempt histogram                                       |                    `attempt = 2: 100` |

---

## Scenario 6: Worker Concurrency Tuning (`TRIGGERS_CONCURRENCY=5` vs. `20`)

Single BaaS server draining `500` fast local jobs.

| `TRIGGERS_CONCURRENCY` | Drain Duration | Drain Throughput | Speedup | Duplicates / Bad Sigs |
| ---------------------: | -------------: | ---------------: | ------: | --------------------: |
|          `5` (default) |  `1,635.37 ms` |  `305.74 jobs/s` | `1.00x` |             `0` / `0` |
|                   `20` |  `1,195.22 ms` |  `418.33 jobs/s` | `1.37x` |             `0` / `0` |

---

## Reproducing

```bash
pnpm install
pnpm build
pnpm tsx docs/benchmarks/triggers-without-redis/stress-triggers.ts
```

Optional custom output path:

```bash
pnpm tsx docs/benchmarks/triggers-without-redis/stress-triggers.ts --output ./my-results.json
```
