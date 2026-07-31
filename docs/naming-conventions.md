# Naming Conventions

**Status:** Authoritative · **Phase:** 1 · **Last reviewed:** 2026-07-31

Names are the cheapest documentation and the most expensive thing to change once
they reach a database column, a URL, or a log field that a dashboard queries.
This document fixes them once.

**Rule of thumb:** if a name crosses a boundary — into Postgres, into a URL, into
a log aggregator, into a cache key — it is a **contract**, and changing it is a
migration, not a rename.

---

## 1. Case styles at a glance

| Style                  | Used for                                                                                       |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| `kebab-case`           | files, directories, package names, URL segments, branches, provider ids, CSS custom properties |
| `camelCase`            | TypeScript variables, functions, properties, log fields                                        |
| `PascalCase`           | types, interfaces, classes, React components, enums                                            |
| `SCREAMING_SNAKE_CASE` | environment variables, exported constants                                                      |
| `snake_case`           | PostgreSQL identifiers, metric label keys                                                      |

---

## 2. Files and directories

| Artefact             | Convention                             | Example                      |
| -------------------- | -------------------------------------- | ---------------------------- |
| Source file          | `kebab-case.ts`                        | `search-analytics-client.ts` |
| React component file | `kebab-case.tsx`                       | `keyword-table.tsx`          |
| Test file            | `<subject>.test.ts` beside its subject | `constants.test.ts`          |
| Type-only module     | `types.ts`                             | `types.ts`                   |
| Barrel               | `index.ts`, **re-exports only**        | `index.ts`                   |
| Directory            | `kebab-case`, plural for collections   | `use-cases/`, `connectors/`  |

> **Never** `PascalCase.tsx` for components. macOS and Windows are
> case-insensitive; Linux CI is not. A file renamed only in case builds locally
> and fails in CI.

### Feature module layout (API)

