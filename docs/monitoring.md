# Monitoring & Observability

**Status:** Authoritative · **Phase:** 1 (spec) → baseline in **Phase 1**, SLOs in **Phase 18** · **Last reviewed:** 2026-07-31

**Goal: know the system is unhealthy before a customer tells you.**

The specific hazard for this platform: _"the platform is up"_ is nearly
meaningless when one integration has been silently failing for a week. Per-connector
observability is therefore a first-class requirement, not a refinement.

Logging conventions are in [`logging.md`](./logging.md).

---

## 1. The three signals, and which question each answers

| Question                                                           | Signal                                |
| ------------------------------------------------------------------ | ------------------------------------- |
| "What happened in this specific request?"                          | **Logs**                              |
| "What is the GSC sync failure rate this hour?"                     | **Metrics** — never counted log lines |
| "Where did these 4 seconds go?"                                    | **Traces**                            |
| "What did we change on this customer's site, and who approved it?" | **Audit log**                         |

Building a dashboard on counted log lines is fragile and expensive. If you want a
graph, emit a metric.

---

## 2. Tracing

OpenTelemetry, propagating W3C `traceparent` across every hop **including the
queue** — the boundary where most tracing setups lose the thread.

```mermaid
graph LR
    B[Browser] -->|traceparent| D[dashboard]
    D -->|traceparent| A[api]
    A -->|traceparent in job payload| Q[(Redis)]
    Q --> W[worker]
    W -->|new child span| V[Vendor API]
    W --> P[(PostgreSQL)]
```

### Span conventions

| Span        | Name                                      | Key attributes                                     |
| ----------- | ----------------------------------------- | -------------------------------------------------- |
| HTTP server | `GET /v1/projects/{id}`                   | `http.route`, `http.status_code`, `tenant.id`      |
| DB query    | `pg.query pages`                          | `db.operation`, `db.table`, row count              |
| Vendor call | `connector.request google-search-console` | `provider`, `http.status_code`, `retry.attempt`    |
| Job         | `job.sync-search-analytics`               | `job.name`, `job.attempt`, `tenant.id`             |
| AI call     | `ai.complete content-brief`               | `ai.provider`, `ai.model`, token counts, `ai.cost` |

Rules:

- Use the **route template**, never the concrete URL — `/v1/projects/{id}`, not
  `/v1/projects/abc`. Concrete URLs explode cardinality.
- `tenant.id` on every span; it is how you answer "is this one customer or everyone?"
- **Never** put a token, credential or prompt content in a span attribute. Spans
  are stored and searchable.
- Sample at 10% baseline, but **100% of errors** and 100% of slow requests.

---

## 3. Metrics

Prometheus naming: `snake_case`, unit-suffixed, `lookup_ai_` prefixed.

### RED — for every request-serving surface

| Metric                                                  | Type      |
| ------------------------------------------------------- | --------- |
| `lookup_ai_http_requests_total{route,method,status}`    | Counter   |
| `lookup_ai_http_request_duration_seconds{route,method}` | Histogram |
| `lookup_ai_http_requests_in_flight`                     | Gauge     |

### USE — for resources

| Metric                                           | Type      |
| ------------------------------------------------ | --------- |
| `lookup_ai_db_pool_connections{state}`           | Gauge     |
| `lookup_ai_db_query_duration_seconds{operation}` | Histogram |
| `lookup_ai_redis_commands_total{command,status}` | Counter   |
| `lookup_ai_queue_depth{queue}`                   | Gauge     |
| `lookup_ai_queue_oldest_job_age_seconds{queue}`  | Gauge     |

### Connector — the ones that actually matter here

| Metric                                                     | Why                                                              |
| ---------------------------------------------------------- | ---------------------------------------------------------------- |
| `lookup_ai_connector_sync_duration_seconds{provider}`      | Detects a vendor slowing down                                    |
| `lookup_ai_connector_sync_items_total{provider,outcome}`   | Throughput and failure ratio                                     |
| `lookup_ai_connector_requests_total{provider,status}`      | Rate-limit pressure                                              |
| `lookup_ai_connector_quota_units_consumed_total{provider}` | **Semrush cost control**                                         |
| `lookup_ai_connector_credential_age_seconds{provider}`     | Catches refresh that quietly stopped working                     |
| `lookup_ai_connector_reauth_required{provider}`            | Should be near zero; a spike means a vendor changed policy       |
| `lookup_ai_connector_last_success_timestamp{provider}`     | **Freshness** — the single best "is it actually working?" signal |

