# Logging

**Status:** Authoritative · **Phase:** 1 (spec) → implemented in **Phase 1/2** · **Last reviewed:** 2026-07-31

The contract already exists as a port in `@lookup-ai/logger`. This document
specifies the adapter and the conventions every caller follows.

Metrics and traces are in [`monitoring.md`](./monitoring.md); what is _never_
logged is enforced here.

---

## 1. Why a port, not a library

Logging reaches into every layer, **including the domain**. If domain code
imports Pino, that library becomes un-removable and the domain becomes untestable
without it. So the interface lives in `packages/logger` and the adapter is
injected.

```ts
export interface Logger {
  readonly trace: (message: string, context?: LogContext) => void;
  readonly debug: (message: string, context?: LogContext) => void;
  readonly info: (message: string, context?: LogContext) => void;
  readonly warn: (message: string, context?: LogContext) => void;
  readonly error: (message: string, error?: unknown, context?: LogContext) => void;
  readonly fatal: (message: string, error?: unknown, context?: LogContext) => void;
  readonly child: (bindings: LogContext & LogCorrelation) => Logger;
}
```

The fixed `(message, context?)` shape is deliberate. A variadic
`log(...args: unknown[])` guarantees the output stops being parseable within a
month, because someone will interpolate.

**Implementation:** Pino. Fastest mature JSON logger in Node, with native child
loggers and redaction.

---

## 2. Structured, never interpolated

```ts
// ✗ unqueryable. You cannot ask "how many syncs failed for GSC last hour?"
logger.info(`Synced ${count} pages for ${provider} in ${ms}ms`);

// ✓ every field is a queryable dimension
logger.info('Connector sync completed', {
  provider,
  pageCount: count,
  durationMs: ms,
});
```

The message is a **stable, low-cardinality string** — it is effectively an event
name. Never put an id, a count or a duration in it; those go in the context.

---

## 3. Levels

```ts
export const LOG_LEVEL_SEVERITY: Readonly<Record<LogLevel, number>> = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
  fatal: 60,
};
```

| Level   | Use for                                                                             | Production default | Actionable? |
| ------- | ----------------------------------------------------------------------------------- | ------------------ | ----------- |
| `trace` | Request/response bodies, loop internals                                             | Off                | No          |
| `debug` | Decision points, cache hits, chosen model                                           | Off                | No          |
| `info`  | Notable expected events: sync completed, job finished, user logged in               | **On**             | No          |
| `warn`  | Recovered or degraded: retry succeeded, fell back to another AI provider, quota 80% | **On**             | Eventually  |
| `error` | An operation failed. A user or a job is affected                                    | **On**             | Yes         |
| `fatal` | Process cannot continue; exiting                                                    | **On**             | Immediately |

The most common mistakes, in order of frequency:

1. **`error` for an expected vendor 429.** That is `warn` — it is handled, retried
   and normal. Logging it as `error` destroys the meaning of your error rate.
2. **`info` inside a loop.** One record per item over 50,000 pages is a bill, not
   a log.
3. **`debug` for something you actually need in production.** If you need it to
   diagnose an incident, it is `info` or a metric.

---

## 4. Required fields

Every record carries these automatically, injected by the logger — never passed
by hand at call sites.

| Field                | Source                                 | Always?            |
| -------------------- | -------------------------------------- | ------------------ |
| `timestamp`          | ISO 8601 UTC, millisecond precision    | Yes                |
| `level`              |                                        | Yes                |
| `message`            |                                        | Yes                |
| `service`            | `api` \| `worker` \| `dashboard`       | Yes                |
| `version`            | Build SHA — which deploy produced this | Yes                |
| `environment`        | `Environment`                          | Yes                |
| `requestId`          | Per request or job execution           | In a request/job   |
| `traceId` / `spanId` | W3C trace context                      | When tracing is on |
| `tenantId`           | `organisationId`                       | In tenant context  |
| `userId`             | Acting user; absent for scheduled jobs | When a user acts   |

