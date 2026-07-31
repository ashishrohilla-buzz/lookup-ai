# Error Handling

**Status:** Authoritative · **Phase:** 1 · **Last reviewed:** 2026-07-31

In a platform whose job is calling ten flaky third-party APIs, **failure is
normal control flow**, not an exceptional event. The design follows from that.

Wire format is in [`api-guidelines.md`](./api-guidelines.md#5-errors--rfc-9457-problem-details);
what gets logged is in [`logging.md`](./logging.md).

---

## 1. The central decision: values vs. exceptions

| Failure is…                                                                               | Mechanism                   | Rationale                                                                             |
| ----------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------- |
| **Expected** — rate limit, expired token, malformed vendor payload, validation, not-found | `Result<T, E>` return value | The compiler forces the caller to handle it. These _will_ happen, on a normal Tuesday |
| **Exceptional** — programmer error, corrupt state, unreachable branch, misconfiguration   | `throw`                     | Nobody can meaningfully handle it locally; it should reach the top and be reported    |

```ts
export type Result<TValue, TError = Error> =
  { readonly ok: true; readonly value: TValue } | { readonly ok: false; readonly error: TError };
```

The discriminated union is the point: you cannot reach `.value` without narrowing,
so you cannot forget the failure branch.

```ts
const result = await searchConsole.fetchSearchAnalytics(query);
if (!result.ok) {
  // Compiler-enforced. Forgetting this branch does not compile.
  return handleVendorFailure(result.error);
}
persist(result.value);
```

### Why not exceptions everywhere?

An exception is invisible in a signature. `fetchReport(): Promise<Report>` claims
it returns a report; it might throw six different vendor conditions and the
caller has no way to know. With nine connectors that is nine invisible contracts.

### Why not `Result` everywhere?

Programmer errors have no meaningful local handler. A null-pointer or an
impossible enum should crash loudly, be reported, and get fixed — wrapping it in
a `Result` just spreads the noise.

**Rule of thumb:** if a reasonable caller might want to _do something specific_
about it, it is a `Result`. If the only sane response is "log it and give up",
throw.

---

## 2. Error taxonomy

```mermaid
graph TB
    APP[AppError<br/>abstract base]
    APP --> DOM[DomainError<br/>business rule violated]
    APP --> VAL[ValidationError<br/>bad input]
    APP --> AUTHN[AuthenticationError]
    APP --> AUTHZ[AuthorisationError]
    APP --> NF[NotFoundError]
    APP --> CONF[ConflictError]
    APP --> INFRA[InfrastructureError]
    INFRA --> DB[DatabaseError]
    INFRA --> CACHE[CacheError]
    INFRA --> QUEUE[QueueError]
    APP --> VEND[VendorError]
    VEND --> RL[RateLimitedError]
    VEND --> REAUTH[ReauthorisationRequiredError]
    VEND --> UNAVAIL[VendorUnavailableError]
    VEND --> CONTRACT[VendorContractError<br/>shape changed]
    APP --> CFG[ConfigurationError]
    APP --> BUDGET[BudgetExceededError]
```

Every error carries three machine-readable properties. These are what let the
retry policy, the HTTP mapper and the alerting rules all make decisions without
string-matching a message.

```ts
export abstract class AppError extends Error {
  /** Stable, greppable, safe to expose to clients. */
  public abstract readonly code: string;
  /** Drives the retry policy — see §3. */
  public abstract readonly retryability: Retryability;
  /** Structured context for logs. MUST contain no secrets. */
  public readonly context: LogContext;

  protected constructor(message: string, context: LogContext = {}, options?: { cause?: unknown }) {
    super(message, options);
    // Restores the prototype chain, lost when subclassing a built-in.
    // Without it, `instanceof` returns false.
    this.name = new.target.name;
    this.context = context;
  }
}

export type Retryability =
  | 'retryable' // transient; retry with backoff
  | 'retryable-after' // retry, but honour a specific delay (429)
  | 'fatal' // will never succeed; do not retry
  | 'needs-action'; // requires a human (reauthorise, fix config)
```

Always set `cause`. Losing the original error in a wrapper is the most common
reason a production stack trace is useless.

---

## 3. Retry policy

Retryability is a property of the error, not a decision at the call site. That
means one policy, applied consistently.

| Retryability      | Typical cause                         | Policy                                                   |
| ----------------- | ------------------------------------- | -------------------------------------------------------- |
| `retryable`       | 5xx, connection reset, timeout        | Exponential backoff **with full jitter**, max 5 attempts |
| `retryable-after` | 429 with `Retry-After`                | Honour the header exactly; never back off faster         |
| `fatal`           | 400, 404, validation, contract change | **No retry.** Dead-letter immediately                    |
| `needs-action`    | 401/403 revoked grant, missing config | No retry. Surface in the UI as "needs reauthorisation"   |

```ts
// Full jitter: base * 2^attempt, then a uniform random point in [0, that).
// Without jitter, every worker that failed during an outage retries in lockstep
// and hammers the vendor the instant it recovers — a self-inflicted thundering herd.
function backoffMs(attempt: number, baseMs = 1_000, capMs = 60_000): number {
  const exponential = Math.min(capMs, baseMs * 2 ** attempt);
  return Math.random() * exponential;
}
```

Never retry a non-idempotent write without an idempotency key — that is how one
click becomes three Jira tickets.

### Circuit breaker

Per provider, per tenant.

| State       | Behaviour                                                                  |
| ----------- | -------------------------------------------------------------------------- |
| `closed`    | Normal                                                                     |
| `open`      | Fail fast for a cool-down window. Do not queue more work for that provider |
| `half-open` | Allow one probe; success closes, failure re-opens                          |

Opening after a threshold of consecutive failures protects both us (workers not
blocked on a dead vendor) and them (we stop adding load to an incident).

---

## 4. Partial success is a first-class outcome

Bulk operations across nine connectors will routinely half-succeed. Modelling
that as boolean success/failure loses information the user needs.

```ts
export interface BulkOutcome<TItem, TError = AppError> {
  readonly succeeded: readonly TItem[];
  readonly failed: readonly { readonly item: TItem; readonly error: TError }[];
  readonly outcome: 'succeeded' | 'partial' | 'failed';
}
```

```ts
// Promise.allSettled, not Promise.all: one page failing must not discard the
// other 499 that succeeded.
const settled = await Promise.allSettled(pages.map(publishPage));
```

Reported as `partial` on the job status ([`api-guidelines.md`](./api-guidelines.md#8-long-running-operations)),
with the per-item failures enumerated. A user must be able to see _which_ three
of 500 pages failed and why, then retry only those.

---

## 5. HTTP mapping

One mapper, in the presentation layer. Domain code never knows an HTTP status.

| Error                          | Status | `type` slug                            |
| ------------------------------ | ------ | -------------------------------------- |
| `ValidationError`              | 422    | `validation-failed`                    |
| `AuthenticationError`          | 401    | `authentication-required`              |
| `AuthorisationError`           | 403    | `permission-denied`                    |
| `NotFoundError`                | 404    | `resource-not-found`                   |
| `ConflictError`                | 409    | `conflict`                             |
| `RateLimitedError` (ours)      | 429    | `rate-limited`                         |
| `ReauthorisationRequiredError` | 409    | `integration-reauthorisation-required` |
| `BudgetExceededError`          | 429    | `ai-budget-exceeded`                   |
| `VendorUnavailableError`       | 502    | `upstream-unavailable`                 |
| Vendor timeout                 | 504    | `upstream-timeout`                     |
| `VendorContractError`          | 502    | `upstream-contract-changed`            |
| `ConfigurationError`           | 500    | `internal-error` (detail suppressed)   |
| Anything unmapped              | 500    | `internal-error`                       |

**Cross-tenant access returns 404, not 403.** A 403 confirms the id exists.

### The unmapped case

```ts
// Any error without an explicit mapping becomes a generic 500. The real error is
// logged in full with its requestId; the client gets a correlation handle and
// nothing else. Leaking a stack trace or a SQL fragment is an information
// disclosure vulnerability, not a debugging convenience.
return {
  type: `${ERROR_DOCS_BASE}/internal-error`,
  title: 'Internal server error',
  status: 500,
  detail: 'An unexpected error occurred. Quote the request id when contacting support.',
  requestId,
};
```

---

## 6. Vendor errors

Every adapter translates vendor-specific failures into our taxonomy **at the
boundary**. A vendor's status codes must never leak inward.

```ts
function toVendorError(response: Response, provider: IntegrationProvider): VendorError {
  const retryAfter = parseRetryAfter(response.headers.get('retry-after'));

  switch (true) {
    case response.status === 429:
      // GSC and Semrush both 429, but only one sends Retry-After. Where it is
      // absent we fall back to our own backoff rather than guessing a value.
      return new RateLimitedError(provider, retryAfter);
    case response.status === 401 || response.status === 403:
      // The grant was revoked or scopes changed. Retrying cannot help; the user
      // must reconnect. Surfacing this as a 500 is what makes integrations
      // "randomly stop working" from a customer's point of view.
      return new ReauthorisationRequiredError(provider);
    case response.status >= 500:
      return new VendorUnavailableError(provider, response.status);
    default:
      return new VendorContractError(provider, response.status);
  }
}
```

Per-provider quirks are tabulated in [`connectors.md`](./connectors.md).

---

## 7. Worker error handling

| Situation                                | Behaviour                                                                                                             |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `retryable` error                        | Throw so the queue counts the attempt and applies backoff                                                             |
| `fatal` error                            | Do **not** throw — mark the job failed and dead-letter it. Retrying wastes the vendor's quota and ours                |
| `needs-action`                           | Mark the integration as needing reauthorisation; notify; do not retry                                                 |
| Attempts exhausted                       | Dead-letter with the full error chain preserved                                                                       |
| Unhandled rejection / uncaught exception | Log and **exit non-zero** — the orchestrator restarts a known-good process rather than continuing in an unknown state |
| `SIGTERM` mid-job                        | Stop consuming, finish in-flight work within the grace period, then exit                                              |

The last two are already implemented in `apps/worker/src/main.ts`. Continuing
after an unhandled rejection means running with corrupt state, which is strictly
worse than a restart.

---

## 8. Front end

| Boundary                      | Handles                                                        |
| ----------------------------- | -------------------------------------------------------------- |
| `error.tsx` per route segment | Render failures — scoped so one widget does not blank the page |
| `global-error.tsx`            | Root layout failures                                           |
| Server Action results         | Return a typed failure; do not throw across the boundary       |
| Form validation               | Field-level, from the same schema the server uses              |

Messages must be actionable and must not leak internals:

| Situation     | ✗                                | ✓                                                                        |
| ------------- | -------------------------------- | ------------------------------------------------------------------------ |
| Vendor 500    | `Request failed with status 500` | `Google Search Console is not responding. We will retry automatically.`  |
| Revoked grant | `401 Unauthorized`               | `Your GitHub connection expired. Reconnect to resume syncing.`           |
| Rate limited  | `429`                            | `Semrush's hourly limit is reached. Syncing resumes at 14:20.`           |
| Unknown       | Stack trace                      | `Something went wrong. Quote reference req_01H… if you contact support.` |

Always surface the `requestId`. It is the difference between a five-minute
support interaction and an hour of log archaeology.

---

## 9. What never to do

| Anti-pattern                                     | Why it is dangerous                                                                       |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `catch {}` — swallowing                          | The failure becomes invisible; data loss looks like success                               |
| `catch (e) { throw new Error('failed') }`        | Destroys the cause and the stack. Always pass `{ cause }`                                 |
| String-matching messages                         | `error.message.includes('rate limit')` breaks when a vendor rewords a message. Use `code` |
| Returning 200 with `{ success: false }`          | Defeats HTTP caching, monitoring and every client library                                 |
| Retrying a `fatal` error                         | Burns quota and delays the real signal                                                    |
| Logging an error at every level as it propagates | One error, five log lines, no clarity. Log where it is **handled**                        |
| Leaking internals in `detail`                    | Information disclosure                                                                    |
| Alerting on every error                          | Alert fatigue; alert on **error-budget burn** ([`monitoring.md`](./monitoring.md))        |

---

## 10. Testing requirements

Failure paths are where the bugs live, so they are not optional. From
[`testing.md`](./testing.md):

- Every adapter has tests for 429, 401, 500, timeout, and a malformed payload.
- Retry policy is tested with a fake clock — never with real sleeps.
- Idempotency is tested by replaying the same operation and asserting one effect.
- Partial-success paths assert both the successes and the enumerated failures.
- The circuit breaker's three transitions are covered.