### AI

| Metric                                                     | Why                            |
| ---------------------------------------------------------- | ------------------------------ |
| `lookup_ai_ai_requests_total{provider,model,task,outcome}` | Volume and failure rate        |
| `lookup_ai_ai_tokens_consumed_total{provider,model,kind}`  | `kind` = input/output/cached   |
| `lookup_ai_ai_cost_usd_total{provider,model,task}`         | Spend attribution              |
| `lookup_ai_ai_request_duration_seconds{provider,model}`    | Latency                        |
| `lookup_ai_ai_budget_utilisation_ratio{tenant_bucket}`     | Approaching caps               |
| `lookup_ai_ai_schema_repair_total{task}`                   | Rising = a prompt is degrading |

### Cardinality discipline

**Never** use `userId`, `organisationId`, a URL, or a keyword as a metric label.
Each unique combination is a stored time series; unbounded labels are the standard
way to take down a metrics backend and produce a surprising bill.

For per-tenant questions, use a bucketed label (`tenant_bucket="enterprise"`) and
rely on logs or traces for the specific tenant.

---

## 4. SLIs and SLOs

An SLO is a promise with an error budget. Without a budget, every alert is equally
urgent and therefore ignored.

| Service                 | SLI                                              | SLO (30-day)          |
| ----------------------- | ------------------------------------------------ | --------------------- |
| Dashboard availability  | Successful page loads / total                    | 99.9%                 |
| API availability        | Non-5xx / total                                  | 99.9%                 |
| API latency             | Requests under 500 ms (p95)                      | 99%                   |
| Job execution           | Jobs succeeding within 5× expected duration      | 99%                   |
| **Connector freshness** | Integrations synced within their expected window | **99%, per provider** |
| AI availability         | Requests answered by _some_ provider             | 99.5%                 |

Connector freshness is per provider deliberately. A single aggregate SLO lets one
integration fail continuously while the number stays green.

### Alert on burn rate, not on events

| Burn rate      | Meaning                | Response |
| -------------- | ---------------------- | -------- |
| 14.4× over 1 h | Budget gone in ~2 days | **Page** |
| 6× over 6 h    | Budget gone in ~5 days | **Page** |
| 3× over 24 h   | Budget at risk         | Ticket   |
| 1×             | Normal                 | Nothing  |

Alerting on individual errors produces fatigue, and fatigue produces ignored
pages. Alert when the _promise_ is at risk.

---

## 5. Alerts

Every alert must be **actionable** and **link to a runbook**. An alert nobody can
act on gets muted, and then the muting outlives the reason.

### Page immediately

| Condition                                | Why                        |
| ---------------------------------------- | -------------------------- |
| Error-budget burn ≥ 6×                   | The SLO is at real risk    |
| API 5xx > 5% for 5 min                   | Users are affected         |
| Database unreachable                     | Total outage               |
| Queue depth growing with zero throughput | Workers are dead or wedged |
| Certificate expiring in < 7 days         | Preventable full outage    |
| Any process crash-looping                |                            |

### Ticket, next business day

| Condition                                         |
| ------------------------------------------------- |
| A connector has not synced successfully in 24 h   |
| `reauth_required` spike for one provider          |
| AI budget at 80% for any tenant                   |
| p95 latency degraded 50% week over week           |
| Disk or memory trending to exhaustion in < 7 days |
| A new high-severity dependency advisory           |
| Dead-letter queue non-empty                       |

### Never alert on

Single request failures · individual retries that then succeeded · expected vendor
429s · `warn` logs · deploy events · CPU spikes without user impact.

---

## 6. Dashboards

Four, each answering one question. Dashboards proliferate and then nobody trusts
any of them, so the set is fixed.

