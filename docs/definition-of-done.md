# Definition of Done

**Status:** Authoritative · **Phase:** 1 · **Last reviewed:** 2026-07-31

"Done" means **in production, verified, observable and supportable** — not "the
code is written".

This document is the checklist a reviewer walks and an author self-checks. Where a
criterion is machine-enforced it says so, because the mechanical ones need no
discussion and the human ones deserve all of the attention.

---

## 1. Universal criteria

Every change, regardless of type.

| #   | Criterion                                                     | Enforced by                |
| --- | ------------------------------------------------------------- | -------------------------- |
| 1   | Does what the description says, and only that                 | Review                     |
| 2   | `pnpm verify` passes locally                                  | CI                         |
| 3   | Formatted by Prettier                                         | CI                         |
| 4   | Lint clean, zero warnings (`--max-warnings=0`)                | CI                         |
| 5   | Typecheck clean                                               | CI                         |
| 6   | No `any`, no `@ts-ignore`, no unexplained `eslint-disable`    | CI + review                |
| 7   | Coverage thresholds met; not lowered                          | CI                         |
| 8   | Commit messages satisfy Conventional Commits                  | Hook + CI                  |
| 9   | No secret, credential or `.env` committed                     | Secret scan + review       |
| 10  | New configuration documented in `.env.example` with a comment | `pnpm env:check`           |
| 11  | Rebased onto current `develop`                                | Branch protection          |
| 12  | PR template completed, including **how it was verified**      | Review                     |
| 13  | Comments explain _why_, not _what_                            | Review                     |
| 14  | Dependencies point inwards                                    | Review + `import/no-cycle` |

**Criterion 12 is the one that carries the most weight.** State what you actually
ran. If you skipped something, say so. A verification section that says "tested
locally" tells a reviewer nothing.

---

## 2. By change type

### Feature

- [ ] All universal criteria
- [ ] Behaviour covered by tests, including **failure paths**
- [ ] Authorisation checks a **permission**, not a role
- [ ] Queries scoped by `organisation_id`
- [ ] Input validated at the boundary; unknown properties rejected
- [ ] Errors follow the taxonomy; user-facing messages are actionable and leak nothing
- [ ] Structured logs with `requestId` and `tenantId`
- [ ] Metrics emitted for anything a dashboard or alert will need
- [ ] Loading, empty and error states designed (UI)
- [ ] Accessible: keyboard operable, `axe` clean, contrast verified in both themes (UI)
- [ ] Performance within budget; no N+1
- [ ] Documentation updated where behaviour changed

### Bug fix

- [ ] All universal criteria
- [ ] **A test that fails before the fix and passes after** — non-negotiable
- [ ] Root cause addressed, not the symptom
- [ ] The commit body explains the cause, not just the fix
- [ ] Considered: could this class of bug exist elsewhere?
- [ ] If it reached production: what gate missed it, and does that gate now catch it?

The last item is what stops the same bug recurring in a different file.

### Connector ([`connectors.md`](./connectors.md))

- [ ] Identifier added to `INTEGRATION_PROVIDERS`
- [ ] Implements the full `Connector` port
- [ ] `capabilities` accurately describes real behaviour
- [ ] **Passes the shared contract test suite**
- [ ] Provider-specific quirks tested (rate limits, pagination, partial data)
- [ ] `ProviderLimits` declared in configuration, not in code
- [ ] Tokens encrypted at rest; decrypted only inside the adapter
- [ ] Vendor failures mapped to the shared taxonomy — no vendor status leaks inward
- [ ] Incremental sync resumable; watermark overlap handles late-arriving data
- [ ] Idempotent writes
- [ ] Metrics: duration, items, quota, freshness, reauth count
- [ ] SLO defined and a runbook entry written
- [ ] Quirks documented in the provider matrix
- [ ] UI: connect, status, last sync, disconnect
- [ ] Fixtures recorded, not live — the suite runs offline

### AI feature ([`ai-architecture.md`](./ai-architecture.md), [`prompts.md`](./prompts.md))

- [ ] Prompt is a versioned template; no string in feature code
- [ ] Variables schema-validated
- [ ] Output schema defined and validated; repair bounded to 2 attempts
- [ ] Untrusted content delimited and labelled; injection test present
- [ ] **No write tools on any task that ingests untrusted content**
- [ ] Grounded — citations or `sourceRef` required
- [ ] Token cost measured; within the per-task cap
- [ ] Per-tenant budget respected before spending
- [ ] Streamed if user-facing; aborts on client disconnect
- [ ] Falls back across providers; degrades without breaking the platform
- [ ] `promptId`, `promptVersion`, `provider`, `model`, tokens and cost logged
- [ ] Eval suite run; no regression on the golden set

### Database change ([`database.md`](./database.md))

- [ ] Forward-only migration, one concern
- [ ] `organisation_id` present and leading its indexes
- [ ] `timestamptz`, `created_at`/`updated_at`
- [ ] Destructive changes follow expand/contract
- [ ] `CREATE INDEX CONCURRENTLY` on any populated table
- [ ] Backfill batched, resumable, throttled, run outside the deploy
- [ ] **Safe against the previous application version** (so rollback works)
- [ ] Tested against real Postgres in CI
- [ ] `EXPLAIN (ANALYZE, BUFFERS)` reviewed for new hot queries
- [ ] Rollback path stated in the PR

