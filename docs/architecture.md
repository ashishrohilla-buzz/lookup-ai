# Architecture

This document explains the boundaries in this repository, why each one exists,
and how they are enforced. It is the reference for "where does this code go?".

For what gets built when, see [`roadmap.md`](./roadmap.md).

---

## 1. The one rule

**Dependencies point inwards. Never outwards.**

```
        ┌───────────────────────────────────────────────────────────┐
        │  Presentation      controllers · guards · DTOs · pages     │
        │  ┌─────────────────────────────────────────────────────┐  │
        │  │  Application    use cases · ports (interfaces)       │  │
        │  │  ┌───────────────────────────────────────────────┐  │  │
        │  │  │  Domain      entities · value objects · rules  │  │  │
        │  │  │              (imports NOTHING)                │  │  │
        │  │  └───────────────────────────────────────────────┘  │  │
        │  └─────────────────────────────────────────────────────┘  │
        │  Infrastructure    ORM · HTTP clients · vendor SDKs        │
        │                    (implements application ports)          │
        └───────────────────────────────────────────────────────────┘
```

An inner layer must never know what is outside it. Concretely:

| Layer              | May import                | Must never import                               |
| ------------------ | ------------------------- | ----------------------------------------------- |
| **Domain**         | nothing                   | NestJS, Prisma, React, any vendor SDK, `node:*` |
| **Application**    | domain, ports it declares | any concrete adapter, any framework             |
| **Infrastructure** | domain, application ports | presentation                                    |
| **Presentation**   | application use cases     | infrastructure directly                         |

### Why this is worth the discipline

Lookup AI's core value comes from correlating data across nine third-party
systems. Those systems change their APIs, their auth models and their rate limits
without asking. If a use case imports a vendor SDK, then:

- you cannot test the use case without the network,
- a vendor's breaking change edits business logic,
- swapping or adding a vendor becomes a refactor rather than a new file.

Inverting the dependency makes each vendor a leaf node. That is the whole point.

---

## 2. Applications

### `apps/api` — NestJS

The synchronous surface: HTTP requests, authentication, authorisation,
validation, and enqueueing work. It must stay fast, which means it does not talk
to vendor APIs on the request path.

Feature modules follow the layering above:

```
src/
  <feature>/
    domain/            entities, value objects, domain events
    application/       use cases, port interfaces
    infrastructure/    repositories, vendor adapters
    presentation/      controllers, DTOs, guards
    <feature>.module.ts
```

NestJS's DI container is what makes the inversion practical: a use case receives
a `SearchConsolePort`, and the module decides at composition time whether that is
the real adapter or a fake.

### `apps/worker` — Node

Everything slow, retryable or scheduled: crawls, historical backfills, vendor
syncs, LLM pipelines. It shares the domain and application layers with the API and
differs only in what triggers a use case — a queue message instead of a request.

It is a separate process because the two scale on different signals: the API on
request volume, the worker on queue depth. A shared process would force you to
scale both for either.

### `apps/dashboard` — Next.js

Server Components by default; client interactivity is opt-in. Server-side code
may call the API or, for reads, the application layer directly. Secrets never
cross into a client component — enforced structurally by keeping the
server-only configuration surface separate from the client-safe one.

---

## 3. Packages

| Package             | Role                                                  | Depends on             |
| ------------------- | ----------------------------------------------------- | ---------------------- |
| `@lookup-ai/shared` | Types, constants, pure functions. The innermost ring. | **nothing**            |
| `@lookup-ai/config` | The only module that reads the environment.           | `shared`               |
| `@lookup-ai/logger` | Logging port + redaction policy. Adapter injected.    | `shared`               |
| `@lookup-ai/auth`   | Identity, roles, permissions, credential contracts.   | `shared`               |
| `@lookup-ai/ui`     | React component library, theme-token driven.          | `shared` + React peers |

`shared` importing nothing is the load-bearing constraint. It means domain logic
can be tested with no framework, no database and no DOM — which is what keeps the
test suite fast enough that people actually run it.

### Compiled vs. just-in-time packages

`config`, `logger`, `auth` and `shared` compile to `dist/` and are consumed
through their `exports` map. This is what lets NestJS — still CommonJS — consume
them with no bundler, and it keeps `.d.ts` output stable for consumers.

`ui` is the exception: it exports TypeScript source and the dashboard transpiles
it (`transpilePackages`). Two reasons — Tailwind's scanner must see the class
names in the source to generate utilities for them, and `'use client'` directives
survive intact rather than depending on a compiler preserving them.

---

## 4. How the boundaries are enforced

Rules that rely on reviewer memory are rules that erode. Each boundary here has a
mechanical check:

