# Architecture

**Status:** Authoritative · **Phase:** 1 (Architecture & Standards) · **Last reviewed:** 2026-07-31

This is the top-level technical design for the Lookup AI platform. It defines the
boundaries, explains why each exists, and points at the document that owns each
detail.

Read this first. Every other document in [`docs/`](./README.md) elaborates one
part of it and must not contradict it.

---

## 1. What the system does

Lookup AI unifies data an organisation already owns — content, analytics, search
performance, engineering backlog — and applies large language models to turn it
into decisions and shipped work.

Three properties drive every structural decision:

| Property                                                              | Consequence for the architecture                                                                                                   |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Data lives in ten-plus third-party systems** we do not control      | Vendors are leaf nodes behind ports. Their shapes never travel inward. See [`connectors.md`](./connectors.md).                     |
| **The valuable work is slow** — crawls, 16-month backfills, LLM calls | A separate worker process from day one. Request latency must never be coupled to vendor latency.                                   |
| **We hold customer credentials** to analytics and source repositories | Encryption at rest, permission-based authorisation, tenant scoping enforced at the data layer. See [`security.md`](./security.md). |

---

## 2. System context

```mermaid
graph TB
    User([User])
    subgraph Lookup AI
        DASH[apps/dashboard<br/>Next.js 15 · React 19]
        API[apps/api<br/>NestJS 11]
        WORK[apps/worker<br/>Node 22]
        PG[(PostgreSQL 17<br/>relational truth)]
        REDIS[(Redis 7.4<br/>cache · queue · locks)]
    end
    subgraph External systems
        CMS[WordPress]
        ENG[GitHub · Jira]
        ANALYTICS[GA4 · Search Console<br/>Clarity · Semrush]
        CAL[Google Calendar<br/>Outlook Calendar]
        LLM[Claude · OpenAI · Gemini]
    end

    User -->|HTTPS| DASH
    DASH -->|JSON over HTTPS| API
    API --> PG
    API -->|enqueue| REDIS
    WORK -->|consume| REDIS
    WORK --> PG
    WORK --> CMS
    WORK --> ENG
    WORK --> ANALYTICS
    WORK --> CAL
    WORK --> LLM
    API -.->|read-through cache| REDIS
```

**Note the asymmetry:** the API talks to datastores; the **worker** talks to
vendors. The API may make an outbound vendor call only for interactive
credential validation (`testConnection`), never to serve page data.

---

## 3. The dependency rule

Everything reduces to one rule: **dependencies point inwards, never outwards.**

```mermaid
graph LR
    subgraph Presentation
        P[controllers · guards · DTOs · pages]
    end
    subgraph Application
        A[use cases · ports]
    end
    subgraph Domain
        D[entities · value objects · rules]
    end
    subgraph Infrastructure
        I[ORM · HTTP clients · vendor SDKs]
    end

    P --> A
    A --> D
    I --> A
    I --> D
```

| Layer              | May import                | Must never import                         |
| ------------------ | ------------------------- | ----------------------------------------- |
| **Domain**         | nothing                   | NestJS, ORM, React, vendor SDKs, `node:*` |
| **Application**    | domain, ports it declares | any concrete adapter, any framework       |
| **Infrastructure** | domain, application ports | presentation                              |
| **Presentation**   | application use cases     | infrastructure directly                   |

### Why this is worth the discipline

If a use case imports a vendor SDK, then you cannot test it without the network,
a vendor's breaking change edits business logic, and adding a vendor becomes a
refactor rather than a new file. With nine planned connectors, that compounds
nine times.

### How it is enforced