| Dashboard            | Question                                       | Contents                                                              |
| -------------------- | ---------------------------------------------- | --------------------------------------------------------------------- |
| **Service health**   | "Are we up?"                                   | RED per service, SLO burn, error budget remaining                     |
| **Connector health** | "Is every integration working?"                | Per-provider freshness, failure rate, quota consumption, reauth count |
| **AI usage**         | "What are we spending and is quality holding?" | Tokens, cost by task and tenant bucket, latency, schema-repair rate   |
| **Infrastructure**   | "Will we run out of something?"                | Pool, memory, queue depth, disk, partitions                           |

Connector health is the one the on-call engineer opens first, because it is where
silent failure lives.

---

## 7. Health endpoints

| Endpoint  | Checks                                                  | Used by                         |
| --------- | ------------------------------------------------------- | ------------------------------- |
| `/health` | Process is alive. **No dependency checks**              | Liveness probe                  |
| `/ready`  | Postgres reachable, Redis reachable, migrations applied | Readiness probe / load balancer |

Keeping dependency checks out of `/health` is important: if liveness fails when
the database blips, the orchestrator restarts every healthy instance and converts
a brief database issue into a full outage.

Both are unauthenticated but reveal nothing — a boolean and a status string, never
version numbers or dependency hostnames.

---

## 8. Error tracking

| Aspect            | Decision                                                |
| ----------------- | ------------------------------------------------------- |
| Tool              | Sentry (`SENTRY_DSN` already in the env template)       |
| Release tagging   | Every event tagged with the build SHA                   |
| Source maps       | Uploaded at build, **not served publicly**              |
| Grouping          | By error `code` plus stack fingerprint                  |
| PII               | Scrubbed before send; the same redaction policy as logs |
| Expected failures | **Not** sent — a vendor 429 is not an exception         |

That last row matters: sending handled vendor failures to the error tracker makes
the real signal unfindable within a week.

---

## 9. Runbooks

An alert without a runbook is an alert that will be handled badly at 3am by
someone who did not write the code.

Every paging alert has a runbook containing: what the alert means, likely causes
in order of probability, diagnostic queries, mitigation steps, escalation path,
and how to verify recovery.

Initial set (Phase 18): API 5xx elevated · database connection exhaustion · queue
backlog · a connector failing for all tenants · AI provider outage · certificate
expiry · deploy rollback.

Runbooks are **rehearsed**, not just written. An unrehearsed runbook is a
document, not a capability — the same principle as an untested backup.

---

## 10. Correlation across signals

The property that makes an incident tractable:

```
Alert fires
  → dashboard shows p95 latency up on POST /v1/integrations/{id}/sync
  → exemplar trace from the histogram bucket
  → trace shows 3.8 s in connector.request google-search-console
  → span carries requestId + tenantId
  → logs filtered by requestId show a 429 retry loop
  → connector dashboard confirms quota exhaustion for that tenant
```

This requires `requestId` and `traceId` to be present in logs, traces **and** the
job payload. That is why [`logging.md`](./logging.md) makes propagation through
the queue mandatory rather than best-effort.

---

## 11. Retention and cost

| Data                      | Retention                                 |
| ------------------------- | ----------------------------------------- |
| Metrics (raw)             | 15 days                                   |
| Metrics (5-minute rollup) | 13 months — for year-over-year comparison |
| Traces                    | 7 days, sampled                           |
| Application logs          | 30 days hot, 90 cold                      |
| **Audit logs**            | **1 year minimum**, append-only           |
| Error events              | 90 days                                   |

Observability cost scales with cardinality and volume, and can quietly exceed
compute cost. Sampling and label discipline are the controls.

---

## 12. Phase 1 minimum

Not everything above ships at once. The baseline that must exist before feature
work proceeds:

- [ ] Structured JSON logging with `requestId` correlation
- [ ] `requestId` propagated through the queue
- [ ] `/health` and `/ready`
- [ ] RED metrics for the API
- [ ] Error tracking with release tagging
- [ ] One dashboard: service health
- [ ] Redaction verified by test

Full tracing, SLOs, burn-rate alerting and runbooks are Phase 18.
