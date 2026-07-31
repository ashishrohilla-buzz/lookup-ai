# Testing Standards

**Status:** Authoritative · **Phase:** 1 · **Last reviewed:** 2026-07-31

Vitest 3 everywhere — one runner, no per-package dialects. Coverage is enforced,
and the gate has been **verified to fail** rather than assumed to work.

---

## 1. What we are actually defending against

Test strategy should follow the real failure modes, not a generic pyramid.

| Likely production failure           | Test type that catches it                |
| ----------------------------------- | ---------------------------------------- |
| A vendor changes a response shape   | Contract tests against recorded fixtures |
| A vendor rate-limits us             | Adapter tests for 429 + retry policy     |
| A cross-tenant query leaks data     | Adversarial integration tests            |
| A migration locks a table           | Migration tests against real Postgres    |
| A retried job double-writes to Jira | Idempotency tests                        |
| A prompt regresses after an edit    | Eval suite                               |
| A component is unusable by keyboard | Automated a11y + manual audit            |
| A refactor breaks a use case        | Unit tests around ports                  |

Notice how much of that list is **integration-shaped**. A test suite that is 95%
unit tests would miss most of it.

---

## 2. Shape of the suite

```mermaid
graph TB
    E2E["End-to-end — few<br/>critical user journeys"]
    INT["Integration — substantial<br/>real Postgres, real Redis, recorded vendors"]
    CONTRACT["Contract — one suite, all providers<br/>substitutability"]
    UNIT["Unit — many<br/>domain logic, mappers, policies"]
    E2E --- INT --- CONTRACT --- UNIT
```

| Type            | Runs against                                           | Speed                | Where                         |
| --------------- | ------------------------------------------------------ | -------------------- | ----------------------------- |
| **Unit**        | Nothing external. Pure functions, use cases with fakes | ms                   | Beside the source             |
| **Contract**    | A recorded vendor fixture                              | ms                   | Beside the adapter            |
| **Integration** | Real Postgres + Redis in Docker                        | s                    | `test/integration/`           |
| **E2E**         | The running stack in a browser                         | tens of s            | `test/e2e/`                   |
| **Eval**        | Live AI providers                                      | minutes, costs money | `test/eval/`, not on every PR |

---

## 3. Conventions

| Aspect                   | Rule                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| Location                 | Unit tests beside their subject: `constants.ts` → `constants.test.ts`                    |
| Naming                   | `it('rejects a refresh token that was already rotated')` — a sentence, not `it('works')` |
| Structure                | Arrange / Act / Assert, visually separated                                               |
| One behaviour per test   | A failing test name should tell you what broke                                           |
| No conditionals in tests | An `if` in a test means two tests                                                        |
| No shared mutable state  | Tests must pass in any order and in parallel                                             |
| Deterministic            | No real clocks, no real randomness, no real network                                      |
| Fast                     | A unit test that takes a second is an integration test                                   |

```ts
describe('RefreshTokenRotation', () => {
  it('revokes the whole family when an already-rotated token is presented', async () => {
    // Arrange
    const family = await givenRotatedTokenFamily();

    // Act
    const result = await rotate(family.original);

    // Assert
    expect(result.ok).toBe(false);
    expect(await sessions.findActive(family.userId)).toHaveLength(0);
  });
});
```

### Test behaviour, not implementation

```ts
// ✗ breaks when a private method is renamed; asserts nothing a user cares about
expect(service['buildQuery']).toHaveBeenCalledWith(expect.anything());

// ✓ asserts the observable outcome
const result = await syncSearchAnalytics.execute({ projectId, since });
expect(result.value.itemsProcessed).toBe(120);
```

---

## 4. Fakes over mocks

Because inner layers depend on **ports**, the natural test double is a real
in-memory implementation of the port — not a mock framework.

