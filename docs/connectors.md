# Connector Framework

**Status:** Authoritative · **Phase:** 1 (spec) → framework in **Phase 6**, providers in **7–13** · **Last reviewed:** 2026-07-31

**Goal: make the ninth integration as cheap as the second.**

Nine providers must not mean nine architectures. This document defines the single
contract every one of them implements, and records the per-provider quirks that
would otherwise be discovered painfully, one at a time.

---

## 1. Position in the architecture

A connector is an **infrastructure adapter** implementing an **application port**.
It is a leaf node. Nothing inward knows it exists.

```mermaid
graph LR
    UC[Application<br/>use case] -->|depends on| PORT[ConnectorPort<br/>interface]
    ADAPTER[Infrastructure<br/>WordPressAdapter] -.->|implements| PORT
    ADAPTER --> SDK[Vendor HTTP API]
    ADAPTER --> MAPPER[Mapper]
    MAPPER --> DOMAIN[Domain model]
```

Two rules with no exceptions:

1. **Vendor shapes never travel inward.** Mapping happens in the adapter, at the
   boundary. A `SearchAnalyticsRow` from Google does not reach a use case.
2. **Rate limits, quotas and retry counts are configuration**, not literals
   buried in an adapter.

If adding a provider requires editing the framework, the port is wrong — fix the
abstraction rather than special-casing the vendor.

---

## 2. The port

```ts
export interface Connector<TSyncCursor = string> {
  readonly provider: IntegrationProvider;
  readonly capabilities: ConnectorCapabilities;

  /** Build the provider's consent URL. State and PKCE verifier are supplied. */
  readonly buildAuthorisationUrl: (params: AuthorisationParams) => string;

  /** Exchange the callback code for tokens. Returns a credential to encrypt. */
  readonly completeAuthorisation: (
    params: CallbackParams,
  ) => Promise<Result<RawCredential, VendorError>>;

  /** Refresh before expiry. Not all providers support it — see capabilities. */
  readonly refresh: (
    credential: DecryptedCredential,
  ) => Promise<Result<RawCredential, VendorError>>;

  /** Cheap liveness + scope check. The only vendor call the API may make. */
  readonly testConnection: (
    credential: DecryptedCredential,
  ) => Promise<Result<ConnectionStatus, VendorError>>;

  /** Incremental pull. MUST be resumable from `cursor` and idempotent. */
  readonly sync: (
    params: SyncParams<TSyncCursor>,
  ) => Promise<Result<SyncOutcome<TSyncCursor>, VendorError>>;

  /** Revoke at the provider. Best-effort; local deletion happens regardless. */
  readonly revoke: (credential: DecryptedCredential) => Promise<Result<void, VendorError>>;
}

export interface ConnectorCapabilities {
  readonly supportsRefresh: boolean;
  readonly supportsIncrementalSync: boolean;
  readonly supportsWrite: boolean;
  readonly supportsWebhooks: boolean;
  /** Vendor-imposed history limit, in days. GSC is 16 months. */
  readonly historyWindowDays: number | null;
  readonly authKind: 'oauth2' | 'api-key' | 'basic-app-password';
}
```

`capabilities` exists so the framework can behave correctly without a `switch` on
provider. Scheduling a refresh for an API-key provider is meaningless; the
capability flag makes that explicit rather than implicit.

---

## 3. Credential lifecycle

```mermaid
stateDiagram-v2
    [*] --> Disconnected
    Disconnected --> Authorising: user starts OAuth
    Authorising --> Connected: callback verified, tokens encrypted
    Authorising --> Disconnected: state mismatch / denial
    Connected --> Refreshing: scheduled before expiry
    Refreshing --> Connected: new tokens stored
    Refreshing --> NeedsReauthorisation: refresh rejected
    Connected --> NeedsReauthorisation: 401/403 on use
    NeedsReauthorisation --> Authorising: user reconnects
    Connected --> Disconnected: user disconnects (revoke + delete)
```

