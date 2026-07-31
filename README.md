<div align="center">

# Lookup AI

**An AI-powered SEO and digital-intelligence platform.**

[![CI](https://github.com/your-org/lookup-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/your-org/lookup-ai/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6.svg)](./tsconfig.base.json)
[![pnpm](https://img.shields.io/badge/pnpm-workspaces-F69220.svg)](./pnpm-workspace.yaml)
[![Turborepo](https://img.shields.io/badge/Turborepo-2.x-EF4444.svg)](./turbo.json)

</div>

> [!IMPORTANT]
> **This repository is at Phase 1 — Architecture & Standards.**
> Phase 0 delivered the structure, configuration, tooling and quality gates.
> Phase 1 Part A has now defined the engineering standards
> ([`docs/`](./docs/README.md)). There is still **no business logic**: no API
> endpoints, no authentication, no connectors and no dashboard screens. That is the
> deliverable, not an omission — see [`docs/roadmap.md`](./docs/roadmap.md) for
> what each phase adds.

---

## Table of contents

1. [Project overview](#project-overview)
2. [Vision](#vision)
3. [Features](#features)
4. [Architecture overview](#architecture-overview)
5. [Folder structure](#folder-structure)
6. [Tech stack](#tech-stack)
7. [Installation](#installation)
8. [Running locally](#running-locally)
9. [Development workflow](#development-workflow)
10. [Scripts](#scripts)
11. [Security](#security)
12. [Contribution guide](#contribution-guide)
13. [Roadmap](#roadmap)
14. [License](#license)

---

## Project overview

Lookup AI unifies the data an organisation already has — its content, its
analytics, its search performance and its engineering backlog — and applies
large language models to turn that data into decisions and shipped work.

Today, answering a question like _"which pages lost traffic last month, why, and
what should we change?"_ means opening six tools, exporting four CSVs and
reconciling them by hand. Lookup AI collapses that into a single system that:

- **Connects** to the systems of record (CMS, analytics, search consoles, SEO
  vendors, issue trackers, calendars).
- **Correlates** their data on a shared model of sites, pages and keywords.
- **Reasons** over the result with an AI layer that is provider-agnostic.
- **Acts** by drafting content, opening pull requests and filing tickets — with a
  human approving every change.

### Planned integrations

| Domain             | Systems                                     |
| ------------------ | ------------------------------------------- |
| Content            | WordPress                                   |
| Engineering        | GitHub, Jira                                |
| Analytics          | Google Analytics 4, Microsoft Clarity       |
| Search performance | Google Search Console, Semrush              |
| Scheduling         | Google Calendar, Microsoft Outlook Calendar |
| AI providers       | Anthropic Claude, OpenAI, Google Gemini     |

None of these exist yet. What Phase 0 delivers is the structure that makes each
of them a _contained, uniform_ addition rather than a special case — see
[`packages/auth/src/index.ts`](./packages/auth/src/index.ts) for the single
credential shape every connector will use, and
[`packages/shared/src/constants.ts`](./packages/shared/src/constants.ts) for the
provider registry that keeps them exhaustively type-checked.

---

## Vision

> Make an organisation's own data legible, and make acting on it a single step.

Four principles drive the technical decisions in this repository:

1. **Insight is worthless without action.** Every analysis must terminate in
   something a human can approve — a draft, a pull request, a ticket. This is why
   there is a `worker` app from day one: real actions are slow and must not run
   inside a request.
2. **The model is a dependency, not the product.** Providers change monthly.
   The AI layer sits behind a port (`AiProvider` in
   [`packages/shared`](./packages/shared/src/types.ts)) so a vendor swap never
   reaches a use case.
3. **A connector must be boring to add.** One credential shape, one sync
   contract, one rate-limit strategy. Nine integrations must not mean nine
   architectures.
4. **Trust is the feature.** The platform holds credentials to a customer's
   analytics and source code. Tokens are encrypted at rest, secrets never enter a
   log line, and authorisation is checked as permissions rather than roles —
   enforced by the type system, not by convention.

---

## Features

> [!NOTE]
> **Honest status.** The left column is what exists and is verified in this
> repository **today**. The right column is planned and **does not exist yet** —
> do not assume any of it. Phase 0 is deliberately a foundation with no business
> logic.

### Shipped in Phase 0 — the engineering foundation

| Capability                                 | Verified state                                                                                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| **pnpm + Turborepo monorepo**              | 8 workspaces, task-graph ordering, content-addressed caching                                                                         |
| **Three runnable app shells**              | Dashboard boots and renders; API boots and 404s every route by design; worker idles and shuts down cleanly on `SIGTERM`              |
| **Strict TypeScript baseline**             | `strict` plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noUnusedLocals`/`Parameters`          |
| **Type-aware linting**                     | `no-explicit-any` and the whole `no-unsafe-*` family as errors; import ordering; promise-safety rules; zero `any` in authored source |
| **Architectural guardrails as lint rules** | Reading `process.env` outside `@lookup-ai/config` is a build failure; `import/no-cycle` blocks inward-pointing dependency violations |
| **Enforced formatting**                    | Prettier is the sole authority; ESLint's stylistic rules are disabled so the two never disagree                                      |
| **Commit-time quality gates**              | Husky + lint-staged (staged files only) + commitlint; repo-wide typecheck and tests on push                                          |
| **Coverage-enforced test harness**         | Vitest with the v8 provider and per-workspace thresholds; `packages/shared` is gated at 100%                                         |
| **CI pipeline**                            | Format, lint, typecheck, test, build, build-artefact assertion, dependency audit, Compose smoke test, on Node 20 and 22              |
| **Security scanning**                      | CodeQL, secret scanning over full history, PR dependency review with licence denial, weekly scheduled audit                          |
| **Local infrastructure**                   | PostgreSQL 17 + Redis 7.4 via Compose, health-checked, named volumes, loopback-only binding                                          |
| **Design tokens**                          | Tailwind v4 CSS-first theme, light and dark, WCAG AA contrast verified by measurement                                                |
| **Documented contracts**                   | Logging port, configuration shape, identity/permission model, and the connector credential shape every integration will share        |

### Not built yet — planned by phase

| Capability                                                                              | Phase   |
| --------------------------------------------------------------------------------------- | ------- |
| Validated runtime configuration, structured logging, health endpoints                   | 1       |
| Authentication, refresh-token rotation, permission-based authorisation                  | 2       |
| Database schema, migrations, tenant scoping                                             | 3       |
| Authenticated dashboard shell and component library                                     | 4       |
| Job queue, retries, scheduling, idempotency                                             | 5       |
| Connector framework (OAuth, token refresh, rate limiting, incremental sync)             | 6       |
| Google Search Console + GA4 · WordPress · GitHub · Jira · Semrush · Clarity · Calendars | 7, 9–13 |
| AI orchestration across Claude / OpenAI / Gemini                                        | 8       |
| Technical SEO audit engine, content intelligence, reporting, automation                 | 14–17   |
| Tracing, SLOs, deployment, multi-tenancy hardening, billing                             | 18–20   |

---

## Architecture overview

### System view

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                              CLIENT (browser)                                │
│                        Next.js App Router · React 19                         │
└────────────────────────────────────┬─────────────────────────────────────────┘
                                     │ HTTPS / JSON
┌────────────────────────────────────▼─────────────────────────────────────────┐
│                             apps/api  (NestJS)                               │
│                                                                              │
│   presentation ──▶ application ──▶ domain ◀── infrastructure                 │
│   controllers      use cases       entities    adapters (DB, vendor APIs)     │
│   guards, DTOs     ports           rules       repositories, AI clients       │
└──────┬───────────────────────────────────────────────────────┬───────────────┘
       │ enqueue                                               │
┌──────▼──────────────┐                            ┌───────────▼──────────────┐
│  apps/worker        │                            │  External systems        │
│  queue consumers    │───────────────────────────▶│  WordPress · GitHub      │
│  scheduled syncs    │                            │  Jira · GA4 · GSC        │
│  AI pipelines       │                            │  Clarity · Semrush       │
└──────┬──────────────┘                            │  Calendars · LLM APIs    │
       │                                           └──────────────────────────┘
┌──────▼───────────────────────────┐   ┌──────────────────────────────────────┐
│  PostgreSQL                      │   │  Redis                               │
│  projects, pages, metrics, audit │   │  cache · rate limits · job queue     │
└──────────────────────────────────┘   └──────────────────────────────────────┘
```

### Dependency rule

The whole design reduces to one rule: **dependencies point inwards, never
outwards.**

```
        packages/ui ──────┐
                          ├──▶ packages/shared  ◀── (imports nothing)
  apps/dashboard ─────────┤
  apps/api ───────────────┤──▶ packages/config  (the only reader of the environment)
  apps/worker ────────────┤──▶ packages/logger  (a port; the adapter is injected)
                          └──▶ packages/auth    (identity & permission contracts)
```

`packages/shared` has zero dependencies — no Node built-ins, no React, no NestJS.
If a helper there ever needs one, it belongs somewhere else. This is what keeps
domain logic testable without booting a framework, a database or a browser.

### Decisions worth knowing up front

| Decision                                      | Why                                                                                                                                           |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo (pnpm workspaces + Turborepo)        | The dashboard, API and worker share types, config and validation. Separate repos would mean versioned duplication and constant drift.         |
| A separate `worker` process from day one      | Third-party syncs and LLM calls take seconds to minutes. Running them in-request couples user latency to vendor latency and prevents scaling. |
| Configuration only via `@lookup-ai/config`    | Unvalidated `process.env` access is how a missing credential becomes a customer-facing outage. A lint rule makes the boundary real.           |
| Logging behind an interface                   | Logging touches every layer; a concrete logger there is a dependency the domain can never shed.                                               |
| Compiled internal packages, just-in-time `ui` | Node apps consume `dist/` (so NestJS needs no bundler); the UI package ships source so Tailwind can see its classes and directives survive.   |
| Postgres + Redis, nothing else                | Two datastores cover relational truth and ephemeral state. Adding a third store is a decision that must be justified, not a default.          |
| Strict TypeScript with no escape hatches      | `any` in an integration layer means unvalidated vendor JSON reaching the database. `noUncheckedIndexedAccess` catches the rest.               |

Longer form: [`docs/architecture.md`](./docs/architecture.md).

### Engineering standards

Twenty authoritative documents cover how this platform is built. Index and reading
paths: **[`docs/README.md`](./docs/README.md)**.

| Area        | Documents                                                                                                                                                                                                                                                                              |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Foundations | [architecture](./docs/architecture.md) · [coding standards](./docs/coding-standards.md) · [naming conventions](./docs/naming-conventions.md)                                                                                                                                           |
| Building    | [API](./docs/api-guidelines.md) · [errors](./docs/error-handling.md) · [database](./docs/database.md) · [connectors](./docs/connectors.md) · [AI](./docs/ai-architecture.md) · [prompts](./docs/prompts.md) · [UI](./docs/ui-guidelines.md) · [accessibility](./docs/accessibility.md) |
| Operating   | [security](./docs/security.md) · [authentication](./docs/authentication.md) · [logging](./docs/logging.md) · [monitoring](./docs/monitoring.md) · [performance](./docs/performance.md) · [deployment](./docs/deployment.md)                                                            |
| Working     | [testing](./docs/testing.md) · [branching](./docs/branching-strategy.md) · [definition of done](./docs/definition-of-done.md)                                                                                                                                                          |

Most of what they specify is **not yet implemented** — each document states which
phase delivers it, so a specification is never mistaken for a description.

---

## Folder structure

```
lookup-ai/
├── .github/
│   ├── workflows/ci.yml        Lint, typecheck, test, build, audit, infra smoke test
│   ├── dependabot.yml          Grouped weekly dependency updates
│   └── pull_request_template.md
├── .husky/                     Git hooks (pre-commit, commit-msg, pre-push)
├── .vscode/                    Shared editor standards — committed on purpose
│   ├── settings.json           Format on save, ESLint autofix, workspace TS SDK
│   ├── extensions.json         Recommended (and unwanted) extensions
│   └── launch.json             Debug configurations for every app
├── apps/
│   ├── dashboard/              Next.js 15 App Router front end   (placeholder shell)
│   ├── api/                    NestJS 11 HTTP API                (bootstrap, no routes)
│   └── worker/                 Background jobs & queue consumers (bootstrap, no jobs)
├── packages/
│   ├── auth/                   Identity, roles, permissions, credential contracts
│   ├── config/                 Typed configuration contract — the only env reader
│   ├── logger/                 Structured logging port + redaction policy
│   ├── shared/                 Zero-dependency types, constants, pure utilities
│   └── ui/                     Shared React component library (Tailwind v4)
├── docs/
│   ├── roadmap.md              Phase 0 → Phase 20, with milestones
│   └── architecture.md         Layering, boundaries and the rules that enforce them
├── scripts/                    Repo automation (dependency-free .mjs)
├── docker-compose.yml          Local PostgreSQL + Redis, health-checked
├── turbo.json                  Task graph, caching and dependency ordering
├── tsconfig.base.json          Single source of truth for compiler strictness
├── .eslintrc.cjs               Lint rules, incl. the architectural guardrails
├── .prettierrc                 Formatting (single quotes, 100 cols, trailing commas)
├── .env.example                Every configuration variable, documented
└── package.json                Workspace root and script entry points
```

---

## Tech stack

| Layer               | Choice                            | Notes                                                                  |
| ------------------- | --------------------------------- | ---------------------------------------------------------------------- |
| Language            | TypeScript 5.8 (strict)           | `strict` plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` |
| Monorepo            | pnpm 10 workspaces + catalogs     | Isolated `node_modules`; one place for shared dependency versions      |
| Build orchestration | Turborepo 2                       | Task graph, content-addressed caching, correct dependency ordering     |
| Front end           | Next.js 15 (App Router), React 19 | Server Components by default; `output: 'standalone'` for containers    |
| Styling             | Tailwind CSS v4                   | CSS-first config via `@theme`; semantic tokens, no hard-coded colour   |
| API                 | NestJS 11                         | DI and module boundaries that map cleanly onto Clean Architecture      |
| Worker              | Node 22 + tsx                     | Separate process; graceful shutdown contract from day one              |
| Database            | PostgreSQL 17                     | Relational source of truth                                             |
| Cache / queue       | Redis 7.4                         | Cache, rate limiting, background job queue                             |
| Testing             | Vitest 3                          | Same runner everywhere; no per-workspace test dialects                 |
| Linting             | ESLint 8 + typescript-eslint 7    | Type-aware rules, import ordering, security, promise safety            |
| Formatting          | Prettier 3                        | Single source of formatting truth; ESLint never fights it              |
| Git hygiene         | Husky 9, lint-staged, commitlint  | Conventional Commits, enforced locally and in CI                       |
| CI                  | GitHub Actions                    | Cached pnpm store and Turbo cache; matrix over Node 20 and 22          |
| Local infra         | Docker Compose                    | Health checks, named volumes, restart policy                           |

---

## Installation

### Prerequisites

| Requirement      | Version                      | Check                    |
| ---------------- | ---------------------------- | ------------------------ |
| Node.js          | ≥ 20.11 (22 LTS recommended) | `node -v`                |
| pnpm             | ≥ 10                         | `pnpm -v`                |
| Docker + Compose | v2                           | `docker compose version` |
| Git              | ≥ 2.40                       | `git --version`          |

`engine-strict=true` is set in [`.npmrc`](./.npmrc), so an unsupported Node
version fails the install immediately rather than producing a confusing runtime
error later.

### Steps

```bash
# 1. Clone
git clone https://github.com/your-org/lookup-ai.git
cd lookup-ai

# 2. Use the pinned Node version (optional but recommended)
nvm use            # reads .nvmrc

# 3. Enable pnpm via Corepack — installs the exact version pinned in
#    package.json#packageManager, so nobody has to match it by hand
corepack enable
corepack install

# 4. Install dependencies (also installs Git hooks via `prepare`)
pnpm install

# 5. Create your local environment file and fill in the blanks
pnpm env:init
pnpm env:check     # verifies .env against .env.example

# 6. Start PostgreSQL and Redis
pnpm infra:up

# 7. Confirm the foundation is healthy
pnpm verify        # format + lint + typecheck + test + build
```

> [!NOTE]
> On a fresh clone the lockfile must exist for CI's `--frozen-lockfile` install
> to succeed. If you are the first person to run `pnpm install`, commit the
> generated `pnpm-lock.yaml` along with your change.

---

## Running locally

```bash
pnpm infra:up      # PostgreSQL on 127.0.0.1:5432, Redis on 127.0.0.1:6379
pnpm dev           # every app, in parallel, with hot reload
```

| App       | URL / behaviour       | Phase 0 state                                 |
| --------- | --------------------- | --------------------------------------------- |
| Dashboard | http://localhost:3000 | Renders a placeholder page proving the wiring |
| API       | http://localhost:4000 | Boots and logs; **every route returns 404**   |
| Worker    | no port               | Idles, then shuts down cleanly on `Ctrl-C`    |

Run a single app instead of all three:

```bash
pnpm --filter @lookup-ai/dashboard dev
pnpm --filter @lookup-ai/api dev
pnpm --filter @lookup-ai/worker dev
```

Managing local infrastructure:

```bash
pnpm infra:logs    # follow container logs
pnpm infra:down    # stop containers, KEEP data
pnpm infra:reset   # stop containers and DELETE all data
```

---

## Development workflow

### Day-to-day loop

```bash
git switch -c feat/short-description   # never commit to main
pnpm dev                               # work
pnpm verify                            # before you push
git commit -m "feat(api): add ..."     # Conventional Commits, enforced
git push
```

### What runs, and when

| Stage        | Checks                                                        | Enforced by                      |
| ------------ | ------------------------------------------------------------- | -------------------------------- |
| As you type  | ESLint diagnostics, TypeScript errors                         | VS Code + workspace TS SDK       |
| On save      | Prettier format, ESLint autofix, unused-import removal        | `.vscode/settings.json`          |
| `git commit` | ESLint + Prettier on **staged files only** (fast)             | Husky `pre-commit` + lint-staged |
| `git commit` | Commit message format                                         | Husky `commit-msg` + commitlint  |
| `git push`   | Repo-wide typecheck and tests                                 | Husky `pre-push`                 |
| Pull request | Format, lint, typecheck, test, build, audit, infra smoke test | GitHub Actions                   |

The gates deliberately get slower and broader the closer you get to `main`. If a
hook ever becomes slow enough that people reach for `--no-verify`, that is a bug
in the hook — raise it rather than working around it.

### Non-negotiable standards

These are enforced mechanically, not by review etiquette:

- **No `any`.** `@typescript-eslint/no-explicit-any` plus the `no-unsafe-*`
  family are errors. Use `unknown` and narrow it.
- **No direct `process.env`.** Configuration flows through
  `@lookup-ai/config`; the dashboard may read `NEXT_PUBLIC_*` only, because Next
  inlines those at build time.
- **No hard-coded secrets.** New variables are added to `.env.example` first;
  `pnpm env:check` fails CI if the template drifts, and it also refuses
  real-looking credentials committed into the template.
- **No unused code.** `noUnusedLocals`, `noUnusedParameters` and
  `unused-imports` are errors, and stale `eslint-disable` comments fail too.
- **Deterministic import order.** Enforced and auto-fixable, so import blocks
  never generate review noise.
- **Dependencies point inwards.** `import/no-cycle` catches the mechanical part;
  reviewers own the rest.

### Adding a workspace

1. Create `apps/<name>/` or `packages/<name>/` — the globs in
   [`pnpm-workspace.yaml`](./pnpm-workspace.yaml) pick it up automatically.
2. Add a `package.json` named `@lookup-ai/<name>`, using `catalog:` for shared
   tooling versions.
3. Add a `tsconfig.json` extending `../../tsconfig.base.json`.
4. Provide the standard scripts: `build`, `lint`, `lint:fix`, `typecheck`,
   `test`, `clean` — Turborepo's task graph assumes they exist.
5. Depend on internal packages with `"workspace:*"`.
6. Run `pnpm install` to link it, then `pnpm verify`.

---

## Scripts

Run from the repository root. Everything fans out through Turborepo, so results
are cached and only affected workspaces re-run.

| Script              | What it does                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------- |
| `pnpm dev`          | Starts every app in watch mode, after building internal packages once.                        |
| `pnpm build`        | Production build of every workspace, in dependency order.                                     |
| `pnpm lint`         | ESLint across all workspaces. Warnings fail (`--max-warnings=0`).                             |
| `pnpm lint:fix`     | Same, applying every auto-fixable rule.                                                       |
| `pnpm format`       | Formats the whole repository with Prettier.                                                   |
| `pnpm format:check` | Verifies formatting without writing. This is what CI runs.                                    |
| `pnpm test`         | Vitest across all workspaces.                                                                 |
| `pnpm test:watch`   | Vitest in watch mode.                                                                         |
| `pnpm typecheck`    | `tsc --noEmit` across all workspaces.                                                         |
| `pnpm verify`       | Format, lint, typecheck, test, build — mirrors the CI pipeline exactly.                       |
| `pnpm clean`        | Removes build output and caches. `node scripts/clean.mjs --deep` also removes `node_modules`. |
| `pnpm env:init`     | Creates `.env` from `.env.example`.                                                           |
| `pnpm env:check`    | Validates the template and reports drift against your `.env`.                                 |
| `pnpm infra:up`     | Starts PostgreSQL and Redis in the background.                                                |
| `pnpm infra:down`   | Stops them, preserving data.                                                                  |
| `pnpm infra:reset`  | Stops them and deletes all data.                                                              |
| `pnpm infra:logs`   | Follows container logs.                                                                       |

Target a single workspace with `--filter`:

```bash
pnpm --filter @lookup-ai/api test
pnpm --filter @lookup-ai/ui lint
pnpm --filter "@lookup-ai/*" typecheck
```

---

## Security

Full policy, response targets and scope: [`SECURITY.md`](./SECURITY.md).

**Never report a vulnerability as a public issue.** Use GitHub private
vulnerability reporting, or the address in `SECURITY.md`.

What is enforced today, mechanically rather than by convention:

| Control                               | Enforcement                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------- |
| No secrets in the repository          | `.env` git-ignored; `pnpm env:check` rejects credential-shaped values in the template |
| No unvalidated configuration          | ESLint bans `process.env` outside `@lookup-ai/config`                                 |
| No `any` from vendor payloads         | `no-explicit-any` + `no-unsafe-*` as errors                                           |
| No phantom dependencies               | pnpm isolation + `import/no-extraneous-dependencies`                                  |
| No vulnerable production dependencies | CI audit gate blocks on high severity                                                 |
| No committed secrets                  | Secret scanning over full history in CI                                               |
| No new vulnerable/copyleft dependency | PR dependency review                                                                  |
| No framework fingerprinting           | `x-powered-by` disabled on API and dashboard                                          |

Two risks are **knowingly accepted** and documented rather than hidden: ESLint
8.57.1 is end-of-life, and one high-severity dev-tree advisory
(`brace-expansion`) has no version that its consumer can use. Both are resolved
by the ESLint 9 migration in Phase 2. Rationale is recorded in `package.json`
under `pnpm.//accepted-risk` and in `SECURITY.md`.

---

## Contribution guide

Full detail in [`CONTRIBUTING.md`](./CONTRIBUTING.md) and
[`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md). The short version:

1. **Branch** from `develop`: `feat/…`, `fix/…`, `refactor/…`, `docs/…`,
   `chore/…`.
2. **Commit** using [Conventional Commits](https://www.conventionalcommits.org/):
   `type(scope): subject`, imperative mood, no trailing full stop.
   `feat(connectors/gsc): add search-analytics query builder`
3. **Test** what you change. New behaviour without a test does not get merged.
4. **Run `pnpm verify`** before pushing. CI runs the same commands; there should
   be no surprises.
5. **Open a pull request** and fill in the template — especially _how it was
   verified_. Report what you actually ran, including anything you skipped.
6. **Keep it reviewable.** A large mechanical change and a small behavioural one
   belong in separate pull requests.

Review looks for: correctness, an honest test, no `any`, no leaked secret, no
inward-pointing dependency violated, and comments that explain _why_ rather than
restating _what_.

**Reporting a vulnerability:** do not open a public issue. Email the maintainers
privately so a fix can ship before disclosure.

---

## Roadmap

Twenty-one phases, each shippable on its own. Full milestone detail is in
[`docs/roadmap.md`](./docs/roadmap.md).

| Phase  | Milestone                                                  | Status          |
| ------ | ---------------------------------------------------------- | --------------- |
| **0**  | **Foundation** — structure, tooling, quality gates         | **✅ Complete** |
| **1a** | **Architecture & Standards** — the 20 documents in `docs/` | **✅ Complete** |
| 1b     | Configuration, logging, observability baseline             | Next            |
| 2      | Authentication & authorisation                             | Planned         |
| 3      | Data model & migrations                                    | Planned         |
| 4      | Dashboard shell & design system                            | Planned         |
| 5      | Job queue & scheduling                                     | Planned         |
| 6      | Connector framework                                        | Planned         |
| 7      | Google Search Console & GA4                                | Planned         |
| 8      | AI orchestration layer                                     | Planned         |
| 9      | WordPress connector                                        | Planned         |
| 10     | GitHub connector                                           | Planned         |
| 11     | Jira connector                                             | Planned         |
| 12     | Semrush & Microsoft Clarity                                | Planned         |
| 13     | Calendars (Google & Outlook)                               | Planned         |
| 14     | Technical SEO audit engine                                 | Planned         |
| 15     | Content intelligence                                       | Planned         |
| 16     | Reporting & exports                                        | Planned         |
| 17     | Automation & agent workflows                               | Planned         |
| 18     | Observability & SLOs                                       | Planned         |
| 19     | Deployment & infrastructure                                | Planned         |
| 20     | Multi-tenancy, billing & GA                                | Planned         |

---

## License

Released under the [MIT License](./LICENSE). © 2026 Lookup AI Contributors.