```ts
// A fake is a real implementation with a simple backing store. It is reusable,
// type-checked, and it fails to compile when the port changes — which a mock
// does not.
export class InMemoryPageRepository implements PageRepository {
  #pages = new Map<string, Page>();

  public async findByUrl(organisationId: OrganisationId, url: string): Promise<Page | null> {
    return (
      [...this.#pages.values()].find((p) => p.organisationId === organisationId && p.url === url) ??
      null
    );
  }
}
```

| Prefer                     | Over                    | Why                                                               |
| -------------------------- | ----------------------- | ----------------------------------------------------------------- |
| Fake implementing the port | `vi.mock()` of a module | Survives refactors; the compiler enforces the contract            |
| Recorded HTTP fixture      | Stubbed client method   | Exercises the real parsing and mapping code                       |
| Fake clock                 | `setTimeout` in a test  | Deterministic and instant                                         |
| Real Postgres              | SQLite or a mock        | Migrations, constraints and SQL dialect are the things under test |

Mocks are acceptable at genuine process boundaries and for asserting that a
side effect did _not_ happen.

---

## 5. Coverage

Enforced by Vitest thresholds per workspace, configured through
`vitest.shared.ts`.

| Rule                                                       | Reason                                                                                                                                                      |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Thresholds are set to what a package **actually achieves** | A threshold above current coverage gets lowered by whoever is unblocking CI, teaching everyone the gate is negotiable                                       |
| Thresholds only go up                                      | Lowering one is a reviewed decision with a reason in the commit message                                                                                     |
| `all: true`                                                | Measures **every** source file, not just imported ones. Without it, _deleting a test raises the percentage_ — the most misleading way to configure coverage |
| Type-only files and barrels excluded                       | They compile to nothing; including them drags thresholds down for no signal                                                                                 |
| `--passWithNoTests` is scaffolding                         | Allowed only where a workspace has no runtime logic yet. Remove it with the first real test, or deleting all tests leaves CI green                          |

Current state: `packages/shared` is gated at **100%** (19/19 statements). Other
workspaces have no runtime logic yet and carry no thresholds.

**Coverage is a floor, not a goal.** 100% coverage of code with no assertions
proves nothing. The gate exists to stop _regression_, not to certify quality.

> Verified, not assumed: adding one uncovered function drops coverage to 80%
> statements / 0% functions and **exits 1** — while all tests still pass. That is
> the case a naive gate misses.

---

## 6. Integration tests

Run against real infrastructure, because the things being tested _are_ the
infrastructure's behaviour.

| Aspect     | Approach                                                                     |
| ---------- | ---------------------------------------------------------------------------- |
| Database   | Real Postgres 17 (Compose locally, service container in CI)                  |
| Isolation  | A transaction per test, rolled back — or a template database cloned per test |
| Migrations | Applied from scratch in CI. This _is_ the migration test                     |
| Redis      | Real instance, flushed between tests                                         |
| Vendors    | Recorded fixtures — never live calls                                         |
| Fixtures   | Builders with sensible defaults, overridable per test                        |

```ts
// Builders keep tests readable and resilient: adding a required field to Page
// updates one function, not eighty tests.
const page = aPage({ url: 'https://example.com/pricing', statusCode: 404 });
```

### Mandatory adversarial tests