`NeedsReauthorisation` is the state that separates a good integration from a bad
one. Without it, a revoked grant surfaces as a recurring 500 and the customer
experiences "it randomly stopped working".

### Storage

One shape for all providers, so token handling is implemented once:

```ts
export interface IntegrationCredential {
  readonly provider: IntegrationProvider;
  readonly organisationId: OrganisationId;
  readonly encryptedAccessToken: string;
  readonly encryptedRefreshToken?: string;
  readonly expiresAt?: string;
  readonly scopes: readonly string[];
  readonly externalAccountId?: string;
}
```

- AES-256-GCM, AAD-bound to `organisationId` + `provider`
  ([`security.md`](./security.md#4-encryption-of-connector-credentials)).
- **Decrypted only inside the adapter about to make the call**, via a callback so
  the plaintext never enters a caller's scope.
- `scopes` records what was actually **granted** — often narrower than requested,
  and that difference is why a feature mysteriously returns 403.

### Proactive refresh

Refresh is **scheduled at `expiresAt` minus a safety margin**, not triggered by a
failure. Refreshing on 401 means the customer already saw the error.

---

## 4. Incremental sync

Full re-syncs are expensive and quota-hungry. Every connector supports resuming.

```ts
export interface SyncParams<TCursor> {
  readonly credential: DecryptedCredential;
  readonly cursor: TCursor | null; // null = first run
  readonly since: string | null; // watermark
  readonly limit: number;
}

export interface SyncOutcome<TCursor> {
  readonly itemsProcessed: number;
  readonly itemsFailed: number;
  readonly nextCursor: TCursor | null; // null = complete
  readonly watermark: string;
  readonly outcome: 'succeeded' | 'partial' | 'failed';
  readonly failures: readonly SyncFailure[];
}
```

| Rule                                  | Reason                                                           |
| ------------------------------------- | ---------------------------------------------------------------- |
| Cursor is **opaque** to the framework | Each vendor paginates differently; the framework must not care   |
| Watermark persisted only on success   | A crash must not skip a window                                   |
| Overlap the watermark slightly        | Vendors backfill late-arriving data; GA4 in particular           |
| Idempotent upserts                    | Overlap means re-processing the same rows; that must be harmless |
| `partial` is a real outcome           | 497 of 500 pages succeeding is not a failure                     |

**Late-arriving data is the subtle one.** GA4 and Search Console revise recent
days. A watermark that advances to "now" permanently misses those revisions —
hence deliberate overlap plus idempotent writes.

---

## 5. Rate limiting and quotas

Declared as configuration, applied by the framework.

```ts
export interface ProviderLimits {
  readonly requestsPerSecond: number;
  readonly requestsPerDay: number | null;
  readonly concurrency: number;
  readonly quotaUnitsPerRequest: number; // vendors that bill in units
  readonly respectsRetryAfter: boolean;
}
```

Applied in three layers:

1. **Token bucket per provider per tenant** — one customer cannot exhaust a
   shared quota.
2. **Global cap per provider** — where the quota is per _application_, not per
   customer (Search Console, Semrush).
3. **Circuit breaker** — stop sending during a vendor incident
   ([`error-handling.md`](./error-handling.md#3-retry-policy)).

Distinguishing per-app from per-tenant quota matters: with a per-app quota, fair
scheduling between tenants is our responsibility, not the vendor's.

---

## 6. Failure taxonomy

Every adapter maps vendor failures into the shared taxonomy at the boundary.

| Vendor signal           | Our error                      | Retry?        | User sees                                    |
| ----------------------- | ------------------------------ | ------------- | -------------------------------------------- |
| 429 with `Retry-After`  | `RateLimitedError`             | Honour header | "Resumes at HH:MM"                           |
| 429 without header      | `RateLimitedError`             | Our backoff   | as above                                     |
| 401 / 403 revoked       | `ReauthorisationRequiredError` | **No**        | "Reconnect required"                         |
| 403 insufficient scope  | `ReauthorisationRequiredError` | **No**        | "Grant additional access"                    |
| 5xx                     | `VendorUnavailableError`       | Yes, backoff  | "Retrying automatically"                     |
| Timeout                 | `VendorUnavailableError`       | Yes           | as above                                     |
| 404 on a known resource | `NotFoundError`                | No            | "No longer exists at provider"               |
| Unexpected shape        | `VendorContractError`          | **No**        | "Integration needs attention" + **alert us** |

`VendorContractError` should page us, not the customer: it means the vendor
changed their API and our mapper is now wrong.

---

## 7. Provider matrix

The practical value of this document. Each row is a constraint that shapes an
implementation.

| Provider                  | Auth                                                      | Refresh                           | Incremental            | Write                                   | Webhooks            | Key constraints                                                                                                                                                                             |
| ------------------------- | --------------------------------------------------------- | --------------------------------- | ---------------------- | --------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **WordPress**             | Application password (basic) → OAuth path documented      | n/a                               | Yes (`modified_after`) | **Yes — draft-first**                   | No                  | Self-hosted: any WP/PHP version, plugins may alter REST responses. SEO metadata differs per plugin (Yoast vs. Rank Math). Must handle sites behind basic auth or a WAF                      |
| **GitHub**                | GitHub App (installation token) + OAuth for user identity | Installation tokens expire hourly | Yes (ETag + `since`)   | **Yes — PRs only, never direct pushes** | Yes                 | Secondary rate limits are _not_ the documented primary limit and are undocumented in detail. Respect `x-ratelimit-*`. Never force-push. Installation tokens are per-repo-scoped             |
| **Jira**                  | API token (Basic) → OAuth 2.0 3LO                         | 3LO refresh                       | Yes (JQL `updated >=`) | **Yes — issues and comments**           | Yes                 | Custom fields are per-site and must be mapped per organisation. JQL pagination caps at 100. Cloud vs. Data Center APIs differ                                                               |
| **Google Analytics 4**    | Google OAuth 2.0                                          | Yes                               | Yes (date-range)       | No                                      | No                  | Data API quotas are **per property and per project**. **Sampling and thresholding** silently alter results. Cardinality limits collapse dimensions into `(other)`. Data is revised for ~48h |
| **Google Search Console** | Google OAuth 2.0                                          | Yes                               | Yes (date-range)       | Limited (sitemap submit)                | No                  | **16-month history ceiling — hard.** ~2–3 day data delay. Row limit 25,000 per request. Query aggregation hides long-tail queries. Property type (domain vs. URL-prefix) changes results    |
| **Microsoft Clarity**     | API token                                                 | n/a                               | Limited                | No                                      | No                  | Data-export API is **heavily** rate limited (a handful of calls/day). Only ~1–3 days of granular data. Treat as sampled, not authoritative                                                  |
| **Semrush**               | API key                                                   | n/a                               | No — point-in-time     | No                                      | No                  | **Billed in API units per call.** Budgeting is mandatory, not optional. No sandbox; every test call costs. Regional databases must be selected explicitly                                   |
| **Google Calendar**       | Google OAuth 2.0                                          | Yes                               | Yes (sync tokens)      | **Yes — events**                        | Yes (push channels) | Sync tokens expire → full resync required. Recurring events and exceptions are the hard part. Push channels need a verified HTTPS endpoint and periodic renewal                             |
| **Outlook Calendar**      | Microsoft Entra ID OAuth 2.0                              | Yes                               | Yes (delta queries)    | **Yes — events**                        | Yes (subscriptions) | Graph throttling returns 429 with `Retry-After` — always honour. Subscriptions expire (max ~3 days) and must be renewed. Tenant admin consent may be required                               |

### Cross-cutting observations

- **Google's three products share one OAuth client** but need incremental scopes.
  Requesting all of them up front will fail enterprise review.
- **Semrush and Clarity cannot be treated like the others.** Their quotas are so
  tight that caching and scheduling are part of the feature, not an optimisation.
- **Only four providers write** (WordPress, GitHub, Jira, both calendars). Every
  write is draft-first and human-approved (decision A12 in
  [`architecture.md`](./architecture.md#9-architectural-decisions)).
- **Timezones**: GA4 and GSC report in the property's timezone, not UTC. Storing
  a date without recording which timezone produced it makes reconciliation
  impossible.

---

## 8. Contract test kit

Phase 6 ships a shared suite every provider must pass. Substitutability is the
Liskov requirement made executable.

```ts
export function runConnectorContractTests(
  makeConnector: () => Connector,
  fixtures: ConnectorFixtures,
): void {
  describe('Connector contract', () => {
    it('reports capabilities consistent with its behaviour');
    it('maps 429 to RateLimitedError and honours Retry-After');
    it('maps revoked credentials to ReauthorisationRequiredError, not a 5xx');
    it('maps an unexpected payload shape to VendorContractError');
    it('resumes from a cursor without duplicating or skipping items');
    it('returns "partial" when some items fail');
    it('never returns a vendor-shaped object across the port boundary');
    it('never logs a decrypted credential');
    it('applies a timeout to every outbound call');
  });
}
```

Recorded HTTP fixtures, not live calls — the suite must run offline and must not
consume Semrush units. See [`testing.md`](./testing.md).

---

## 9. Observability per connector

Metrics ([`monitoring.md`](./monitoring.md)) labelled by `provider`:

| Metric                                 | Why it matters                                             |
| -------------------------------------- | ---------------------------------------------------------- |
| `connector_sync_duration_seconds`      | Detects a vendor slowing down                              |
| `connector_sync_items_total{outcome}`  | Throughput and failure ratio                               |
| `connector_requests_total{status}`     | Rate-limit pressure                                        |
| `connector_quota_units_consumed_total` | **Semrush cost control**                                   |
| `connector_credential_age_seconds`     | Catches refresh that stopped working                       |
| `connector_reauth_required`            | Should be near zero; a spike means a vendor changed policy |

An SLO per connector, because "the platform is up" is meaningless when one
integration has been silently failing for a week.

---

## 10. Adding a connector

1. Add the identifier to `INTEGRATION_PROVIDERS` in `@lookup-ai/shared`. The
   compiler now points at every `switch` that does not handle it.
2. Define or reuse the application port. Do not widen a port to fit one vendor.
3. Implement the adapter in infrastructure: the six `Connector` methods.
4. Declare `ProviderLimits` in configuration, not in code.
5. Write the mapper. Vendor types stop here.
6. Add env vars to `.env.example` **with comments**.
7. Pass `runConnectorContractTests` plus provider-specific tests for its quirks.
8. Add metrics, an SLO, and a runbook entry.
9. Document the quirks in the matrix above.
10. Add the UI: connect, status, last sync, disconnect.

> A connector with no observability cannot be supported in production. Step 8 is
> not optional.

---

## 11. Decisions and trade-offs

| Decision                               | Alternative rejected                 | Why                                                                             |
| -------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------- |
| One `Connector` port for all providers | A bespoke interface each             | Nine interfaces means nine token stores, nine retry policies, nine sets of bugs |
| Capability flags                       | `switch (provider)` in the framework | Keeps the framework closed to modification                                      |
| Opaque cursors                         | A common pagination model            | Vendors genuinely differ; forcing a shared model leaks complexity everywhere    |
| Sync in the worker only                | Sync on request                      | Vendor latency must never reach a user request                                  |
| Draft-first writes                     | Direct writes                        | We are editing a customer's live site and repositories                          |
| Recorded fixtures                      | Live calls in tests                  | Determinism, offline runs, and Semrush units cost real money                    |
| Proactive refresh                      | Refresh on 401                       | On 401 the customer has already seen a failure                                  |
| Per-tenant **and** global limits       | Per-tenant only                      | Several vendors quota per application, not per customer                         |