Domain-specific fields use the canonical names from
[`naming-conventions.md`](./naming-conventions.md#11-log-fields-and-metrics):
`provider`, `jobName`, `jobId`, `attempt`, `durationMs`, `outcome`.

**Consistency matters more than completeness.** `durationMs` everywhere is worth
more than a mix of `duration`, `elapsed`, `timeTaken` and `ms`.

---

## 5. Correlation

The feature that makes logs usable during an incident: one identifier that ties a
user action to every downstream consequence.

```mermaid
sequenceDiagram
    participant B as Browser
    participant D as dashboard
    participant A as api
    participant Q as Redis
    participant W as worker
    participant V as Vendor

    B->>D: navigate
    Note over D: requestId = req_01H…
    D->>A: X-Lookup-Request-Id: req_01H…
    Note over A: same requestId, child logger
    A->>Q: enqueue { requestId }
    W->>Q: consume
    Note over W: child logger inherits requestId
    W->>V: fetch
    Note over W: log carries requestId + provider
```

`requestId` is **propagated through the queue payload**. Without that, the trail
dies at the enqueue boundary — precisely where the interesting work begins.

Implementation: `AsyncLocalStorage` holds the correlation context so call sites
do not thread a logger through every function.

```ts
// At the boundary — once per request or job.
const requestLogger = logger.child({ requestId, tenantId, userId });

// Downstream: no repetition, every record carries the identifiers.
requestLogger.info('Connector sync queued', { provider, jobId });
```

---

## 6. Redaction

```ts
export const REDACTED_FIELDS = [
  'password',
  'token',
  'accessToken',
  'refreshToken',
  'apiKey',
  'api_key',
  'authorization',
  'cookie',
  'secret',
  'clientSecret',
  'privateKey',
  'jwt',
  'sessionId',
] as const;
export const REDACTION_PLACEHOLDER = '[REDACTED]';
```

| Rule                    | Detail                                                                                       |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| Declared as data        | A reviewer sees the complete list in one place, and a test asserts every one is stripped     |
| Applied by the adapter  | Not by call sites. Relying on discipline fails on the first tired afternoon                  |
| Deep                    | Nested objects and arrays too                                                                |
| Placeholder is constant | So log pipelines can match on it                                                             |
| Belt and braces         | The `Secret<T>` brand in `@lookup-ai/config` makes leaking a secret a **type** error as well |

### Never log these, redaction or not

- Passwords, in any form, at any level — including `trace`
- Access, refresh, or connector OAuth tokens
- Decrypted connector credentials
- `ENCRYPTION_KEY`, `JWT_SECRET`, or any signing material
- Full request bodies on auth endpoints
- Customer content in bulk — it is their data, and it is a residency question
- Full LLM prompts containing customer data (log a hash and the template version instead — see [`prompts.md`](./prompts.md))
- PII beyond what is operationally necessary

```ts
// ✗ logs the entire credential object, including ciphertext and possibly plaintext
logger.debug('Loaded credential', { credential });

// ✓ log the facts you would actually query on
logger.debug('Loaded credential', {
  provider: credential.provider,
  expiresAt: credential.expiresAt,
  scopeCount: credential.scopes.length,
});
```

---

## 7. Errors in logs

```ts
// The error is a first-class parameter, not stuffed into context: the adapter
// serialises message, name, stack AND the full `cause` chain.
logger.error('Connector sync failed', error, { provider, jobId, attempt });
```

| Rule                                                   | Why                                               |
| ------------------------------------------------------ | ------------------------------------------------- |
| Pass the `Error`, never `error.message`                | The stack and cause chain are the useful parts    |
| Log where the error is **handled**, not at every level | One error, five records, no clarity               |
| Include `code` and `retryability`                      | Lets a query separate "will retry" from "gave up" |
| Never log an expected, handled vendor 429 as `error`   | It is `warn`                                      |

---

## 8. Volume control

Logging is a cost centre and, at scale, a performance factor.

| Technique       | Applied to                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------- |
| Level filtering | `debug`/`trace` off in production. Filtering happens **before** formatting, so the cost is an integer compare |
| Sampling        | High-volume `info` (per-page crawl results) sampled at 1–10%; **errors are never sampled**                    |
| Aggregation     | One summary record per batch, not one per item                                                                |
| Rate limiting   | Identical repeated messages collapsed with a count                                                            |
| Dynamic level   | Per-tenant temporary `debug` for support, time-boxed and audit-logged                                         |

```ts
// ✗ 50,000 records
for (const page of pages) logger.info('Crawled page', { url: page.url });

// ✓ one record, same operational value
logger.info('Crawl batch completed', {
  pageCount: pages.length,
  failedCount: failures.length,
  durationMs,
});
```

---

## 9. Output and transport

| Environment | Format                        | Destination        |
| ----------- | ----------------------------- | ------------------ |
| Local       | Pretty, colourised            | stdout             |
| Test        | Silent unless asserting       | Buffer             |
| CI          | JSON                          | stdout             |
| Production  | **JSON, one object per line** | stdout → collector |

Always **stdout**, never a file. Files require rotation, disk monitoring, and are
lost when a container dies. The platform collects stdout. Never enable
pretty-printing in production: it is slow and breaks ingestion.

| Log class                                                   | Retention                                        |
| ----------------------------------------------------------- | ------------------------------------------------ |
| Application                                                 | 30 days hot, 90 days cold                        |
| **Audit** ([`security.md`](./security.md#11-audit-logging)) | **1 year minimum**, append-only, separate stream |
| Access                                                      | 90 days                                          |

---

## 10. Logs, metrics or traces?

The most common design mistake is using logs for all three.

| Question                                                       | Tool                                |
| -------------------------------------------------------------- | ----------------------------------- |
| "What happened in this specific request?"                      | **Logs**                            |
| "What is the error rate for GSC syncs?"                        | **Metrics** — never count log lines |
| "Where did these 4 seconds go?"                                | **Traces**                          |
| "What did we do to this customer's site, and who approved it?" | **Audit log**                       |

A dashboard built on counted log lines is fragile and expensive. Emit a metric.

---

## 11. Checklist

- [ ] Message is stable and low-cardinality; variables are in context
- [ ] Level is correct — handled vendor failures are `warn`, not `error`
- [ ] No secret, token, password or decrypted credential can reach the record
- [ ] `requestId` present, and propagated into any enqueued job
- [ ] `tenantId` present in tenant context
- [ ] Errors passed as the error parameter, with `cause` intact
- [ ] Nothing logged per-item in a large loop
- [ ] Anything needed for a dashboard is a metric, not a log query
- [ ] A test asserts redaction for any new sensitive field
