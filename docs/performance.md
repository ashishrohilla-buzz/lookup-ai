# Performance Standards

**Status:** Authoritative · **Phase:** 1 · **Last reviewed:** 2026-07-31

Budgets, not aspirations. A budget with no number attached is a preference.

An unusual wrinkle for this product: **we are an SEO tool.** Our own Core Web
Vitals are a credibility issue, not just a UX one.

---

## 1. Budgets

Exceeding a budget is a **bug**, triaged like any other.

### Front end (dashboard)

| Metric                   | Target           | Fails at |
| ------------------------ | ---------------- | -------- |
| LCP (p75)                | ≤ 2.0 s          | > 2.5 s  |
| INP (p75)                | ≤ 150 ms         | > 200 ms |
| CLS (p75)                | ≤ 0.05           | > 0.1    |
| TTFB (p75)               | ≤ 500 ms         | > 800 ms |
| First-load JS, per route | ≤ 130 kB gzipped | > 170 kB |
| Total CSS                | ≤ 40 kB gzipped  | > 60 kB  |

Current baseline: the placeholder route measures **103 kB** first-load JS. That is
the number to defend as the design system grows.

### API

| Operation              | p50    | p95    | p99    |
| ---------------------- | ------ | ------ | ------ |
| Simple read (cached)   | 20 ms  | 80 ms  | 200 ms |
| Simple read (uncached) | 60 ms  | 250 ms | 500 ms |
| List with filters      | 100 ms | 400 ms | 800 ms |
| Write                  | 80 ms  | 300 ms | 600 ms |
| Enqueue a job          | 30 ms  | 100 ms | 200 ms |