Mirrors the layering from [`architecture.md`](./architecture.md#3-the-dependency-rule):

```
src/<feature>/
  domain/            entities, value objects, domain events
  application/       use cases, port interfaces
  infrastructure/    repositories, vendor adapters
  presentation/      controllers, DTOs, guards
  <feature>.module.ts
```

---

## 3. TypeScript identifiers

| Kind                     | Convention                             | Example                   |
| ------------------------ | -------------------------------------- | ------------------------- |
| Variable / function      | `camelCase`                            | `resolveWatermark`        |
| Boolean                  | `is` / `has` / `can` / `should` prefix | `isExpired`, `canPublish` |
| Async function           | Verb phrase; **no** `Async` suffix     | `fetchSearchAnalytics`    |
| Type / interface         | `PascalCase`, **no** `I` prefix        | `IntegrationCredential`   |
| Generic parameter        | `T`-prefixed and descriptive           | `TItem`, `TError`         |
| Class                    | `PascalCase` noun                      | `SearchConsoleAdapter`    |
| Exported constant        | `SCREAMING_SNAKE_CASE`                 | `MAX_PAGE_SIZE`           |
| Private field            | `#field` (native) over `_field`        | `#httpClient`             |
| Unused-by-design binding | `_` prefix                             | `_unusedArg`              |

### Suffixes with fixed meanings

Reserved — do not use them for anything else:

| Suffix       | Means                                                            | Example                      |
| ------------ | ---------------------------------------------------------------- | ---------------------------- |
| `Port`       | Interface an inner layer declares, implemented by infrastructure | `SearchConsolePort`          |
| `Adapter`    | Infrastructure implementation of a port                          | `SearchConsoleAdapter`       |
| `Repository` | Persistence port or its implementation                           | `PageRepository`             |
| `UseCase`    | One application operation                                        | `SyncSearchAnalyticsUseCase` |
| `Dto`        | Wire shape, validated at the boundary                            | `CreateProjectDto`           |
| `Mapper`     | Translates between layers                                        | `Ga4ReportMapper`            |
| `Error`      | An `Error` subclass                                              | `RateLimitedError`           |
| `Job`        | Queue payload type                                               | `SyncConnectorJob`           |
| `Config`     | A configuration slice                                            | `DatabaseConfig`             |
| `Event`      | Domain event                                                     | `PageIndexedEvent`           |

### Branded types

Nominal ids use `Brand<>` from `@lookup-ai/shared`, named exactly as the concept:

```ts
export type UserId = Brand<string, 'UserId'>;
export type OrganisationId = Brand<string, 'OrganisationId'>;
```

The brand string always matches the type name. This is what stops a `UserId`
being passed where an `OrganisationId` is expected — a cross-tenant data leak.

---

## 4. Packages and workspaces

| Rule              | Value                                                                     |
| ----------------- | ------------------------------------------------------------------------- |
| Scope             | `@lookup-ai/`                                                             |
| Package name      | `kebab-case`, singular unless naturally plural                            | `@lookup-ai/logger` |
| App directory     | `apps/<name>` matches package name without scope                          |
| Package directory | `packages/<name>` matches package name without scope                      |
| Import specifier  | Always the package name; **never** a deep relative path across workspaces |

```ts
// ✓ crosses the boundary through the public entry point
import { PROJECT_SLUG } from '@lookup-ai/shared';

// ✗ reaches into another workspace's internals
import { PROJECT_SLUG } from '../../../packages/shared/src/constants';
```

---

## 5. Environment variables

`SCREAMING_SNAKE_CASE`, grouped by the system they configure, prefix-namespaced by vendor.

| Pattern                                 | Example                     | Notes                                                            |
| --------------------------------------- | --------------------------- | ---------------------------------------------------------------- |
| `<VENDOR>_<THING>`                      | `SEMRUSH_API_KEY`           | Vendor prefix first, always                                      |
| `<VENDOR>_CLIENT_ID` / `_CLIENT_SECRET` | `GOOGLE_CLIENT_SECRET`      | OAuth pairs                                                      |
| `<VENDOR>_OAUTH_REDIRECT_URI`           | `GITHUB_OAUTH_REDIRECT_URI` |                                                                  |
| `NEXT_PUBLIC_*`                         | `NEXT_PUBLIC_APP_URL`       | **Shipped to the browser — never a secret**                      |
| `<APP>_PORT`                            | `API_PORT`, `WORKER_PORT`   | `PORT` alone is reserved for the dashboard (platform convention) |

Rules:

1. Every variable is declared in `.env.example` **first**, with a comment.
2. Application code never reads `process.env` — it reads `@lookup-ai/config`.
   Enforced by ESLint. Two documented exceptions: app bootstrap files and
   `NEXT_PUBLIC_*` in the dashboard (Next inlines those at build time).
3. No abbreviations: `DATABASE_URL`, not `DB_URL`.

---

## 6. PostgreSQL

`snake_case` throughout. Full rationale in [`database.md`](./database.md).

| Object                 | Convention                         | Example                           |
| ---------------------- | ---------------------------------- | --------------------------------- |
| Table                  | `snake_case`, **plural**           | `integration_credentials`         |
| Column                 | `snake_case`, singular             | `encrypted_access_token`          |
| Primary key            | `id`                               | `id`                              |
| Foreign key            | `<singular_table>_id`              | `organisation_id`                 |
| Boolean column         | `is_` / `has_` prefix              | `is_active`                       |
| Timestamp              | `<verb>_at`, always `timestamptz`  | `created_at`, `revoked_at`        |
| Index                  | `idx_<table>_<columns>`            | `idx_pages_organisation_id_url`   |
| Unique index           | `uq_<table>_<columns>`             | `uq_users_email`                  |
| Foreign key constraint | `fk_<table>_<referenced>`          | `fk_pages_projects`               |
| Check constraint       | `ck_<table>_<rule>`                | `ck_pages_status_code_range`      |
| Enum type              | `snake_case` singular              | `integration_provider`            |
| Migration file         | `<timestamp>_<verb>_<subject>.sql` | `20260731120000_create_pages.sql` |

Never use a reserved word (`user`, `order`, `group`) as a table name — use
`users`, `orders`, `groups`.

---

## 7. HTTP API

Detail in [`api-guidelines.md`](./api-guidelines.md).

| Element             | Convention                       | Example                                 |
| ------------------- | -------------------------------- | --------------------------------------- |
| Path segment        | `kebab-case`, **plural** nouns   | `/v1/search-analytics`                  |
| Version             | `/v1` prefix                     | `/v1/projects`                          |
| Resource id         | Opaque in the path               | `/v1/projects/{projectId}`              |
| Query parameter     | `camelCase`                      | `?pageSize=25&sortBy=clicks`            |
| JSON body field     | `camelCase`                      | `{ "siteUrl": "..." }`                  |
| Header (custom)     | `X-Lookup-` prefix, `Kebab-Case` | `X-Lookup-Request-Id`                   |
| Sub-resource action | `kebab-case` verb, last segment  | `POST /v1/integrations/{id}/disconnect` |

**No verbs in resource paths.** `POST /v1/projects` creates; `/v1/create-project`
is wrong. The single exception is a non-CRUD action on a resource, expressed as a
trailing segment (`/disconnect`, `/sync`).

---

## 8. Provider identifiers

These are **contracts** — they become database values, URL segments and cache
keys. They are defined once in `INTEGRATION_PROVIDERS` and `AI_PROVIDERS` in
`@lookup-ai/shared`, as `lower-kebab-case`, and are asserted by test.

| Provider              | Identifier              |
| --------------------- | ----------------------- |
| WordPress             | `wordpress`             |
| GitHub                | `github`                |
| Jira                  | `jira`                  |
| Google Analytics 4    | `google-analytics-4`    |
| Google Search Console | `google-search-console` |
| Microsoft Clarity     | `microsoft-clarity`     |
| Semrush               | `semrush`               |
| Google Calendar       | `google-calendar`       |
| Outlook Calendar      | `outlook-calendar`      |

| AI provider      | Identifier  |
| ---------------- | ----------- |
| Anthropic Claude | `anthropic` |
| OpenAI           | `openai`    |
| Google Gemini    | `gemini`    |

Spelled in full: `google-analytics-4`, not `ga4`. The abbreviation is fine in
prose and in an env var (`GA4_PROPERTY_ID`); it is not fine as a stored value.

---

## 9. Cache keys

Colon-delimited, using `CACHE_KEY_SEPARATOR` from `@lookup-ai/shared`. Never
build a key with an inline string literal.

```
lookup-ai:<version>:<tenant>:<domain>:<identifier>
```

| Segment        | Value                    | Why                                                    |
| -------------- | ------------------------ | ------------------------------------------------------ |
| `lookup-ai`    | `PROJECT_SLUG`           | Namespaces a shared Redis instance                     |
| `<version>`    | `v1`                     | Lets a schema change invalidate wholesale              |
| `<tenant>`     | `organisationId`         | **Mandatory.** A key without it is a cross-tenant leak |
| `<domain>`     | `gsc`, `ga4`, `session`  |                                                        |
| `<identifier>` | Stable hash of the query |                                                        |

```
lookup-ai:v1:org_01H…:gsc:search-analytics:9f2a…
```

---

## 10. Queues and jobs

| Element          | Convention                          | Example                                     |
| ---------------- | ----------------------------------- | ------------------------------------------- |
| Queue name       | `kebab-case`, plural domain         | `connector-syncs`                           |
| Job name         | `kebab-case` verb-object            | `sync-search-analytics`                     |
| Job payload type | `PascalCase` + `Job`                | `SyncSearchAnalyticsJob`                    |
| Idempotency key  | `<job-name>:<tenant>:<natural-key>` | `sync-search-analytics:org_01H…:2026-07-31` |
| Scheduled job id | `<job-name>:<cadence>`              | `sync-search-analytics:daily`               |

---

## 11. Log fields and metrics

Log field names are `camelCase` and stable — a dashboard query breaks when they
change. Canonical set in [`logging.md`](./logging.md).

| Field                         | Meaning                                               |
| ----------------------------- | ----------------------------------------------------- |
| `requestId`                   | Per inbound request or job execution                  |
| `traceId`                     | W3C trace context id                                  |
| `tenantId`                    | Organisation the work belongs to                      |
| `userId`                      | Acting user, absent for scheduled jobs                |
| `provider`                    | An `IntegrationProvider` value                        |
| `jobName`, `jobId`, `attempt` | Worker context                                        |
| `durationMs`                  | Elapsed time, always milliseconds, always this suffix |

Metrics follow Prometheus conventions — `snake_case`, unit-suffixed, no
high-cardinality labels. See [`monitoring.md`](./monitoring.md).

```
lookup_ai_connector_sync_duration_seconds
lookup_ai_ai_tokens_consumed_total
lookup_ai_http_request_duration_seconds
```

Labels: `provider`, `outcome`, `route` — **never** `userId` or `organisationId`
(unbounded cardinality; that is what logs and traces are for).

---

## 12. Git

| Element | Convention                                                              |
| ------- | ----------------------------------------------------------------------- |
| Branch  | `<type>/<short-description>` in `kebab-case` — `feat/gsc-query-builder` |
| Commit  | Conventional Commits: `type(scope): subject`                            |
| Scope   | Workspace or domain, `kebab-case` — `api`, `ui`, `connectors/gsc`       |
| Tag     | `v<semver>` — `v0.2.0`                                                  |

Full policy: [`branching-strategy.md`](./branching-strategy.md).

---

## 13. Design tokens (CSS)

`--<category>-<name>-<variant>`, all `kebab-case`.

```css
--color-surface
--color-content-muted
--color-brand-600
--color-accent          /* semantic: resolves per theme */
```

**Components consume semantic tokens, never raw palette steps.** A raw step
cannot change per theme — that is precisely how `text-brand-600` produced a
3.86:1 contrast failure in dark mode. See
[`ui-guidelines.md`](./ui-guidelines.md) and [`accessibility.md`](./accessibility.md).

---

## 14. Anti-patterns

| Don't                                               | Do                           | Why                                                           |
| --------------------------------------------------- | ---------------------------- | ------------------------------------------------------------- |
| `data`, `info`, `obj`, `temp`, `helper`, `utils.ts` | Name the actual thing        | These names carry zero information and become dumping grounds |
| `IUserRepository`                                   | `UserRepository`             | Hungarian prefixes are noise in TypeScript                    |
| `getUserData()`                                     | `findUser()` / `fetchUser()` | `get` implies cheap and synchronous; say whether it is I/O    |
| `manager`, `handler`, `processor`, `service` (bare) | Name the operation           | If you cannot name it, the class does too much                |
| `PascalCase.tsx`                                    | `kebab-case.tsx`             | Case-only renames break Linux CI                              |
| `checkX()` returning a boolean                      | `isX()`                      | Reserve `check` for functions that throw                      |
| `ga4`, `gsc` as stored values                       | `google-analytics-4`         | Abbreviations in data become permanent                        |
| `deleted` boolean                                   | `deleted_at timestamptz`     | Records _when_, which you always end up needing               |
