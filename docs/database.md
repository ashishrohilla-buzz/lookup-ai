# Database Standards

**Status:** Authoritative · **Phase:** 1 (spec) → schema in **Phase 3** · **Last reviewed:** 2026-07-31

PostgreSQL 17 is the relational source of truth. Redis holds only ephemeral
state. Naming rules are in
[`naming-conventions.md`](./naming-conventions.md#6-postgresql).

**No schema exists yet.** This document is the specification Phase 3 implements —
which is precisely why the open decision in §2 must be settled first.

---

## 1. Why PostgreSQL

| Requirement                                                          | Why Postgres serves it                                         |
| -------------------------------------------------------------------- | -------------------------------------------------------------- |
| Relational integrity across organisations, projects, pages, keywords | Foreign keys and transactions                                  |
| Time-series metrics at scale                                         | Native partitioning, `BRIN` indexes                            |
| Flexible vendor payloads                                             | `JSONB` with indexing, without abandoning relational structure |
| Full-text search over content                                        | `tsvector` — good enough to defer a search engine              |
| Vector similarity (Phase 15)                                         | `pgvector`, avoiding a separate vector database                |
| Operational maturity                                                 | Managed everywhere; well-understood failure modes              |

Decision **A8** in [`architecture.md`](./architecture.md#9-architectural-decisions):
two datastores only. `pgvector` and `tsvector` exist specifically so Phases 14–15
do not require a third.

---

## 2. Collation — OPEN DECISION

> **This is a one-way door and it must be resolved before the first migration.**

`docker-compose.yml` currently initialises with `--lc-collate=C --lc-ctype=C`,
chosen for byte-identical sort order across macOS, Linux and Windows developer
machines.

|                                  | `C` (current)                        | ICU (`und-x-icu`)                       |
| -------------------------------- | ------------------------------------ | --------------------------------------- |
| Sort order                       | Byte value: `Z` < `a`, `Ä` after `Z` | Linguistically correct                  |
| Cross-platform determinism       | Perfect                              | Good — ICU version pinned by the server |
| `LIKE 'prefix%'` index use       | Works without `text_pattern_ops`     | Needs `text_pattern_ops`                |
| Correct for multilingual content | **No**                               | Yes                                     |
| Changing later                   | **Full reindex of every text index** | —                                       |

**Recommendation: switch to ICU before Phase 3.** We ingest page titles, meta
descriptions and keywords in many languages; presenting `Ärger` after `Zebra` in
a customer-facing list is a visible defect, and `C` collation guarantees it.

Mitigation for determinism: pin the Postgres major version in Compose and in
production, and use ICU explicitly rather than relying on a host locale.

Until resolved, **no migration that creates a text index may be merged.**

---

## 3. Conventions

| Aspect             | Decision                                                                                                 | Why                                                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Primary key        | **UUIDv7** stored as `uuid`                                                                              | Time-ordered, so inserts stay B-tree friendly, without exposing a sequential count. UUIDv4 fragments indexes; `bigserial` leaks volume and complicates multi-region |
| External id format | Prefixed string in the API (`org_01H…`)                                                                  | Type-obvious in logs and support tickets; the prefix maps to the branded TypeScript type                                                                            |
| Timestamps         | `timestamptz`, **never** `timestamp`                                                                     | A naive timestamp is a bug waiting for a DST boundary or a second region                                                                                            |
| Timestamp columns  | `created_at`, `updated_at` on every table                                                                | Non-negotiable for debugging                                                                                                                                        |
| Deletes            | Soft delete via `deleted_at timestamptz NULL` where recoverability matters; hard delete for GDPR erasure | A boolean loses _when_, which you always end up needing                                                                                                             |
| Money              | `numeric(19,4)`                                                                                          | Never floating point                                                                                                                                                |
| Enums              | Postgres `ENUM` for closed, stable sets; `text` + check constraint where values evolve                   | An `ENUM` value cannot be removed without a type rewrite                                                                                                            |
| Booleans           | `NOT NULL DEFAULT false`                                                                                 | A three-state boolean is almost always a modelling error                                                                                                            |
| Text               | `text`, not `varchar(n)`                                                                                 | Identical performance in Postgres; a length limit belongs in validation                                                                                             |
| Vendor payloads    | `JSONB`, with the fields we query promoted to real columns                                               | See §7                                                                                                                                                              |

### Every tenant-scoped table

```sql
CREATE TABLE pages (
  id                uuid        PRIMARY KEY DEFAULT uuidv7(),
  organisation_id   uuid        NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  project_id        uuid        NOT NULL REFERENCES projects(id)      ON DELETE CASCADE,
  url               text        NOT NULL,
  status_code       smallint,
  title             text,
  meta_description  text,
  -- Raw vendor payload retained for reprocessing without a re-fetch.
  raw_payload       jsonb,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,

  CONSTRAINT uq_pages_project_url UNIQUE (project_id, url),
  CONSTRAINT ck_pages_status_code CHECK (status_code IS NULL OR status_code BETWEEN 100 AND 599)
);

-- organisation_id FIRST in every composite index: it is in every WHERE clause.
CREATE INDEX idx_pages_organisation_id_project_id ON pages (organisation_id, project_id)
  WHERE deleted_at IS NULL;
```

`organisation_id` is denormalised onto every table even where it is reachable via
`project_id`. It makes tenant scoping a single predicate, enables it as the
leading index column, and is a prerequisite for row-level security.

---

## 4. Tenant isolation

The highest-stakes property in the schema.

| Layer      | Control                                                                                                               |
| ---------- | --------------------------------------------------------------------------------------------------------------------- |
| Column     | `organisation_id NOT NULL` on every table holding customer data                                                       |
| Index      | Leading column of every composite index                                                                               |
| Repository | **No method exposes an unscoped query.** The tenant comes from the authenticated principal, never a request parameter |
| RLS        | Evaluated in Phase 3 as defence in depth                                                                              |
| Tests      | Adversarial tests that _attempt_ cross-tenant reads and must fail                                                     |

```ts
// ✗ the caller can forget, or be tricked into passing another tenant's id
findPages(filter: PageFilter): Promise<Page[]>;

// ✓ tenant is a required, separate argument sourced from the verified token
findPages(organisationId: OrganisationId, filter: PageFilter): Promise<Page[]>;
```

Row-level security is attractive as a backstop precisely because it fails
_closed_: a repository method that forgets its scope returns nothing rather than
everything. The cost is that every connection must set the tenant context, which
interacts awkwardly with connection pooling — hence "evaluate", not "adopt".

---

## 5. Migrations

| Rule                              | Detail                                                                                                                                         |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Forward-only                      | No down migrations. A rollback is a new forward migration — down migrations are written once, never tested, and destroy data when finally used |
| One concern each                  | Reviewable in isolation                                                                                                                        |
| Committed and reviewed            | Same standard as code                                                                                                                          |
| Run in CI against real Postgres   | Not a mock, not SQLite                                                                                                                         |
| Idempotent where possible         | `IF NOT EXISTS`                                                                                                                                |
| **Never destructive in one step** | See expand/contract                                                                                                                            |

### Expand / contract

Zero-downtime schema change with old and new code running simultaneously.

```mermaid
graph LR
    A[1. Expand<br/>add nullable column] --> B["2. Backfill<br/>batched, resumable"]
    B --> C[3. Dual-write<br/>deploy code writing both]
    C --> D[4. Migrate reads<br/>deploy code reading new]
    D --> E[5. Contract<br/>drop old column]
```

Renaming `pages.title` to `pages.page_title`:

1. Add `page_title text` (nullable).
2. Backfill in batches, resumable, throttled.
3. Deploy code writing both columns.
4. Deploy code reading `page_title`.
5. After a full deploy cycle, drop `title`.

Each step is independently deployable and rollback-safe. A single
`ALTER TABLE … RENAME` breaks every running instance of the old code.

### Locking hazards

| Operation                            | Hazard                  | Safe approach                            |
| ------------------------------------ | ----------------------- | ---------------------------------------- |
| `ADD COLUMN` with a volatile default | Table rewrite           | Add nullable, backfill, then set default |
| `CREATE INDEX`                       | `ACCESS EXCLUSIVE` lock | `CREATE INDEX CONCURRENTLY`              |
| `ALTER COLUMN TYPE`                  | Full rewrite            | New column + expand/contract             |
| `ADD CONSTRAINT`                     | Full validation scan    | `NOT VALID`, then `VALIDATE CONSTRAINT`  |
| Long transaction                     | Blocks DDL, bloats WAL  | Batch, with `statement_timeout`          |

A `CREATE INDEX` without `CONCURRENTLY` on a large table is a self-inflicted
outage: it takes a lock that blocks all writes for the duration.

---

## 6. Indexing

| Rule                                           | Detail                                                                                                      |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Index for real queries                         | Every index costs write throughput and storage                                                              |
| `organisation_id` leads composite indexes      | It is in every predicate                                                                                    |
| Partial indexes for soft deletes               | `WHERE deleted_at IS NULL`                                                                                  |
| `BRIN` for append-only time-series             | Far smaller than B-tree on ordered data                                                                     |
| `GIN` for `JSONB` and `tsvector`               |                                                                                                             |
| Covering indexes for hot reads                 | `INCLUDE` to enable index-only scans                                                                        |
| Every filterable/sortable API field is indexed | Otherwise it is a table scan ([`api-guidelines.md`](./api-guidelines.md#7-filtering-sorting-sparse-fields)) |
| Review unused indexes                          | `pg_stat_user_indexes`                                                                                      |

### Metrics partitioning

Daily metrics across many pages and keywords grows fast. Partition by month:

```sql
CREATE TABLE page_metrics_daily (
  organisation_id uuid        NOT NULL,
  page_id         uuid        NOT NULL,
  metric_date     date        NOT NULL,
  clicks          integer     NOT NULL DEFAULT 0,
  impressions     integer     NOT NULL DEFAULT 0,
  -- Source matters: GSC and GA4 disagree, and both are "correct".
  source          text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organisation_id, page_id, metric_date, source)
) PARTITION BY RANGE (metric_date);
```

Recording `source` is essential: Search Console and GA4 report different numbers
for the same page and both are legitimately correct. Merging them into one column
makes every discrepancy unexplainable.

Retention: detach and archive old partitions rather than `DELETE` — instant, and
it leaves no bloat.

---

## 7. `JSONB` policy

| Use `JSONB` for                               | Use columns for                      |
| --------------------------------------------- | ------------------------------------ |
| Raw vendor payloads retained for reprocessing | Anything you filter, sort or join on |
| Genuinely schemaless per-provider config      | Anything with a constraint           |
| Sparse attributes with many possible keys     | Anything in a foreign key            |

Promote a field to a real column the moment you query it. `JSONB` predicates
cannot use ordinary indexes, are invisible to constraints, and hide schema drift.

Retaining `raw_payload` is a deliberate cost: it lets us re-derive data after a
mapper bug without re-consuming vendor quota — which for Semrush means real money.

---

## 8. Connections and transactions

| Setting                               | Guidance                                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Pool size                             | `(cores × 2) + effective_spindle_count` as a start; **budget across all replicas** against `max_connections` |
| Pooler                                | PgBouncer in transaction mode for serverless/many-instance deploys                                           |
| Prepared statements                   | Incompatible with transaction-mode pooling — verify ORM settings                                             |
| `statement_timeout`                   | Always set. API: 5 s. Worker: minutes, explicitly                                                            |
| `idle_in_transaction_session_timeout` | Always set — an idle transaction blocks DDL and bloats WAL                                                   |

Transaction rules:

- Keep them short. Never hold one across an HTTP call to a vendor.
- One transaction per use case, at the application boundary — not per repository call.
- Choose isolation deliberately; document anything above `READ COMMITTED`.
- Retry serialisation failures with backoff.
- **Never** do I/O inside a transaction.

"No vendor call inside a transaction" is the rule most easily broken by
accident — and it converts a slow vendor into database connection exhaustion.

---

## 9. Query performance

| Rule                                            | Detail                                                                                                                 |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| No N+1                                          | Batch or join. The most common ORM performance bug                                                                     |
| No unbounded results                            | Every query has a `LIMIT`                                                                                              |
| Keyset pagination                               | `WHERE (created_at, id) < (?, ?)` — `OFFSET` degrades linearly                                                         |
| `EXPLAIN (ANALYZE, BUFFERS)` on new hot queries | Before merge                                                                                                           |
| Log slow queries                                | `log_min_duration_statement=500` is already set in Compose                                                             |
| Aggregate in SQL                                | Not in application code, and never in a model ([`ai-architecture.md`](./ai-architecture.md#9-grounding-and-retrieval)) |

See [`performance.md`](./performance.md) for budgets.

---

## 10. Backups and recovery

| Aspect            | Target                                                    |
| ----------------- | --------------------------------------------------------- |
| Automated backups | Daily full + continuous WAL archiving                     |
| PITR window       | 7 days minimum                                            |
| **RPO**           | ≤ 5 minutes                                               |
| **RTO**           | ≤ 1 hour                                                  |
| Restore drill     | **Quarterly, and recorded.** An untested backup is a hope |
| Encryption        | At rest and in transit                                    |
| Tenant export     | Per-organisation logical export for GDPR portability      |

The restore drill is the row that matters. Backup configuration is easy; the
first real restore is where teams discover the backup was incomplete.

---

## 11. Local development

Provided by `docker-compose.yml`: Postgres 17-alpine, health-checked, named
volume, bound to loopback only.

| Task                  | Command            |
| --------------------- | ------------------ |
| Start                 | `pnpm infra:up`    |
| Reset (destroys data) | `pnpm infra:reset` |
| Logs                  | `pnpm infra:logs`  |

`docker/postgres/init/` runs **once**, on first boot, for superuser-only setup
(extensions, roles). Schema and seed data belong in migrations — anything defined
only in an init script exists on developer machines and nowhere else, which is the
most reliable way to produce a "works locally" bug.

---

## 12. Checklist for a schema change

- [ ] Migration is forward-only and covers one concern
- [ ] `organisation_id` present on any tenant-scoped table, and leads its indexes
- [ ] `created_at` / `updated_at` present
- [ ] `timestamptz`, never `timestamp`
- [ ] Foreign keys with an explicit `ON DELETE`
- [ ] Indexes justified by an actual query
- [ ] `CREATE INDEX CONCURRENTLY` on any populated table
- [ ] Destructive changes follow expand/contract
- [ ] Backfill is batched, resumable and throttled
- [ ] Tested against real Postgres in CI
- [ ] `EXPLAIN` reviewed for new hot queries
- [ ] Rollback path stated in the PR description