Rules relying on reviewer memory erode. Each boundary has a mechanical check —
the full matrix lives in [`coding-standards.md`](./coding-standards.md#1-enforcement-matrix).

---

## 4. Workspace topology

```mermaid
graph BT
    SHARED["@lookup-ai/shared<br/>(imports nothing)"]
    CONFIG["@lookup-ai/config"]
    LOGGER["@lookup-ai/logger"]
    AUTH["@lookup-ai/auth"]
    UI["@lookup-ai/ui"]
    API[apps/api]
    WORKER[apps/worker]
    DASH[apps/dashboard]

    CONFIG --> SHARED
    LOGGER --> SHARED
    AUTH --> SHARED
    UI --> SHARED
    API --> CONFIG
    API --> LOGGER
    API --> AUTH
    API --> SHARED
    WORKER --> CONFIG
    WORKER --> LOGGER
    WORKER --> SHARED
    DASH --> UI
    DASH --> SHARED
    DASH --> CONFIG
```

| Package             | Role                                                  | Depends on             |
| ------------------- | ----------------------------------------------------- | ---------------------- |
| `@lookup-ai/shared` | Types, constants, pure functions. The innermost ring. | **nothing**            |
| `@lookup-ai/config` | The only module that reads the environment.           | `shared`               |
| `@lookup-ai/logger` | Logging port + redaction policy. Adapter injected.    | `shared`               |
| `@lookup-ai/auth`   | Identity, roles, permissions, credential contracts.   | `shared`               |
| `@lookup-ai/ui`     | React component library, semantic-token driven.       | `shared` + React peers |

`shared` importing **nothing** is the load-bearing constraint: it means domain
logic is testable with no framework, no database and no DOM, which is what keeps
the suite fast enough that people actually run it.

### Compiled vs. just-in-time packages

| Kind                                           | Packages                             | Why                                                                                                                                                                                     |
| ---------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Compiled** (`dist/`, consumed via `exports`) | `shared`, `config`, `logger`, `auth` | NestJS 11 is CommonJS and consumes them with no bundler; `.d.ts` output stays stable for consumers.                                                                                     |
| **Just-in-time** (ships TypeScript source)     | `ui`                                 | Tailwind's scanner must see class names in source, and `'use client'` directives survive intact rather than depending on a compiler preserving them. Consumer sets `transpilePackages`. |

> **Trap, learned the hard way.** A workspace whose type-check (`tsc --noEmit`)
> and build share one `tsconfig.json` also shares one `.tsbuildinfo`. The
> type-check runs first, the build decides it is up to date, and `dist/` comes
> out **empty while the command exits 0**. Every emitting workspace therefore has
> a separate `tsconfig.build.json` with its own `tsBuildInfoFile`, and CI asserts
> build artefacts are non-empty.

---

## 5. Runtime topology and scaling

| Process     | Scales on                      | Stateless? | Notes                                                                                        |
| ----------- | ------------------------------ | ---------- | -------------------------------------------------------------------------------------------- |
| `dashboard` | Request volume                 | Yes        | Server Components; standalone output for containers                                          |
| `api`       | Request volume                 | Yes        | No vendor calls on the request path                                                          |
| `worker`    | **Queue depth**                | Yes        | Per-tenant concurrency caps so one large customer cannot starve others                       |
| PostgreSQL  | Vertically, then read replicas | —          | Connection pool sized against `max_connections` across **all** replicas                      |
| Redis       | Memory / throughput            | —          | `maxmemory-policy noeviction` — it holds the job queue, and evicting a queued job loses work |

The API and worker share the domain and application layers and differ only in
what triggers a use case: an HTTP request versus a queue message. That is the
whole reason the split is cheap.

---

## 6. Request and job lifecycles

```mermaid
sequenceDiagram
    participant U as User
    participant D as dashboard
    participant A as api
    participant R as Redis
    participant W as worker
    participant V as Vendor API
    participant P as PostgreSQL

    U->>D: Request a connector sync
    D->>A: POST /v1/integrations/{id}/sync
    A->>A: Authenticate · authorise · validate
    A->>R: Enqueue job (idempotency key)
    A-->>D: 202 Accepted + job id
    D-->>U: "Sync started"
    W->>R: Consume job
    W->>P: Load encrypted credential
    W->>W: Decrypt in the adapter
    W->>V: Fetch (rate-limited, retried)
    V-->>W: Payload
    W->>W: Map to domain model at the boundary
    W->>P: Persist + watermark
    W->>R: Publish progress
    D->>A: GET /v1/jobs/{id}
    A-->>D: Status
```

Two invariants visible above, both non-negotiable:

1. **Credentials are decrypted only in the adapter about to make the call** —
   never loaded decrypted into a use case. See [`security.md`](./security.md).
2. **Vendor payloads are mapped at the boundary.** A vendor shape must never
   reach the domain. See [`connectors.md`](./connectors.md).

---

## 7. Data and state

| Store             | Holds                                                                                    | Notes                                                          |
| ----------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| **PostgreSQL 17** | Organisations, users, projects, sites, pages, keywords, metrics, integrations, audit log | Every query scoped by `organisation_id`                        |
| **Redis 7.4**     | Cache, rate-limit counters, job queue, distributed locks                                 | Treated as ephemeral — durable state never lives **only** here |

Two stores, deliberately. A third is a decision requiring justification, not a
default: each adds a backup strategy, a failure mode, a monitoring surface and an
on-call runbook. Details: [`database.md`](./database.md).

---

## 8. Cross-cutting concerns

Each is owned by exactly one document. This table is the index; do not duplicate
the detail here.

| Concern       | Rule in one line                                                                         | Owner                                        |
| ------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------- |
| Configuration | Parsed and validated once at startup; a failure exits non-zero listing **every** problem | [`security.md`](./security.md)               |
| Logging       | Structured JSON, correlated by `requestId`/`tenantId`, redacted by policy                | [`logging.md`](./logging.md)                 |
| Errors        | Expected failures are `Result` values; exceptions are for the genuinely exceptional      | [`error-handling.md`](./error-handling.md)   |
| Secrets       | Connector tokens AES-256-GCM at rest, decrypted only at the point of use                 | [`security.md`](./security.md)               |
| Idempotency   | Every job with an external side effect carries an idempotency key                        | [`api-guidelines.md`](./api-guidelines.md)   |
| Authorisation | Code checks **permissions**, never roles                                                 | [`authentication.md`](./authentication.md)   |
| AI providers  | Behind a capability-negotiated port; a vendor swap never reaches a use case              | [`ai-architecture.md`](./ai-architecture.md) |
| Observability | Traces span dashboard → api → worker → vendor                                            | [`monitoring.md`](./monitoring.md)           |

---

## 9. Architectural decisions

Recorded with their trade-offs, so a future reader can tell a decision from an
accident.

| #   | Decision                                             | Why                                                                                                                           | What we gave up                                                  | Revisit when                                       |
| --- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------- |
| A1  | **Monorepo** (pnpm + Turborepo)                      | Three apps share types, config and validation; separate repos mean versioned duplication and constant drift                   | Independent release cadence per app                              | Release cadences genuinely diverge                 |
| A2  | **Separate worker process from day one**             | Vendor and LLM latency is seconds to minutes; in-request execution couples user latency to vendors and blocks scaling         | One more process to deploy and monitor                           | Never                                              |
| A3  | **NestJS for the API**                               | Its module + DI model maps directly onto the layering, with no custom wiring; DI is what makes port substitution practical    | Some framework ceremony                                          | —                                                  |
| A4  | **Next.js App Router, Server Components by default** | Less shipped JavaScript; streaming suits slow AI responses                                                                    | A steeper mental model for the client/server boundary            | —                                                  |
| A5  | **Configuration only via `@lookup-ai/config`**       | Unvalidated `process.env` is how a missing credential becomes a customer-facing outage                                        | Slight indirection; one documented exception for `NEXT_PUBLIC_*` | Never                                              |
| A6  | **Logging behind a port**                            | Logging touches every layer, including domain; a concrete logger there can never be shed                                      | An interface to maintain                                         | Never                                              |
| A7  | **`Result<T, E>` for expected failures**             | Rate limits, expired tokens and malformed vendor payloads are control flow, not exceptions; the compiler then forces handling | More verbose than throwing                                       | Never                                              |
| A8  | **Two datastores only**                              | Postgres for truth, Redis for ephemeral state; a third store multiplies operational surface                                   | Some workloads (search, timeseries) will be less than ideal      | A workload demonstrably cannot be served by either |
| A9  | **Strict TypeScript, no escape hatches**             | Vendor JSON is untrusted input; `any` turns a parsing bug into a database bug                                                 | Friction with loosely-typed libraries                            | Never                                              |
| A10 | **Compiled internal packages, JIT for `ui`**         | Nest consumes CJS `dist/` with no bundler; `ui` ships source so Tailwind sees classes                                         | Two mental models for packages                                   | The whole stack becomes ESM-native                 |
| A11 | **ESLint 8 + `.eslintrc.cjs`**                       | The full plugin matrix we need is stable there                                                                                | **ESLint 8 is end-of-life** — an accepted, dated risk            | Migration due **2026-09-30** (roadmap Phase 2)     |
| A12 | **Draft-first writes to customer systems**           | The platform edits real content and real repositories; silent writes are unacceptable                                         | Slower "automation" story                                        | Never                                              |

---

## 10. What Phase 1 does _not_ decide

Called out so silence is not read as approval:

- **ORM choice** (Prisma vs. Drizzle) — Phase 3, with a written decision record.
- **PostgreSQL collation** — an open **one-way door**; must be resolved before the
  first migration. See [`database.md`](./database.md#2-collation--open-decision).
- **Queue library** — BullMQ is the presumption, confirmed in Phase 5.
- **Hosting platform** — Phase 19. [`deployment.md`](./deployment.md) is written
  to be platform-agnostic.

---

## 11. Related documents

| Document                                                                                                 | Covers                                 |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| [`coding-standards.md`](./coding-standards.md)                                                           | TypeScript rules and their enforcement |
| [`naming-conventions.md`](./naming-conventions.md)                                                       | Names for every artefact in the system |
| [`api-guidelines.md`](./api-guidelines.md)                                                               | HTTP surface conventions               |
| [`connectors.md`](./connectors.md)                                                                       | The integration framework              |
| [`ai-architecture.md`](./ai-architecture.md) · [`prompts.md`](./prompts.md)                              | The AI layer                           |
| [`authentication.md`](./authentication.md) · [`security.md`](./security.md)                              | Identity and hardening                 |
| [`database.md`](./database.md)                                                                           | Schema and migration conventions       |
| [`ui-guidelines.md`](./ui-guidelines.md) · [`accessibility.md`](./accessibility.md)                      | The front end                          |
| [`logging.md`](./logging.md) · [`monitoring.md`](./monitoring.md) · [`performance.md`](./performance.md) | Operability                            |
| [`testing.md`](./testing.md) · [`definition-of-done.md`](./definition-of-done.md)                        | Quality gates                          |
| [`branching-strategy.md`](./branching-strategy.md) · [`deployment.md`](./deployment.md)                  | Delivery                               |
| [`roadmap.md`](./roadmap.md)                                                                             | Phase sequence 0 → 20                  |
