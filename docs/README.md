# Lookup AI — Documentation

The engineering standards for the Lookup AI platform. Every document is
**authoritative** for its area: where two disagree, the more specific one wins and
the inconsistency is a bug worth reporting.

---

## Start here

| If you are…                  | Read, in this order                                                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **New to the project**       | [`architecture.md`](./architecture.md) → [`coding-standards.md`](./coding-standards.md) → [`naming-conventions.md`](./naming-conventions.md) → [`definition-of-done.md`](./definition-of-done.md) |
| **Building an API endpoint** | [`api-guidelines.md`](./api-guidelines.md) → [`error-handling.md`](./error-handling.md) → [`authentication.md`](./authentication.md)                                                              |
| **Adding an integration**    | [`connectors.md`](./connectors.md) → [`security.md`](./security.md) → [`testing.md`](./testing.md)                                                                                                |
| **Working on an AI feature** | [`ai-architecture.md`](./ai-architecture.md) → [`prompts.md`](./prompts.md)                                                                                                                       |
| **Building UI**              | [`ui-guidelines.md`](./ui-guidelines.md) → [`accessibility.md`](./accessibility.md)                                                                                                               |
| **Changing the schema**      | [`database.md`](./database.md) → [`deployment.md`](./deployment.md#5-migrations)                                                                                                                  |
| **On call**                  | [`monitoring.md`](./monitoring.md) → [`error-handling.md`](./error-handling.md) → [`deployment.md`](./deployment.md#6-rollout-and-rollback)                                                       |

---

## Index

### Foundations

| Document                                           | Covers                                                                                                       |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [`architecture.md`](./architecture.md)             | System context, the dependency rule, workspace topology, the 12 architectural decisions and their trade-offs |
| [`coding-standards.md`](./coding-standards.md)     | TypeScript rules, `Result` vs. exceptions, ports and DI, and the enforcement matrix                          |
| [`naming-conventions.md`](./naming-conventions.md) | Names for files, types, env vars, database objects, API paths, cache keys, metrics and branches              |
| [`roadmap.md`](./roadmap.md)                       | Phase sequence 0 → 20 with exit criteria                                                                     |

### Building

| Document                                     | Covers                                                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [`api-guidelines.md`](./api-guidelines.md)   | REST conventions, versioning, pagination, idempotency, RFC 9457 errors, webhooks                       |
| [`error-handling.md`](./error-handling.md)   | Error taxonomy, retry and circuit-breaker policy, partial success, HTTP mapping                        |
| [`database.md`](./database.md)               | PostgreSQL conventions, tenant isolation, expand/contract migrations, partitioning                     |
| [`connectors.md`](./connectors.md)           | The connector port, credential lifecycle, incremental sync, and the **per-provider constraint matrix** |
| [`ai-architecture.md`](./ai-architecture.md) | Provider abstraction, task routing, cost control, streaming, agent guardrails                          |
| [`prompts.md`](./prompts.md)                 | Versioned templates, injection defence, structured output, evaluation                                  |
| [`ui-guidelines.md`](./ui-guidelines.md)     | Server Components, semantic design tokens, state, forms                                                |
| [`accessibility.md`](./accessibility.md)     | WCAG 2.2 AA, measured contrast, keyboard and focus, ARIA discipline                                    |

### Operating

| Document                                   | Covers                                                                                  |
| ------------------------------------------ | --------------------------------------------------------------------------------------- |
| [`security.md`](./security.md)             | Threat model, secrets, credential encryption, SSRF, supply chain, tenant isolation      |
| [`authentication.md`](./authentication.md) | Identity, roles vs. permissions, tokens, rotation with reuse detection, connector OAuth |
| [`logging.md`](./logging.md)               | Structured logging, levels, correlation through the queue, redaction                    |
| [`monitoring.md`](./monitoring.md)         | Tracing, metrics, SLOs and burn-rate alerting, dashboards, runbooks                     |
| [`performance.md`](./performance.md)       | Budgets, caching, query performance, connector throughput, measurement                  |
| [`deployment.md`](./deployment.md)         | Environments, images, migrations in a rollout, rollback, disaster recovery              |

### Working

| Document                                           | Covers                                                                                 |
| -------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [`testing.md`](./testing.md)                       | Suite shape, fakes over mocks, coverage policy, connector and AI testing, flake policy |
| [`branching-strategy.md`](./branching-strategy.md) | Branches, commits, merge strategy, protection, releases, hotfixes                      |
| [`definition-of-done.md`](./definition-of-done.md) | Per-change-type checklists, phase-level DoD, what blocks a merge                       |

Repository-root documents: [`README.md`](../README.md) ·
[`CONTRIBUTING.md`](../CONTRIBUTING.md) · [`SECURITY.md`](../SECURITY.md)
(vulnerability disclosure) · [`CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md).

---

## The rules everything else follows from

Six decisions that, once understood, make the rest predictable:

1. **Dependencies point inwards.** Domain imports nothing. Vendors are leaf nodes
   behind ports.
2. **Vendor shapes never travel inward.** Mapping happens in the adapter.
3. **Expected failures are values (`Result`); exceptions are for the exceptional.**
   Vendor failure is normal control flow.
4. **Configuration flows through `@lookup-ai/config`.** Nothing reads
   `process.env`.
5. **Code checks permissions, never roles.** And every query is tenant-scoped.
6. **The human approves.** Anything writing to a customer's system is draft-first
   and reversible.

---

## Honest status

These documents describe a platform at **Phase 1**. Most of what they specify is
**not yet implemented**, and each document says so in its own area. Notably:

| Area           | Reality today                                                                   |
| -------------- | ------------------------------------------------------------------------------- |
| API            | Boots; **zero routes** — 404s everything by design                              |
| Authentication | Contracts only, no implementation                                               |
| Database       | **No schema** — and an unresolved collation decision blocks the first migration |
| Connectors     | Framework specified, none built                                                 |
| AI             | Ports specified, no adapters                                                    |
| UI             | One placeholder page                                                            |
| Tests          | One suite (`packages/shared`, gated at 100%)                                    |

Treating a specification as a description of reality is how teams build on
foundations that are not there. Where a document describes a future state, it says
which phase delivers it.

---

## Conventions in these documents

| Marker                    | Meaning                                                      |
| ------------------------- | ------------------------------------------------------------ |
| **Status: Authoritative** | This document decides its area                               |
| **Phase: N**              | When the described capability lands                          |
| ⚠ **OPEN DECISION**       | Not yet decided; must be resolved before the stated point    |
| Trade-off tables          | Every significant decision records what was rejected and why |
| Checklists                | Intended to be walked, in review, item by item               |

Amending a standard is a pull request like any other: change the document, explain
the reasoning, update anything that cross-references it.