From [`security.md`](./security.md#9-tenant-isolation) — these must exist and
must fail on a leak:

```ts
it("cannot read another organisation's pages", async () => {
  const { pageId } = await givenPageIn(otherOrganisation);
  const result = await pages.findById(myOrganisation, pageId);
  expect(result).toBeNull(); // not "throws" — must be indistinguishable from absent
});
```

---

## 7. Connector tests

The largest source of production surprises, so the most prescribed.

Every provider passes the shared contract suite
([`connectors.md`](./connectors.md#8-contract-test-kit)) **plus** provider-specific
tests for its documented quirks.

Mandatory per adapter:

| Scenario                 | Assertion                                                   |
| ------------------------ | ----------------------------------------------------------- |
| 429 with `Retry-After`   | Maps to `RateLimitedError`; honours the header exactly      |
| 429 without the header   | Falls back to our backoff                                   |
| 401 / 403                | Maps to `ReauthorisationRequiredError`; **does not retry**  |
| 5xx                      | Retries with backoff, then dead-letters                     |
| Timeout                  | Aborts at the configured limit                              |
| Malformed payload        | Maps to `VendorContractError`, does not throw a parse error |
| Truncated / partial page | Handled, not crashed                                        |
| Cursor resume            | No duplicates, no gaps                                      |
| Partial batch            | Reports `partial` with per-item failures enumerated         |
| Credential logging       | No decrypted credential appears in captured logs            |

Fixtures are **recorded, never live**: the suite must run offline, and a live
Semrush call in CI spends real API units on every push.

---

## 8. Front-end tests

| Layer         | Tool                         | Covers                           |
| ------------- | ---------------------------- | -------------------------------- |
| Component     | Vitest + Testing Library     | Behaviour via accessible queries |
| Accessibility | `axe-core`                   | WCAG violations, in CI           |
| Visual        | Screenshot diffing (Phase 4) | Unintended visual change         |
| E2E           | Playwright (Phase 4)         | Critical journeys                |

Query by role and label, never by test id where an accessible query exists —
a test that finds a button by its accessible name simultaneously verifies it is
reachable by a screen reader.

```ts
// ✓ also proves the control is accessible
await user.click(screen.getByRole('button', { name: 'Connect GitHub' }));

// ✗ passes even if the control is invisible to assistive technology
await user.click(screen.getByTestId('connect-btn'));
```

E2E journeys are deliberately few: sign in, connect an integration, run an
analysis, approve a change. They are slow and the most flake-prone, so they cover
only paths whose breakage would be an incident.

---

## 9. AI and prompt tests

Detail in [`prompts.md`](./prompts.md#7-testing-prompts).

| Test                                      | Where                        | On every PR?                                           |
| ----------------------------------------- | ---------------------------- | ------------------------------------------------------ |
| Template renders / rejects bad variables  | Unit                         | Yes                                                    |
| Output schema validates fixture responses | Unit                         | Yes                                                    |
| **Injection resistance**                  | Unit, with a hostile fixture | Yes                                                    |
| Grounding — no invented URLs or figures   | Unit                         | Yes                                                    |
| Eval suite against live providers         | `test/eval/`                 | **No** — nightly and on prompt changes; it costs money |

---

## 10. Flake policy

A flaky test is worse than no test: it trains the team to re-run CI without
reading the failure.

1. A test that flakes is **quarantined within one day** — skipped with a linked
   issue, not left failing intermittently.
2. Retries are not a fix. `retry` is permitted only for E2E, and only with a
   recorded reason.
3. Most common causes, in order: real timers, unawaited promises, shared state,
   and animation timing.
4. A quarantined test is fixed or deleted within one sprint. A permanently
   skipped test is dead code.

---

## 11. Commands

| Command                                | Scope                          |
| -------------------------------------- | ------------------------------ |
| `pnpm test`                            | Every workspace, via Turborepo |
| `pnpm test:watch`                      | Watch mode                     |
| `pnpm --filter @lookup-ai/shared test` | One workspace, with coverage   |
| `pnpm verify`                          | The full CI pipeline locally   |

CI runs format → lint → typecheck → test → build → artefact assertion, on Node
20 and 22.

---

## 12. What does not need a test

Being explicit prevents ceremony:

- Generated code (`next-env.d.ts`, OpenAPI clients)
- Pure type definitions — the compiler is the test
- Barrel files
- Configuration objects with no logic
- Third-party library behaviour — test _your_ usage, not their code

And the inverse — always test:

- Every failure path in an adapter
- Every authorisation decision
- Every mapper (vendor shape → domain)
- Anything involving money, tokens, or a customer's live system
- Every bug you fix, with a test that fails before the fix
