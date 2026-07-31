# Coding Standards

**Status:** Authoritative · **Phase:** 1 · **Last reviewed:** 2026-07-31

Rules that rely on reviewer memory erode. Almost everything here is enforced by
the compiler or ESLint; where it cannot be, the rule says so explicitly and
becomes a review responsibility.

Names are in [`naming-conventions.md`](./naming-conventions.md). Formatting is
owned entirely by Prettier and is not discussed.

---

## 1. Enforcement matrix

The most useful table in this document: what is mechanical, what is human.

| Rule                                        | Enforced by                                                 | Failure mode it prevents                            |
| ------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------- |
| No `any`                                    | `@typescript-eslint/no-explicit-any` + `no-unsafe-*` family | Unvalidated vendor JSON reaching the database       |
| No direct `process.env`                     | `no-restricted-syntax`                                      | A missing credential discovered by a customer       |
| No unhandled promises                       | `no-floating-promises`, `no-misused-promises`               | Silent data loss in an integration                  |
| Undefined array/record access               | `noUncheckedIndexedAccess`                                  | `Cannot read properties of undefined` in production |
| No import cycles                            | `import/no-cycle`                                           | Layer violations, unpredictable module init         |
| No phantom dependencies                     | `import/no-extraneous-dependencies` + pnpm isolation        | Works locally, explodes in Docker                   |
| Deterministic import order                  | `import/order` (auto-fixable)                               | Review noise                                        |
| No dead code                                | `noUnusedLocals`, `noUnusedParameters`, `unused-imports`    | Accumulating cruft                                  |
| No stale suppressions                       | `reportUnusedDisableDirectives`                             | Rule coverage quietly eroding                       |
| Coverage does not regress                   | Vitest thresholds per workspace                             | A gate that only looks green                        |
| Build produces artefacts                    | CI artefact assertion                                       | A green build that emitted nothing                  |
| **Correct layer for a new file**            | **Review**                                                  | —                                                   |
| **Whether a port is the right abstraction** | **Review**                                                  | —                                                   |
| **Whether a comment explains _why_**        | **Review**                                                  | —                                                   |

---

## 2. TypeScript

### The strictness baseline

`tsconfig.base.json` is the single source of truth. Beyond `strict`:

| Flag                         | Why it is on                                                                                                                        |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `noUncheckedIndexedAccess`   | `arr[0]` is `T \| undefined`. Vendor arrays are frequently shorter than documented.                                                 |
| `exactOptionalPropertyTypes` | Distinguishes "key absent" from "key present, value `undefined`" — which matters when serialising to JSON or writing to a database. |
| `noImplicitOverride`         | A silently-overridden base member is invisible in review.                                                                           |
| `noImplicitReturns`          | A code path that forgets to return yields `undefined`.                                                                              |
| `noFallthroughCasesInSwitch` | The classic missing `break`.                                                                                                        |
| `isolatedModules`            | Guarantees every file transpiles standalone (SWC, esbuild, Turbopack).                                                              |

**Never relax a flag in the base config.** Relax it in the one workspace that
needs it, with a comment stating why. Today there is exactly one such
relaxation: `strictPropertyInitialization: false` in `apps/api`, because Nest
injects properties after construction.

### `unknown`, never `any`

```ts
// ✗ the shape is a guess and nothing checks it
const rows = (await response.json()) as any;
return rows.data.map((r) => r.clicks);

// ✓ parse at the boundary, then work with a real type
const payload: unknown = await response.json();
const report = parseSearchAnalyticsResponse(payload); // throws on shape change
return report.rows.map((row) => row.clicks);
```

If you genuinely cannot type something, `unknown` plus a type guard is the
answer. `any` disables every downstream check, which in an integration layer
means a parsing bug becomes a data-integrity bug.

### Type vs. interface

`interface` for object shapes (enforced by
`@typescript-eslint/consistent-type-definitions`); `type` for unions,
intersections, mapped and conditional types.

```ts
interface PageMetrics {
  readonly clicks: number;
  readonly impressions: number;
}

type SyncOutcome = 'succeeded' | 'partial' | 'failed';
```

### Inline type imports

`fixStyle: 'inline-type-imports'` is configured, so type imports sort naturally
with their source group:

```ts
import { type Metadata } from 'next'; // ✓ sorts with external imports
import type { Metadata } from 'next'; // ✗ becomes its own trailing group
```

### Derive types from data, do not restate them

```ts
export const INTEGRATION_PROVIDERS = ['wordpress', 'github' /* … */] as const;
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];
```