**No API endpoint calls a vendor synchronously.** Everything vendor-facing returns
202 ([`api-guidelines.md`](./api-guidelines.md#8-long-running-operations)). This is
the decision that makes the table above achievable at all.

### Worker

| Operation                   | Target                                        |
| --------------------------- | --------------------------------------------- |
| Job pickup latency (p95)    | ≤ 5 s from enqueue                            |
| Connector sync, 10k rows    | ≤ 5 min                                       |
| Full site crawl, 10k pages  | ≤ 30 min                                      |
| Graceful drain on `SIGTERM` | ≤ 10 s (matches the implemented grace period) |

### AI

| Operation                    | Target                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------- |
| Time to first streamed token | ≤ 2 s                                                                                 |
| Short completion (p95)       | ≤ 10 s                                                                                |
| Long analysis (p95)          | ≤ 60 s, **streamed**                                                                  |
| Cost per analysis            | Within the per-task cap ([`ai-architecture.md`](./ai-architecture.md#5-cost-control)) |

A 45-second unstreamed wait reads as a broken product regardless of the number.

### Database

| Query class               | Target   | Action if exceeded      |
| ------------------------- | -------- | ----------------------- |
| Indexed point lookup      | < 5 ms   | Investigate             |
| Filtered list (paginated) | < 50 ms  | Review plan             |
| Aggregation over a month  | < 500 ms | Consider a rollup table |
| Anything                  | > 1 s    | **Blocks merge**        |

`log_min_duration_statement=500` is already set in Compose, so slow queries are
visible from day one.

---

## 2. Caching

```mermaid
graph LR
    B[Browser] --> CDN[CDN / edge]
    CDN --> NEXT[Next.js data cache]
    NEXT --> API[API]
    API --> REDIS[(Redis)]
    REDIS --> PG[(PostgreSQL)]
```

| Layer           | Holds                                                                | TTL                     |
| --------------- | -------------------------------------------------------------------- | ----------------------- |
| CDN             | Static assets, immutable bundles                                     | 1 year (content-hashed) |
| Next data cache | Server-rendered fragments                                            | Tag-based invalidation  |
| Redis           | Vendor responses, computed aggregates, rate-limit counters, sessions | Minutes to hours        |
| Postgres        | Rollup tables for expensive aggregates                               | Recomputed on sync      |

### Rules

1. **Cache keys always include `organisationId`.** A key without it is a
   cross-tenant data leak, not a performance bug.
2. Invalidate by **tag** on the mutation that changes the data, rather than hoping
   a TTL is short enough.
3. Cache vendor responses aggressively — Semrush costs API units and Clarity
   allows only a handful of calls a day, so caching there is part of the feature.
4. Never cache an authorisation decision beyond a request.
5. Set `Cache-Control` explicitly on every response. A default you have not read
   is not a decision.
6. Prefer stale-while-revalidate for dashboard reads: slightly stale analytics is
   far better than a spinner.

Key format is fixed in
[`naming-conventions.md`](./naming-conventions.md#9-cache-keys).

---

## 3. Database performance

| Practice                                  | Detail                                                                                        |
| ----------------------------------------- | --------------------------------------------------------------------------------------------- |
| **No N+1**                                | The most common ORM bug. Batch, join, or use a dataloader                                     |
| Keyset pagination                         | `WHERE (created_at, id) < (?, ?)`. `OFFSET` degrades linearly and skips rows when data shifts |
| Select only needed columns                | `SELECT *` over a `JSONB` payload column is expensive                                         |
| Index every filterable/sortable API field | Otherwise it is a table scan                                                                  |
| Aggregate in SQL                          | Not in application code — and never in a model                                                |
| Partition time-series                     | Monthly for metrics; detach old partitions to archive                                         |
| Rollup tables                             | Precompute what dashboards read repeatedly                                                    |
| `EXPLAIN (ANALYZE, BUFFERS)`              | On every new hot query, before merge                                                          |

```ts
// ✗ N+1: one query, then one per row
const pages = await pages.findAll(orgId);
for (const page of pages) {
  page.metrics = await metrics.findByPage(orgId, page.id);
}

// ✓ two queries regardless of row count
const pages = await pages.findAll(orgId);
const metrics = await metrics.findByPages(
  orgId,
  pages.map((p) => p.id),
);
```

---

## 4. Front-end performance

| Practice                           | Effect                                               |
| ---------------------------------- | ---------------------------------------------------- |
| Server Components by default       | The single largest lever on bundle size              |
| `'use client'` as deep as possible | Limits the client subtree                            |
| Dynamic import for heavy widgets   | Charts, editors, date pickers                        |
| `next/image` with dimensions       | No layout shift, automatic modern formats            |
| `next/font` self-hosted            | Removes a third-party request from the critical path |
| Virtualise long lists              | Thousands of keyword rows are routine                |
| Stream slow sections               | `<Suspense>` around AI output                        |
| Avoid barrel imports               | `import { x } from 'lib'` can pull the whole library |
| Debounce live search               | 300 ms                                               |

Skeletons must match final dimensions. A wrongly-sized skeleton causes the
layout shift it exists to prevent.

---

## 5. Connector throughput

The dominant constraint is **vendor quota, not our compute**. Optimising our own
loop while ignoring quota is wasted effort.

| Practice                                           | Detail                                               |
| -------------------------------------------------- | ---------------------------------------------------- |
| Respect the vendor's limits                        | Token bucket per provider per tenant                 |
| Batch where the API allows                         | One request for 1,000 rows beats 1,000 requests      |
| Request only needed dimensions                     | GA4 charges quota by dimension complexity            |
| Incremental sync always                            | Full re-syncs waste quota and time                   |
| Parallelise **across** providers, serialise within | Nine providers at once; one at a time inside a quota |
| Cache aggressively                                 | Especially Semrush (billed) and Clarity (tiny quota) |
| Bound concurrency per tenant                       | One large customer must not starve others            |

---

## 6. AI performance and cost

| Practice                               | Effect                                        |
| -------------------------------------- | --------------------------------------------- |
| Stream everything user-facing          | Perceived latency is what matters             |
| Prompt caching on stable system blocks | Large saving; put stable content first        |
| Smaller model for mechanical steps     | Classification does not need a frontier model |
| Response cache                         | Identical questions are common                |
| Bound `maxOutputTokens` per task       | Prevents runaway generation                   |
| Abort on client disconnect             | **Otherwise we pay for tokens nobody reads**  |
| Parallelise independent analyses       | Not sequentially                              |

Cost is a performance dimension here. A 20% faster prompt that costs 3× more is
usually the wrong trade.

---

## 7. Build and CI performance

Developer feedback speed is a productivity multiplier.

| Target                           | Value    |
| -------------------------------- | -------- |
| Cold full build                  | ≤ 3 min  |
| Warm build (Turborepo cache hit) | ≤ 20 s   |
| Typecheck, warm                  | ≤ 15 s   |
| Unit test suite                  | ≤ 30 s   |
| `pre-commit` hook                | ≤ 5 s    |
| `pre-push` hook                  | ≤ 60 s   |
| Full CI pipeline                 | ≤ 10 min |

Turborepo caching and `incremental: true` are what make the warm numbers
achievable. **If a hook becomes slow enough that people reach for `--no-verify`,
that is a bug in the hook** — the gate has stopped working.

---

## 8. Measurement

You cannot defend a budget you do not measure.

| What                    | How                                   | When                               |
| ----------------------- | ------------------------------------- | ---------------------------------- |
| Core Web Vitals (field) | RUM from real sessions                | Continuous                         |
| Core Web Vitals (lab)   | Lighthouse CI                         | Every PR                           |
| Bundle size             | `next build` output, compared to base | Every PR — **fails on regression** |
| API latency             | Histogram metrics, p50/p95/p99        | Continuous                         |
| Query duration          | `pg_stat_statements` + slow log       | Continuous                         |
| Job latency             | Queue metrics                         | Continuous                         |
| AI latency and cost     | Per-invocation records                | Continuous                         |
| Load and soak           | Scheduled load tests                  | Phase 18                           |

Percentiles, never averages. A mean of 200 ms hides a p99 of 8 seconds, and the
p99 is somebody's whole experience of the product.

---

## 9. Optimisation discipline

1. **Measure first.** A profile, not an intuition.
2. **Fix the biggest thing.** Amdahl's law: shaving 50% off 2% of runtime is noise.
3. **Prove it.** Before/after numbers in the PR.
4. **Keep it readable.** An unreadable 5% win is usually a bad trade.
5. **Add a regression test** for anything you fixed, so it stays fixed.

```
❌ "This map should be faster than a filter chain."
✅ "The endpoint spent 340 ms of 400 ms in an N+1 over page_metrics.
    Batched: p95 400 ms → 55 ms. Benchmark in the PR."
```

Premature optimisation is a real cost — it adds complexity that must be
maintained for the life of the product. YAGNI applies:
[`coding-standards.md`](./coding-standards.md#12-solid-dry-kiss-yagni--applied-not-recited).

---

## 10. Known scaling risks

Recorded early so nobody is surprised.

| Risk                                 | When it bites                                 | Mitigation                                                     |
| ------------------------------------ | --------------------------------------------- | -------------------------------------------------------------- |
| `page_metrics_daily` growth          | Thousands of pages × daily × multiple sources | Monthly partitioning, archive old partitions, rollup tables    |
| Crawl of a very large site           | 100k+ page sites                              | Bounded crawl budget, resumable, per-tenant concurrency cap    |
| Semrush API units                    | Immediately, for heavy users                  | Hard budgets, aggressive caching, explicit quota UI            |
| Redis memory                         | Queue backlog during a vendor outage          | `noeviction` plus alerting on depth; dead-letter after retries |
| LLM cost                             | A single enthusiastic customer                | Per-tenant hard caps                                           |
| Postgres connections                 | Many app instances × pool size                | Budget across all replicas; PgBouncer in transaction mode      |
| Long analyses timing out at the edge | Platform proxy limits (often 30–60 s)         | Streaming plus the async job pattern                           |
