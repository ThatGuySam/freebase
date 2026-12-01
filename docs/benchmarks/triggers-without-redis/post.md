# Triggers Without Redis: How Hard Can You Push a Postgres Queue?

Most backends make you stand up Redis, RabbitMQ, or a sidecar worker fleet the moment you want an event trigger or a reliable webhook.

We made a different bet in **Backend-in-a-Box**: keep the whole platform to **one Node server and one Postgres database**. Catch row changes, logins, cron ticks, and custom endpoints directly inside Postgres, then hand off the actual multi-step workflow to whatever tool you already like (AWS Lambda, Hatchet, n8n, Cloudflare Workers, whatever).

It's clean architecture on a whiteboard. But one real question matters: **does it fall over under heavy load?**

We beat on it to find out. Everything from this test lives right next to this post if you want to check our work or run it on your own laptop:

- **Full numbers & tables:** [`data-report.md`](data-report.md)
- **Raw JSON run log:** [`results-2026-12-01.json`](results-2026-12-01.json)
- **Runnable stress script:** [`stress-triggers.ts`](stress-triggers.ts)

---

## First, What We Actually Tested (and What We Didn't)

This review is **100% about Backend-in-a-Box itself** — our API server, our Postgres job queue, our background worker, and our database connection pool.

We did **not** benchmark AWS Lambda, Hatchet, or the public internet. Instead, we ran a tiny **dummy workflow receiver** on localhost in dev mode. It verified every signed webhook, checked for duplicates, and let us dial in nasty failure modes on demand — instant responses, 1.5-second stalls, and sudden `503` outages. That isolates _our platform's_ speed and safety without blaming someone else's cloud.

One strict rule: **no benchmark cheating.** Real Postgres 16 in Docker with standard crash-safe writes (`fsync` on). If a row says saved, it hit disk.

---

## The Big Picture

Across ~18,500 API calls and 2,700 signed webhooks against two live Backend-in-a-Box servers sharing one Postgres database:

- **Zero** failed API requests
- **Zero** dropped jobs
- **Zero** duplicate webhooks
- **Zero** bad signatures

More importantly, the scary failure modes — slow downstream tools, sudden traffic bursts, and temporary outages — didn't touch normal app traffic.

---

## 1. The Write Tax: What Does Safety Cost?

**The job:** Save a row and guarantee a trigger fires — never lost on a crash, never fired if the write rolls back.

To guarantee that, Backend-in-a-Box saves the trigger job in the **exact same database transaction** as your row write. No double-write bugs. No "row saved, event vanished" mysteries.

We threw 500 concurrent order writes at a single server with triggers off, then ran the same burst with an active trigger on:

- **Triggers off:** ~1,080 writes/sec (~20 ms typical latency)
- **Trigger on:** ~900 writes/sec (~26 ms typical latency)

That's about **6 ms** extra per write under burst load to make event delivery transaction-safe. And tables without triggers don't pay it at all.

Once those 500 orders hit the database, the background worker cleared the whole queue in **under 2 seconds** (~300 jobs/sec) on default settings.

---

## 2. Two Servers Side-by-Side: Do They Step on Each Other?

**The job:** Spin up a second Backend-in-a-Box container for extra headroom without accidentally double-firing every webhook.

We started a second live server pointing at the same Postgres and threw **1,000 concurrent writes** split across both servers.

- **Combined writes:** ~1,060 req/sec
- **Full queue drain:** **2.3 seconds** (~430 jobs/sec)
- **Work split:** Server A delivered **531** jobs; Server B delivered **469**
- **Duplicates:** **0**

Postgres row locking splits the pile cleanly between servers. No Redis. No leader election. Just start another container and walk away.

---

## 3. The Scary One: What If the External Tool Stalls?

**The job:** Keep your app fast even when an external workflow tool slows to a crawl.

This is where in-process background workers usually burn people. A downstream webhook stalls, worker threads sit around holding Postgres connections open, and suddenly normal users can't even load a page.

We told our dummy workflow receiver to stall for **1.5 seconds** on every single webhook, then jammed 100 jobs in so every worker slot on both servers was 100% pinned for ~15 seconds. Right in the middle of that traffic jam, we hammered normal API reads and writes non-stop for 6 seconds.