One source of truth. The runtime list and the type cannot drift, and adding a
provider makes the compiler point at every `switch` that has not handled it.

### Exhaustiveness

```ts
function assertNever(value: never): never {
  throw new Error(`Unhandled case: ${JSON.stringify(value)}`);
}

switch (provider) {
  case 'wordpress':
    return syncWordPress();
  // …
  default:
    return assertNever(provider); // compile error when a provider is added
}
```

### Avoid enums

TypeScript `enum` emits runtime code, behaves oddly with `isolatedModules`, and
is not a literal union. Use `as const` arrays (above) or plain string unions.

---

## 3. Immutability

`readonly` on every interface property and array unless mutation is the point.

```ts
interface SyncRequest {
  readonly provider: IntegrationProvider;
  readonly since: string;
  readonly pageUrls: readonly string[];
}
```

- Prefer returning new values to mutating arguments — `no-param-reassign` with
  `props: true` enforces this.
- Configuration is deeply readonly: it is a fact about the process, not state.
- `DeepReadonly<T>` from `@lookup-ai/shared` for nested structures.

---

## 4. Functions

| Rule                                        | Detail                                                         |
| ------------------------------------------- | -------------------------------------------------------------- |
| One job                                     | If you need "and" to describe it, split it                     |
| ≤ 3 positional parameters                   | Beyond that, take a single options object                      |
| Explicit return types on exported functions | `explicit-module-boundary-types`; keeps `.d.ts` output stable  |
| Options object for booleans                 | `fetch(url, { retry: true })`, never `fetch(url, true, false)` |
| Guard clauses over nesting                  | Return early; keep the happy path at one indent level          |
| ≤ ~50 lines                                 | A soft limit. Longer usually means several jobs                |

```ts
// ✓ guard clauses, single level of nesting
export async function refreshCredential(
  credential: IntegrationCredential,
): Promise<Result<IntegrationCredential>> {
  if (credential.encryptedRefreshToken === undefined) {
    return { ok: false, error: new NotRefreshableError(credential.provider) };
  }
  if (!isExpiringSoon(credential)) {
    return { ok: true, value: credential };
  }
  return performRefresh(credential);
}
```

---

## 5. Errors: values vs. exceptions

The single most consequential convention here. Full detail in
[`error-handling.md`](./error-handling.md).

| Situation                                                                              | Mechanism                   |
| -------------------------------------------------------------------------------------- | --------------------------- |
| **Expected** failure — rate limit, expired token, malformed vendor payload, validation | `Result<T, E>` return value |
| **Exceptional** failure — programmer error, corrupt state, unreachable branch          | `throw`                     |

```ts
// Expected: the caller must handle it, and the compiler makes sure they do.
async function fetchReport(): Promise<Result<Report, VendorError>> { … }

const result = await fetchReport();
if (!result.ok) {
  logger.warn('Report fetch failed', { provider, reason: result.error.code });
  return;
}
use(result.value);
```

Rationale: in a system whose job is calling nine flaky third-party APIs, vendor
failure is _normal control flow_. Modelling it as an exception means the type
system stops helping precisely where the bugs are.

Never swallow:

```ts
// ✗ the failure vanishes
try {
  await sync();
} catch {
  /* ignore */
}

// ✓ decide, and record the decision
try {
  await sync();
} catch (error) {
  // A vendor 5xx is retried by the queue; log and rethrow so the attempt counts.
  logger.error('Sync attempt failed', error, { provider, attempt });
  throw error;
}
```

---

## 6. Asynchrony

- `async`/`await` only. `.then()` is banned (`promise/prefer-await-to-then`).
- Every promise is awaited, returned, or explicitly `void`-ed. Enforced.
- Parallelise independent work; never serialise it accidentally:

```ts
// ✗ two round trips in sequence for no reason
const site = await loadSite(id);
const keywords = await loadKeywords(id);

// ✓ concurrent
const [site, keywords] = await Promise.all([loadSite(id), loadKeywords(id)]);
```

- Use `Promise.allSettled` when partial success is meaningful — which is usual
  for bulk connector operations, where one page failing must not lose the other 499.
- **Every** outbound call gets a timeout. A vendor that never responds must not
  hold a worker slot forever.

---

## 7. Dependency injection and ports

Inner layers declare an interface; infrastructure implements it; the module
decides which implementation is used.

```ts
// application/ports/search-console.port.ts  — no vendor types here
export interface SearchConsolePort {
  readonly fetchSearchAnalytics: (
    query: SearchAnalyticsQuery,
  ) => Promise<Result<SearchAnalyticsReport>>;
}

// application/use-cases/sync-search-analytics.use-case.ts
export class SyncSearchAnalyticsUseCase {
  public constructor(
    private readonly searchConsole: SearchConsolePort,
    private readonly pages: PageRepository,
    private readonly logger: Logger,
  ) {}
}
```