### Infrastructure / CI

- [ ] All universal criteria
- [ ] Declared in code; no console changes
- [ ] Secrets from the secret manager, never a manifest
- [ ] Rehearsed on staging
- [ ] Rollback path stated and tested
- [ ] Monitoring and alerting updated
- [ ] Cost impact considered

### Documentation

- [ ] Accurate against the code **as it is**, not as intended
- [ ] Consistent with the other documents in `docs/`; cross-references updated
- [ ] States what does **not** exist yet, so silence is not read as approval
- [ ] Examples are copy-pasteable and correct

---

## 3. Phase-level definition of done

A phase is complete when its own written exit criteria in
[`roadmap.md`](./roadmap.md) are met — **all of them**, including the ones that are
inconvenient.

| Criterion                                    | Why it is on the list                                                   |
| -------------------------------------------- | ----------------------------------------------------------------------- |
| Every exit criterion in the roadmap is met   | The criteria were written before the work, when judgement was unclouded |
| **CI is green on the default branch**        | Not "green locally". A pipeline that has never run is an assumption     |
| Deployed to staging and exercised            | Code that has not run outside a laptop is not done                      |
| Observability exists for what shipped        | An un-monitored feature cannot be supported                             |
| Runbook entry for anything that can page     | An alert without a runbook is handled badly at 3am                      |
| Documentation updated in the same PR         | Documentation in a follow-up PR does not happen                         |
| Known gaps recorded with an owner and a date | An undocumented gap is a bug nobody has found                           |

### Worked example — Phase 0

Assessed honestly, this is what the standard looks like in practice:

| Criterion                   | Outcome                                                   |
| --------------------------- | --------------------------------------------------------- |
| `pnpm verify` passes        | ✅ Exit 0, clean tree, zero warnings                      |
| All three apps start        | ✅ Verified by driving them, not by assuming              |
| CI green                    | ❌ **No remote — the pipeline has never executed**        |
| `git clone` → running stack | ⚠ Docker unavailable locally, so `infra:up` is unverified |

Two of four criteria were unmet, so Phase 0 was **not** complete despite every
file existing and every local gate passing. That is the intended strictness: the
criteria are the definition, not a guideline to be interpreted generously when the
work feels finished.

Two bugs were found _only_ because verification was performed rather than
assumed — an empty `dist/` from a shared `.tsbuildinfo`, and a `core.hooksPath`
misconfiguration that silently disabled every commit-time gate. Both would have
passed a "looks done" review.

---

## 4. What blocks a merge

| Blocker                                            | Negotiable?                          |
| -------------------------------------------------- | ------------------------------------ |
| CI red                                             | **No**                               |
| Missing test for a bug fix                         | **No**                               |
| `any`, `@ts-ignore`, or an unexplained suppression | **No**                               |
| A secret in the diff                               | **No**                               |
| Unscoped tenant query                              | **No**                               |
| Role check instead of a permission check           | **No**                               |
| Lowered coverage threshold without justification   | **No**                               |
| Write tool on a task ingesting untrusted content   | **No**                               |
| Missing documentation for changed behaviour        | Rarely, with a follow-up issue       |
| Missing metrics on a new connector                 | Rarely, with a follow-up issue       |
| Style preferences not covered by tooling           | **Not a blocker** — Prettier decides |

The last row matters as much as the others. Review time spent on formatting is
review time not spent on correctness, and the formatter has already decided.

---

## 5. Anti-patterns in "done"

| Claim                             | Why it is not done                                |
| --------------------------------- | ------------------------------------------------- |
| "It works on my machine"          | The machine is not the deployment target          |
| "Tests pass locally"              | CI runs a different OS and a clean install        |
| "I'll add tests in a follow-up"   | The follow-up does not happen                     |
| "It's just a config change"       | Configuration causes outages more often than code |
| "The types make it correct"       | Types prevent a class of bug, not all bugs        |
| "Coverage is at 100%"             | Coverage of assertion-free tests proves nothing   |
| "It's behind a flag so it's safe" | The flag path still needs testing                 |
| "The AI output looked good"       | Looked good on which inputs? Run the eval suite   |
| "CI is flaky, re-running"         | A flaky test is a defect, not an inconvenience    |

---

## 6. Author self-review

Before requesting review, read your own diff top to bottom. It catches a
surprising amount, and it respects the reviewer's time.

- [ ] Would I understand this in six months with no context?
- [ ] Is there anything here I would be embarrassed to explain?
- [ ] Did I leave debug logging, commented-out code, or a stray `console.log`?
- [ ] Are my comments explaining decisions, or narrating syntax?
- [ ] Did I test the path where the vendor fails, not just where it succeeds?
- [ ] If this is reverted tomorrow, does a test catch what breaks?
- [ ] Have I stated honestly what I did **not** verify?

That final question is the one that separates a trustworthy PR from a plausible
one.