Normal API reads barely flinched:

- **Before saturation:** ~1,500 reads/sec (~9 ms typical)
- **During 100% worker saturation:** ~1,430 reads/sec (~10 ms typical, **0 errors**)

All 100 slow webhooks still finished cleanly in ~15.4 seconds (basically the theoretical floor for 10 slots × 1.5 s each).

**Why it didn't choke:** Our worker grabs a job in a sub-millisecond query, **lets go of the database connection**, waits on the HTTP call with zero DB connection held, then checks back in to mark the job done. Slow external tools can't starve your database pool.

---

## 4. Spiking Synchronous Automations

**The job:** Call a custom `sync` endpoint (`/system/automations/:slug`) when a user needs an immediate answer back from an external tool.

Same fear as above, different front door. Our two servers had 40 Postgres connections combined. We fired **60 simultaneous** `sync` requests where the dummy receiver took half a second to respond — more simultaneous callers than database connections — while hammering normal `GET` traffic at the same time.

- All **60 sync requests** finished together in one wave (**under 600 ms** wall-clock time).
- Normal reads alongside them stayed right around **9 ms** with **0 errors**.

Same reason: we release the Postgres connection _before_ waiting on the external HTTP call.

---

## 5. When the External Tool Actually Goes Down

**The job:** Survive a brief outage without losing events or waking someone up at 3 a.m.

We set the dummy receiver to fail every new event with a `503` error on the first try, then succeed on the second. We fired 100 writes across both servers.

Every single job failed once, sat quietly through the 2-second backoff, retried automatically, and finished clean. **100 out of 100 recovered in 2.5 seconds total.** Zero lost. Zero duplicates.

---

## 6. One Tuning Knob Worth Knowing

Out of the box, each server delivers **5 webhooks at a time** (`TRIGGERS_CONCURRENCY=5`).

When we bumped that to **20** on one server against our instant local dummy tool, throughput went from ~300 to ~420 jobs/sec (~1.4x faster).

Against a **real** cloud tool over the internet, that knob matters way more. On localhost, Postgres updates are the bottleneck. Over the internet (say ~250 ms round-trip to AWS Lambda), waiting on HTTP is the bottleneck:

- Concurrency `5` → ~20 jobs/sec per server
- Concurrency `20` → ~80 jobs/sec per server (nearly **4x** faster)

And because waiting on HTTP doesn't hold Postgres connections, you can safely turn up webhook concurrency without inflating your Postgres connection pool.

---

## Where the Walls Actually Are

Every design has edges. Here's where this setup shines — and where you should grab something heavier:

- **The sweet spot:** Up to **~300–400 events/sec sustained** (roughly 25–35 million events a day). SaaS signups, billing hooks, order workflows, AI agents, nightly crons — Postgres eats all of this without asking you to run Redis.
- **Real networks change the clock:** Remember, our dummy receiver sat on localhost. Over the real internet, your queue drain rate is simple math: `total worker slots ÷ average webhook response time`.
- **Sweep the floor:** Schedule a nightly cleanup of old completed jobs so the queue table stays small and fast.
- **When to outgrow it:** If you're ingesting **thousands of events per second non-stop** (clickstreams, IoT firehoses, high-frequency telemetry), don't put a firehose in a relational table. Use SQS, Kafka, or NATS.

---

## Try It Yourself

Everything is bundled in this folder so you can verify the numbers on your own hardware (requires Docker + Node 20+):

```bash
pnpm install
pnpm build
pnpm tsx docs/benchmarks/triggers-without-redis/stress-triggers.ts
```

It spins up a fresh durable Postgres 16 container, boots two live Backend-in-a-Box servers, runs all 6 scenarios against the local dummy receiver, writes a fresh JSON log right into this folder, and cleans up Docker when it's done.

Want every decimal, p95/p99 tail, and Postgres pool snapshot from our run? Jump into [`data-report.md`](data-report.md) or grab [`results-2026-12-01.json`](results-2026-12-01.json).