The use case is now testable with an in-memory fake and no network. That is the
payoff, and it is why constructor injection is mandatory for anything performing
I/O.

Method-signature style is `property` (`readonly fetch: (…) => …`) rather than
`method`, enforced by `method-signature-style`, because property signatures are
checked contravariantly and so catch more substitution errors.

---

## 8. Comments

Code says _what_. Comments say _why_.

```ts
// ✗ restates the code
// increment the retry counter
retries += 1;

// ✓ explains a decision a reader would otherwise reverse
// Semrush returns 429 without a Retry-After header, so we back off
// exponentially from 2s. Anything faster gets the API key rate-limited
// for the remainder of the hour.
retries += 1;
```

Required comments:

- A file header on every configuration file explaining non-obvious choices.
- A justification on every `eslint-disable` — the rule name alone is not enough.
- A note on any deliberate deviation from these standards.

Banned: commented-out code (that is what Git is for), `TODO` without an issue
reference, and comments that restate the signature.

---

## 9. Module boundaries

- Cross-package imports use the package name, never a relative path into another
  workspace.
- `index.ts` is a pure barrel — re-exports only, no logic.
- Export the minimum. An exported symbol is a contract.
- No cycles, including type-only ones (`import/no-cycle`).

---

## 10. Configuration access

```ts
// ✗ lint error everywhere except config and app bootstrap
const key = process.env.ANTHROPIC_API_KEY;

// ✓
import { config } from '@lookup-ai/config';
const key = config.ai.providers.anthropic?.apiKey;
```

Two documented exceptions:

1. **App bootstrap files** (`apps/*/src/main.ts`) — the process boundary, which
   must read a port before a config object can exist.
2. **`NEXT_PUBLIC_*` in the dashboard** — Next.js substitutes these literally at
   build time; routing them through a helper would ship `undefined` to the
   browser. The dashboard's ESLint config narrows the ban accordingly rather
   than disabling it.

---

## 11. React and front end

Summarised here, owned by [`ui-guidelines.md`](./ui-guidelines.md).

- Server Components by default; `'use client'` is opt-in and justified.
- Props are `readonly` and explicitly typed; no `any`, no unchecked spreading.
- Components consume **semantic** design tokens, never raw palette steps.
- Function declarations for named components (`function-component-definition`).
- Hooks rules are errors, not warnings — they are correctness rules.

---

## 12. SOLID, DRY, KISS, YAGNI — applied, not recited

| Principle                 | What it actually means here                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Single responsibility** | The one that pays off most: a connector that both fetches _and_ interprets cannot be tested without the network         |
| **Open/closed**           | Adding a provider adds a file; it does not edit the framework                                                           |
| **Liskov**                | Any `SearchConsolePort` implementation must be substitutable — which is what the connector contract test suite verifies |
| **Interface segregation** | Small ports. A connector that cannot write does not implement a write method                                            |
| **Dependency inversion**  | Why `Logger` and `AuthenticationService` are interfaces in `packages/`, not classes                                     |
| **DRY**                   | Applies to _knowledge_, not characters. Two similar validation rules that change for different reasons stay separate    |
| **KISS / YAGNI**          | Build for the phase you are in. A cache for a feature with no users is maintenance cost, not optimisation               |

**The most common DRY mistake in this codebase's future:** extracting a shared
"connector helper" that nine providers must all bend to fit. Duplication across
adapters is often correct — they are genuinely different systems. Extract only
when the _knowledge_ is the same, not when the code merely looks similar.

---

## 13. Deliberate deviations on record

| Deviation                              | Where                  | Why                                                                                                              |
| -------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `strictPropertyInitialization: false`  | `apps/api`             | Nest injects after construction                                                                                  |
| `import/order` disabled for one line   | `apps/api/src/main.ts` | `reflect-metadata` must be imported first or DI breaks                                                           |
| `security/detect-object-injection` off | Repo-wide              | Fires on virtually every legitimate `obj[key]`; `noUncheckedIndexedAccess` already forces the check that matters |
| `strict-boolean-expressions` off       | Repo-wide              | Too noisy in React render paths                                                                                  |
| `import/no-unresolved` off             | TS files               | TypeScript resolves modules authoritatively, including `exports` maps; duplicating it adds false positives       |

Anything added to this table needs a reviewer's agreement and a reason.
