# Lookup AI — Delivery Roadmap

> **How to read this document**
>
> Twenty-one phases, `0` through `20`. Each is scoped to be **independently
> shippable**: it ends with something that runs, is tested, and could be
> demonstrated — never a half-finished layer that the next phase has to rescue.
>
> Each phase lists:
>
> - **Goal** — the one sentence that justifies the phase.
> - **Milestones** — the concrete deliverables.
> - **Done when** — the observable, testable exit criteria. If these are not met,
>   the phase is not finished, regardless of how much code exists.
>
> Phases are ordered by dependency, not by excitement. Authentication precedes
> connectors because a connector stores customer credentials; the data model
> precedes the dashboard because a UI over an unstable schema gets rewritten.
> Sequence is the plan's main contribution.

---

## Phase 0 — Foundation ✅ **Complete**

**Goal:** make it impossible to write low-quality code by accident, before any
code exists.

**Milestones**

- pnpm workspace + Turborepo task graph, with caching and correct dependency
  ordering.
- Three application shells: `dashboard` (Next.js), `api` (NestJS), `worker`
  (Node) — each boots, none contains business logic.
- Five shared packages: `shared`, `config`, `logger`, `auth`, `ui` — contracts
  only.
- Strict TypeScript baseline (`strict`, `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, `noUnusedLocals`, `noUnusedParameters`).
- ESLint with type-aware rules plus the architectural guardrails: no `any`, no
  direct `process.env`, deterministic import order, no import cycles.
- Prettier, EditorConfig, and VS Code settings that make the editor agree with CI.
- Husky + lint-staged + commitlint: fast checks on commit, broad checks on push.
- Docker Compose for PostgreSQL and Redis, with health checks and named volumes.
- GitHub Actions: format, lint, typecheck, test, build, dependency audit,
  infrastructure smoke test, on a Node 20/22 matrix.
- `.env.example` as the documented configuration contract, machine-validated.
- README, contribution guide and this roadmap.

**Done when:** `pnpm verify` passes on a fresh clone; all three apps start; CI is
green; and a new contributor can go from `git clone` to a running stack by
following the README without asking anyone a question.

---

## Phase 1 — Architecture & Standards, then the configuration/logging baseline

Phase 1 has **two parts, in order**. The standards are written first because they
are the design authority the implementation follows — and because they are the
cheapest thing to get right before any of it exists.

### Part A — Architecture & Standards ✅ **Complete**

**Goal:** decide and record how this platform is built, before there is code to
argue with.

Twenty documents in [`docs/`](./README.md) covering architecture, coding
standards, security, API design, connectors, logging, error handling, testing,
deployment, prompts, AI architecture, authentication, database, UI, naming,
performance, monitoring, accessibility, branching and this definition of done.

Each is authoritative for its area, internally cross-referenced, and states
explicitly what does **not** exist yet so silence is never read as approval.

**Done when:** every document exists, is internally consistent, and records its
decisions _with trade-offs_ rather than only conclusions. ✅

### Part B — Configuration, logging & observability baseline

**Goal:** every process validates its configuration at startup and emits
structured, correlated, redacted logs.

Specified by [`security.md`](./security.md#3-configuration-and-secrets),
[`logging.md`](./logging.md), [`error-handling.md`](./error-handling.md) and
[`monitoring.md`](./monitoring.md#12-phase-1-minimum).

**Milestones**

- Zod schema in `@lookup-ai/config` mirroring `.env.example`; `loadConfig()`
  reports **every** invalid variable at once, then exits non-zero.
- Separated server-only and client-safe configuration surfaces, so a secret
  cannot be imported into a browser bundle.
- Pino-based adapter implementing the `Logger` port: JSON in production, pretty
  locally, automatic redaction of `REDACTED_FIELDS`.
- Request-scoped child loggers via `AsyncLocalStorage`; `requestId` propagated
  through API → worker.
- `/health` (liveness) and `/ready` (dependency checks) endpoints.
- Global exception filter mapping errors to RFC 9457 problem-details responses.

**Done when:** a missing or malformed variable prevents startup with an
actionable message; a request produces correlated log lines across API and worker;
and a test proves no field in `REDACTED_FIELDS` can reach the output.

---

## Phase 2 — Authentication & authorisation

**Goal:** identity and permissions, implemented once and correctly.

**Milestones**

- Email/password registration and login; Argon2id hashing with tuned parameters.
- Short-lived JWT access tokens; hashed, revocable refresh tokens with rotation
  and reuse detection.
- `AuthenticationService` / `AuthorisationService` implementations behind the
  Phase 0 ports; permission-based guards and decorators.
- Role → permission mapping in exactly one place.
- Dashboard session handling, protected routes, login and logout flows.
- Rate limiting on authentication endpoints, backed by Redis.
- Email verification and password reset.
- **ESLint 9 + flat-config migration — target: 2026-09-30.** Carries a date, not
  just a phase label, because it is a _security_ deadline as much as a
  maintenance one: ESLint 8.57.1 is end-of-life and receives no patches, and it
  is the sole reason the `brace-expansion` ReDoS advisory
  (GHSA-mh99-v99m-4gvg) cannot be resolved — `minimatch@3` requires an API that
  no patched version provides. The migration drops `minimatch@3` entirely.
  Owner: platform leads. Blocking condition for Phase 2 sign-off.

**Done when:** a user can register, log in, refresh, and log out; a revoked
session is rejected immediately; presenting a rotated refresh token revokes the
whole family; and every protected route checks a _permission_, never a role.

---

## Phase 3 — Data model & migrations

**Goal:** a schema that the next fifteen phases can build on without rewrites.

**Milestones**

- **Decide the PostgreSQL collation before the first migration.** `docker-compose.yml`
  currently initialises with `--lc-collate=C` for byte-order determinism across
  developer platforms, which gives _non-linguistic_ sorting. For a product
  ingesting multilingual content that is probably wrong, and changing it after
  data exists requires a full reindex. Evaluate an ICU collation (`und-x-icu`)
  and record the decision. **This is a one-way door — resolve it first.**
- ORM selection and setup (Prisma or Drizzle), with a documented decision record.
- Core entities: organisation, user, membership, project, site, page, keyword,
  integration, audit-log.
- Multi-tenant strategy chosen and enforced at the data layer — every query
  scoped by `organisationId`, verified by a test that fails on an unscoped query.
- Forward-only migrations, checked in and run in CI against a real PostgreSQL.
- Seed data for local development; test-database lifecycle helpers.
- Repository interfaces in the application layer; ORM confined to infrastructure.

**Done when:** migrations run cleanly forwards on an empty database and on a
seeded one; a cross-tenant read is impossible to express through a repository;
and integration tests run against real PostgreSQL in CI.

---

## Phase 4 — Dashboard shell & design system

**Goal:** the interface skeleton every feature screen will hang from.

**Milestones**

- Authenticated application shell: navigation, organisation switcher, user menu,
  breadcrumbs.
- `@lookup-ai/ui` grows into a real system: Button, Input, Select, Table, Card,
  Dialog, Toast, Tabs, EmptyState, Skeleton — accessible, keyboard-navigable,
  theme-aware.
- Light/dark theme with no flash of incorrect theme on first paint.
- Data-fetching conventions: Server Components by default, mutations via Server
  Actions, error and loading boundaries per route segment.
- Form handling with shared validation schemas (client and server share one
  source of truth).
- Storybook (or equivalent) for component review in isolation.
- Accessibility gate in CI (axe); WCAG 2.2 AA as the standard.

**Done when:** every component is keyboard-operable and screen-reader labelled;
the a11y check is part of CI; and a new feature screen can be built without
adding CSS.

---

## Phase 5 — Job queue & scheduling

**Goal:** slow, failure-prone work runs reliably outside the request path.

**Milestones**

- Redis-backed queue (BullMQ) with typed job payloads.
- Retry policy with exponential backoff and jitter; dead-letter queue for
  exhausted jobs.
- Idempotency keys so a retried job cannot double-apply an external side effect.
- Cron-style recurring schedules with distributed locking (one run per schedule
  across all worker replicas).
- Per-tenant concurrency limits, so one large customer cannot starve the rest.
- Job observability: status, attempt history, duration, failure reason.
- Graceful drain on `SIGTERM`, honouring the Phase 0 shutdown contract.

**Done when:** a job survives a worker restart mid-execution; a poisoned job
lands in the dead-letter queue instead of looping forever; two worker replicas
never run the same scheduled job twice; and a retried job produces no duplicate
external effect.

---

## Phase 6 — Connector framework

**Goal:** make the ninth integration as cheap as the second.

**Milestones**

- `Connector` port: `authorise`, `refresh`, `testConnection`, `sync`, `revoke`.
- Generic OAuth 2.0 flow (authorisation code + PKCE) with state validation and
  encrypted token storage (AES-256-GCM at rest).
- Proactive token refresh, scheduled before expiry rather than triggered by a
  customer-facing failure.
- Per-provider rate limiting, quota tracking and circuit breaking.
- Incremental sync with cursors/watermarks; full-resync escape hatch.
- Vendor-failure taxonomy: retryable vs. fatal vs. needs-reauthorisation, each
  surfaced differently in the UI.
- Connector test kit: contract tests every provider implementation must pass.
- Integrations UI: connect, show status and last sync, disconnect.

**Done when:** a reference connector passes the contract test suite; revoking
access at the provider surfaces as "needs reauthorisation" rather than a stack
trace; and adding a provider requires no change to the framework.

---

## Phase 7 — Google Search Console & Google Analytics 4

**Goal:** the first real data, and the reason the product exists.

**Milestones**

- Google OAuth with incremental scopes (request only what a feature needs).
- Search Console: search-analytics ingestion (query, page, country, device),
  respecting the 16-month window; URL inspection; sitemap status.
- GA4: Data API reports for sessions, engagement, conversions and landing pages.
- Normalisation into the shared page/keyword model, so both sources describe the
  same entities.
- Backfill jobs plus daily incremental syncs, with sampling and quota awareness.
- First insight surfaces: traffic and ranking movement by page and query.

**Done when:** a connected property backfills historical data and stays current
daily; GA4 and Search Console figures reconcile against each vendor's own UI
within documented tolerances; and quota exhaustion degrades gracefully.

---

## Phase 8 — AI orchestration layer

**Goal:** treat the model as a replaceable dependency.

**Milestones**

- `AiProvider` port with adapters for Anthropic Claude, OpenAI and Google Gemini.
- Capability negotiation (context window, tool use, structured output, vision) so
  a task routes to a model that can actually perform it.
- Streaming responses through to the UI.
- Prompt management: versioned templates, typed variables, no prompt strings
  scattered through feature code.
- Structured output with schema validation and bounded repair retries.
- Token accounting and per-tenant cost budgets, with hard caps.
- Response caching keyed on prompt + model + inputs.
- Fallback chain when a provider is down, rate-limited, or over budget.
- Prompt-injection defences for content ingested from customer sites.
- Evaluation harness: a regression suite for prompt changes.

**Done when:** the same task runs against all three providers behind one
interface; a provider outage fails over without user-visible error; per-tenant
spend is measurable and capped; and a prompt change is gated by the eval suite.

---

## Phase 9 — WordPress connector

**Goal:** read and write the customer's content.

**Milestones**

- REST API integration via application passwords (and a documented path to OAuth).
- Content inventory: posts, pages, taxonomies, media, revisions.
- On-page SEO extraction: titles, meta descriptions, headings, canonicals,
  schema.org markup, internal links.
- Compatibility with the major SEO plugins (Yoast, Rank Math) for existing
  metadata.
- Draft-first writes: proposed changes are created as drafts or revisions, never
  applied silently to live content.
- Bulk operations with per-item progress, partial-failure reporting and rollback.

**Done when:** a site's content is inventoried and kept in sync; a proposed
change appears as a draft awaiting human approval; and no write path can modify
published content without explicit confirmation.

---

## Phase 10 — GitHub connector

**Goal:** ship technical fixes as reviewable pull requests.

**Milestones**

- GitHub App installation flow (repository-scoped, least privilege).
- Repository and file inspection; branch creation and commits via the API.
- Pull requests generated from AI-authored fixes, with an explanation of the
  change in the description.
- Webhooks for PR state, with signature verification and replay protection.
- Issue creation and linking back to the originating insight.
- Optional CI status ingestion, so a proposed fix that breaks the build is visible.

**Done when:** an identified technical issue can become a pull request in one
click; webhook deliveries are verified and idempotent; and the app's permissions
are the minimum the features require.

---

## Phase 11 — Jira connector

**Goal:** put SEO work into the team's actual planning process.

**Milestones**

- Jira Cloud API integration (API token now, OAuth 2.0 3LO thereafter).
- Issue creation from insights, with configurable project, type and field mapping.
- Bidirectional status sync, so closing a Jira issue closes the loop in Lookup AI.
- Custom-field mapping per organisation.
- Epic/sprint association and bulk backlog creation.
- Comment sync for context, with rate-limit-aware batching.

**Done when:** an insight becomes a correctly-mapped Jira issue; status changes
propagate both ways without loops; and field mapping is configurable without a
code change.

---

## Phase 12 — Semrush & Microsoft Clarity

**Goal:** competitive context and real user behaviour.

**Milestones**

- Semrush: domain overview, keyword and backlink data, competitor comparison,
  with strict API-unit budgeting (the quota is the constraint).
- Clarity: session metrics, rage/dead clicks, scroll depth via the data-export API.
- Correlation of behavioural signals with ranking and traffic data.
- Cost controls and caching, given both vendors bill or limit by volume.

**Done when:** competitor and behavioural data appear alongside first-party
metrics on the same page-level model, and API consumption stays within a
configured budget.

---

## Phase 13 — Calendars (Google & Outlook)

**Goal:** turn a content plan into scheduled, owned work.

**Milestones**

- Google Calendar and Microsoft Graph calendar integration.
- Content-calendar view combining publication schedule and team availability.
- Two-way event sync for content deadlines and review meetings.
- Timezone correctness and recurrence handling (the two things everyone gets wrong).
- Reminder and notification hooks.

**Done when:** a content deadline appears in the owner's calendar and survives a
reschedule from either side; recurring events and DST transitions are covered by
tests.

---

## Phase 14 — Technical SEO audit engine

**Goal:** find what is actually broken, at scale.

**Milestones**

- Politeness-aware crawler: `robots.txt`, crawl-delay, concurrency limits,
  per-domain budgets.
- Checks: status codes, redirect chains, canonicals, `hreflang`, structured data,
  indexability, meta directives, duplicate content.
- Core Web Vitals from CrUX and Lighthouse; field and lab data side by side.
- Internal-link graph analysis and orphan-page detection.
- Severity scoring with effort estimates, so a list of 400 issues is actionable.
- Historical tracking, regression detection and scheduled re-audits.

**Done when:** a full site audit completes within its crawl budget, results are
reproducible, severity ranking is explainable, and a fixed issue is detected as
resolved on the next run.

---

## Phase 15 — Content intelligence

**Goal:** decide what to write, and improve what exists.

**Milestones**

- Content gap analysis against competitors and Search Console query data.
- Keyword clustering by search intent.
- Brief generation: outline, entities to cover, internal-link targets, word-count
  guidance.
- Optimisation recommendations for existing pages, prioritised by opportunity.
- Cannibalisation detection and content-decay alerts.
- AI-assisted drafting that flows into the WordPress draft-first pipeline.

**Done when:** a recommendation traces back to the data that produced it, and
every generated draft goes through human approval before publication.

---

## Phase 16 — Reporting & exports

**Goal:** make the work visible to people who never log in.

**Milestones**

- Report builder with saved, shareable configurations.
- Scheduled email reports with per-recipient scoping.
- PDF, CSV and XLSX export.
- White-label branding for agency use.
- Executive summaries generated by the AI layer, grounded in the underlying data.
- Public read-only share links with expiry and revocation.

**Done when:** a scheduled report is delivered on time with correct
tenant-scoped data, exports match the on-screen figures exactly, and a revoked
share link stops working immediately.

---

## Phase 17 — Automation & agent workflows

**Goal:** move from recommendations to supervised action.

**Milestones**

- Rule engine: trigger → condition → action, with a dry-run mode.
- Multi-step agent workflows (detect → analyse → propose → open PR/ticket).
- Approval gates with a full audit trail of who approved what, and when.
- Guardrails: rate limits, blast-radius caps, per-action budgets, kill switch.
- Simulation mode that shows exactly what an automation would do.
- Rollback for every automated change.

**Done when:** an automation runs end to end with a human approval gate; a
dry-run accurately predicts the real run; the kill switch stops everything
immediately; and every automated action is attributable and reversible.

---

## Phase 18 — Observability & SLOs

**Goal:** know the system is healthy before a customer tells you it is not.

**Milestones**

- OpenTelemetry tracing across dashboard → API → worker → vendor calls.
- RED/USE metrics dashboards; per-connector success rate and latency.
- Defined SLIs and SLOs with error budgets; alerting on burn rate rather than on
  every spike.
- Error tracking with release tagging and source maps.
- Structured audit logging for security-relevant events.
- Runbooks for the top failure modes; on-call documentation.
- Load and soak testing, with documented capacity limits.

**Done when:** a request is traceable end to end including vendor calls, alerts
fire on error-budget burn, and each alert links to a runbook that has been
rehearsed.

---

## Phase 19 — Deployment & infrastructure

**Goal:** ship safely, repeatedly, and roll back in minutes.

**Milestones**

- Multi-stage Dockerfiles per app; minimal, non-root runtime images.
- Infrastructure as code; reproducible staging and production environments.
- Zero-downtime deploys with health-gated rollout and automated rollback.
- Managed PostgreSQL with automated backups and tested point-in-time restore.
- Secret management via a real secret store; no secret in an image or a repo.
- CDN, caching and TLS; security headers including a nonce-based CSP.
- Database migration strategy for zero-downtime schema changes.
- Disaster-recovery plan with a documented, _tested_ RPO and RTO.

**Done when:** a deploy is one pipeline run; a failed deploy rolls back
automatically; a restore from backup has been performed successfully in a drill;
and no secret exists outside the secret store.

---

## Phase 20 — Multi-tenancy hardening, billing & general availability

**Goal:** be a product other organisations can safely buy.

**Milestones**

- Tenant isolation audit with adversarial testing (attempt cross-tenant access at
  every layer).
- Organisation management: invitations, roles, seat limits, SSO/SAML.
- Subscription billing: plans, metered usage (AI tokens, crawl budget, API calls),
  invoices, dunning.
- Usage quotas with graceful degradation instead of hard failure.
- Public API with versioning, API keys and per-key rate limits.
- Data-protection compliance: export, deletion, retention policies, processing
  records.
- Third-party penetration test, with findings remediated.
- Status page, support workflow, onboarding and documentation.

**Done when:** an external penetration test finds no cross-tenant data access;
billing correctly meters and invoices real usage; a customer can export or delete
all of their data on request; and the platform has been running in production
under its documented SLOs.

---

## Working principles across all phases

| Principle                                | What it means in practice                                                                                        |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Every phase ships**                    | No phase leaves a layer half-built for the next one to finish.                                                   |
| **Contracts before implementations**     | Define the port, then write the adapter. This is why Phase 0 contains interfaces and no logic.                   |
| **Security is not a phase**              | Encryption at rest, least privilege and tenant scoping are conditions of merge, not Phase 20 deliverables.       |
| **Observability ships with the feature** | A connector without metrics is unsupportable in production, whatever Phase 18 adds later.                        |
| **The human approves**                   | Anything that writes to a customer's system requires explicit approval and is reversible.                        |
| **Cost is a design constraint**          | LLM tokens, vendor API units and crawl budget are finite. Budgeting is part of the feature, not an afterthought. |
| **Delete what you do not need**          | YAGNI applies to phases too. A milestone that no user needs should be dropped, not deferred.                     |

---

_Roadmap last reviewed: 30 July 2026. Phase boundaries are firm; contents inside
a phase are expected to change as we learn._
