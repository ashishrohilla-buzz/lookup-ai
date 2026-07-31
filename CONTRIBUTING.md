# Contributing to Lookup AI

Thanks for working on this. This document is the long form of the
[contribution guide in the README](./README.md#contribution-guide): what the
standards are, and — more usefully — _why_ they exist, so you can apply judgement
when a rule and a real situation disagree.

---

## 1. Before you start

```bash
corepack enable && corepack install
pnpm install
pnpm env:init && pnpm env:check
pnpm infra:up
pnpm verify
```

If `pnpm verify` is not green on a fresh clone, that is a bug in the repository,
not in your machine. Please report it rather than working around it.

---

## 2. Branches

Branch from `develop`. `main` is release-only and protected.

| Prefix      | Use for                                   |
| ----------- | ----------------------------------------- |
| `feat/`     | New capability                            |
| `fix/`      | Bug fix                                   |
| `refactor/` | Behaviour-preserving restructuring        |
| `perf/`     | Performance work                          |
| `docs/`     | Documentation only                        |
| `test/`     | Tests only                                |
| `build/`    | Dependencies, Docker, build configuration |
| `ci/`       | Pipeline changes                          |
| `chore/`    | Repository housekeeping                   |

Keep branches short-lived. A branch that lives for two weeks is a merge conflict
with extra steps.

---

## 3. Commits

[Conventional Commits](https://www.conventionalcommits.org/), enforced by
commitlint in the `commit-msg` hook and again in CI.

```
type(scope): subject

[optional body — the WHY, wrapped at 100 columns]

[optional footer — BREAKING CHANGE:, Closes #123]
```

**Rules that will reject your commit:** unknown type; scope not kebab-case;
subject capitalised, empty, or ending in a full stop; header over 100 characters;
missing blank line before the body.

Good:

```
feat(connectors/gsc): add search-analytics query builder
fix(api): reject refresh tokens that were already rotated
build(deps): bump next from 15.3.1 to 15.3.2
```

Not good:

```
Update stuff                      # no type, no scope, says nothing
feat: Added the thing.            # past tense, capitalised, trailing full stop
fix: fix bug                      # which bug?
```

Write the body when the change is not self-evident. A reviewer six months from
now needs the reason, not a restatement of the diff.

---

## 4. Code standards

These are enforced by the compiler and ESLint, so they are not matters of taste.
Each one exists because of a specific failure mode.

### No `any`

`no-explicit-any` and the `no-unsafe-*` family are errors. In an integration
platform, `any` means unvalidated vendor JSON flowing into the database. Use
`unknown` and narrow it, or define the type.

```ts
// ✗ the shape is a guess, and nothing checks it
const rows = (await response.json()) as any;

// ✓ parse at the boundary, then work with a real type
const payload: unknown = await response.json();
const rows = parseSearchAnalyticsResponse(payload); // throws on a shape change
```

### No direct `process.env`

Enforced by `no-restricted-syntax`. Unvalidated configuration is undocumented,
untyped and discovered in production. Read it from `@lookup-ai/config`.

Two documented exceptions: application bootstrap files (`apps/*/src/main.ts`),
and `NEXT_PUBLIC_*` in the dashboard — Next.js substitutes those literally at
build time, so indirection would ship `undefined` to the browser.

### No hard-coded secrets

Add the variable to [`.env.example`](./.env.example) **with a comment**, then
read it through config. `pnpm env:check` fails if the template contains something
that looks like a real credential.

If you ever commit a live secret: rotate it first, then remove it from history.
Rotation is the fix; deleting the commit is housekeeping.

### Dependencies point inwards

```
domain  ←  application  ←  infrastructure
                        ←  presentation
```

`packages/shared` imports nothing. Domain code imports no framework and no vendor
SDK. If a use case needs to talk to WordPress, it depends on a port (an
interface) that an infrastructure adapter implements. `import/no-cycle` catches
the mechanical violations; reviewers catch the rest.

### SOLID, DRY, KISS, YAGNI — applied, not recited

- **Single responsibility** is the one that pays off most here: a connector that
  both fetches and interprets data cannot be tested without the network.
- **Dependency inversion** is why `Logger` and `AuthenticationService` are
  interfaces in `packages/`, not classes.
- **DRY** applies to _knowledge_, not to characters. Two similar-looking
  validation rules that change for different reasons should stay separate.
- **KISS / YAGNI**: build for the phase you are in. A caching layer for a feature
  with no users is a maintenance cost, not an optimisation. Phase 0 has no
  business logic for exactly this reason.

### Comments explain _why_

The code already says what it does.

```ts
// ✗ restates the code
// increment the retry counter
retries += 1;

// ✓ explains a decision a reader would otherwise reverse
// Semrush returns 429 without a Retry-After header, so we back off
// exponentially from 2s; anything faster gets the API key rate-limited
// for the rest of the hour.
retries += 1;
```

---

## 5. Testing

- **Vitest everywhere.** Same runner in every workspace — no per-package dialects.
  Shared conventions live in `vitest.shared.ts`; each workspace supplies only its
  own coverage thresholds.
- **Coverage is enforced, and thresholds only go up.** A workspace with tests
  declares thresholds in its `vitest.config.ts` and CI fails below them. Set them
  to what the package _actually_ achieves, never to an aspirational number — a
  threshold above current coverage gets lowered by whoever is unblocking CI,
  which teaches everyone the gate is negotiable. Lower a threshold only as a
  reviewed decision, with the reason in the commit message.
- **`--passWithNoTests` is temporary scaffolding, not a policy.** It remains only
  in workspaces that genuinely have no runtime logic yet. The moment a workspace
  gains its first real test, remove the flag and add thresholds — otherwise
  deleting every test in that package leaves CI green.
- **Coverage measures all source, not just imported files** (`all: true`).
  Without that, deleting a test _raises_ the coverage percentage, which is the
  most misleading way a coverage gate can be configured.
- **Test behaviour, not implementation.** A test that breaks when you rename a
  private method is a liability.
- **Name tests as sentences.** `it('rejects a refresh token that was already
rotated')`, not `it('works')`.
- **Test the failure paths.** For connectors, that means rate limits, expired
  tokens, partial responses and malformed payloads — which is where the real bugs
  live.
- **No network in unit tests.** Vendor calls sit behind ports; fake the port.

Run them:

```bash
pnpm test                              # everything
pnpm --filter @lookup-ai/shared test   # one workspace
pnpm test:watch                        # while working
```

---

## 6. Pull requests

1. Rebase onto the current `develop` — merge commits from `develop` into your
   branch make the history hard to read.
2. Run `pnpm verify`.
3. Fill in the [template](./.github/pull_request_template.md). The section that
   matters most is **how it was verified**: say what you actually ran, and say
   plainly if you skipped something.
4. Keep it small. Separate the mechanical change from the behavioural one.
5. All CI checks must pass. Do not merge a red build with an explanation; fix it
   or revert.

### What reviewers look for

- Does it do what the description says, and only that?
- Is the failure path handled, or only the happy path?
- Is there a test that would fail if the change were reverted?
- Any `any`, leaked secret, or dependency pointing the wrong way?
- Do the comments explain decisions rather than describe syntax?
- Would an on-call engineer understand this at 3am?

---

## 7. Reporting problems

- **Bugs:** open an issue with the reproduction, the expected and actual
  behaviour, and your environment (OS, Node, pnpm).
- **Security vulnerabilities:** **do not open a public issue.** Email the
  maintainers privately so a fix can ship before disclosure.
- **Something in this document is wrong or unclear:** that is a bug too. Open a
  `docs/` pull request.

---

By contributing you agree that your contributions are licensed under the
[MIT License](./LICENSE).