| Boundary                                | Enforcement                                                                        |
| --------------------------------------- | ---------------------------------------------------------------------------------- |
| No unvalidated configuration            | `no-restricted-syntax` bans `process.env` outside `config` and app bootstrap files |
| No `any` leaking from vendor payloads   | `no-explicit-any` + the `no-unsafe-*` family, as errors                            |
| No circular dependencies between layers | `import/no-cycle`                                                                  |
| No phantom dependencies                 | `import/no-extraneous-dependencies` + pnpm's isolated `node_modules`               |
| Undefined array/record access           | `noUncheckedIndexedAccess`                                                         |
| Unhandled async work                    | `no-floating-promises`, `no-misused-promises`                                      |
| Secrets in the environment template     | `pnpm env:check` fails on credential-shaped values                                 |
| Formatting disagreements                | Prettier is the single authority; ESLint's stylistic rules are off                 |

What is **not** mechanically enforced, and therefore belongs to review: whether a
new file is in the right layer, whether a port is the right abstraction, and
whether a comment explains a decision or restates the code.

---

## 5. Data & state

| Store          | Holds                                                                | Notes                                                      |
| -------------- | -------------------------------------------------------------------- | ---------------------------------------------------------- |
| **PostgreSQL** | Relational truth: organisations, projects, pages, metrics, audit log | Every query scoped by `organisationId`                     |
| **Redis**      | Cache, rate-limit counters, job queue, distributed locks             | Treated as ephemeral — durable state never lives only here |

Two stores, deliberately. A third datastore is a decision requiring
justification, not a default: each one adds a backup strategy, a failure mode, a
monitoring surface and an on-call runbook.

---

## 6. Cross-cutting concerns

**Configuration** — parsed and validated once at startup; a failure exits
non-zero with every problem listed, not just the first. Configuration is a fact
about the process, not mutable state.

**Logging** — structured JSON with stable field names, correlated by `requestId`
and `tenantId`, redacted by policy. Interpolated strings are not logs; they are
prose that happens to be in a log file.

**Errors** — expected failures (rate limits, expired tokens, malformed vendor
payloads) are modelled as values via `Result<T, E>`, so the compiler forces the
caller to handle them. Exceptions are reserved for genuinely exceptional
situations.

**Secrets** — third-party OAuth tokens are encrypted with AES-256-GCM before
storage and decrypted only in the adapter about to make the outbound call. The
`Secret<T>` brand exists so redaction can become a type-level guarantee rather
than a habit.

**Idempotency** — any job with an external side effect carries an idempotency
key. Retries are inevitable; duplicated writes to a customer's CMS or repository
are not acceptable.

---

## 7. Adding a connector

The connector framework (Phase 6) exists so this list stays short and identical
for every vendor:

1. Define the vendor-agnostic port in the application layer, if one does not
   already fit.
2. Add the provider to `INTEGRATION_PROVIDERS` in `@lookup-ai/shared`. The
   compiler will now point at every `switch` that does not handle it.
3. Implement the adapter in infrastructure: `authorise`, `refresh`,
   `testConnection`, `sync`, `revoke`.
4. Declare its rate limits and quota costs in configuration — not as literals in
   the adapter.
5. Map vendor payloads onto the shared page/keyword model at the boundary. Vendor
   shapes must not travel inwards.
6. Pass the connector contract test suite.
7. Add metrics and a runbook entry. A connector with no observability cannot be
   supported.

If a step needs a change to the framework itself, that is a signal the port is
wrong — fix the abstraction rather than special-casing the vendor.

---

## 8. Decisions already made (and why)

| Decision                    | Rationale                                                                                     | Revisit when                                              |
| --------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Monorepo, not polyrepo      | The three apps share types, config and validation; separate repos means versioned drift.      | Independent release cadences become a genuine constraint. |
| NestJS for the API          | Its module + DI model maps directly onto the layering above, with no custom wiring.           | —                                                         |
| Next.js App Router          | Server Components reduce shipped JavaScript; streaming suits slow AI responses.               | —                                                         |
| Tailwind v4, CSS-first      | Tokens in CSS mean themes are data; no JS config to keep in sync.                             | —                                                         |
| Vitest, not Jest            | One runner across Node and browser-ish code; native ESM and TypeScript.                       | —                                                         |
| ESLint 8 + eslintrc         | The full plugin matrix we need is stable there. Flat-config migration is scheduled (Phase 2). | Phase 2.                                                  |
| Compiled internal packages  | NestJS consumes CommonJS `dist/` without a bundler; stable `.d.ts` for consumers.             | If the whole stack becomes ESM-native.                    |
| No `any`, no escape hatches | Vendor JSON is untrusted input; `any` turns a parsing bug into a database bug.                | Never.                                                    |
