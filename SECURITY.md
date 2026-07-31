# Security Policy

> [!IMPORTANT]
> **Placeholders below must be replaced before this repository becomes public or
> accepts external contributions.** Search for `REPLACE-ME`. A security policy
> that routes reports to an address nobody reads is worse than no policy, because
> it implies a channel that does not work.

## Supported versions

| Version             | Supported                   |
| ------------------- | --------------------------- |
| `0.x` (pre-release) | ✅ Current development line |

The platform is pre-release. Until `1.0`, only the `main` branch receives
security fixes.

## Reporting a vulnerability

**Do not open a public issue, pull request, or discussion for a security
vulnerability.** Public disclosure before a fix exists puts every deployment at
risk.

Use either channel:

1. **GitHub private vulnerability reporting** (preferred) — the _Security_ tab →
   _Report a vulnerability_. This must be enabled in repository settings:
   _Settings → Code security → Private vulnerability reporting → Enable_.
2. **Email** — `REPLACE-ME@example.com`

Please include:

- the affected component (`apps/api`, `apps/dashboard`, `apps/worker`, or a package)
- the version or commit SHA
- a description of the impact — what an attacker gains
- reproduction steps or a proof of concept
- any suggested remediation

Please do **not** run automated scanners against a deployed instance without
written permission, and never test against data you do not own.

## Response targets

| Stage                                          | Target                                           |
| ---------------------------------------------- | ------------------------------------------------ |
| Acknowledgement of report                      | 2 business days                                  |
| Initial severity assessment (CVSS)             | 5 business days                                  |
| Fix or documented mitigation — critical / high | 14 days                                          |
| Fix or documented mitigation — medium / low    | 90 days                                          |
| Public disclosure                              | After a fix ships, coordinated with the reporter |

We follow coordinated disclosure. We will credit reporters who want credit, and
we will not pursue legal action against good-faith research that respects this
policy.

## Scope

**In scope:** the applications in `apps/`, the packages in `packages/`, the CI
workflows, the container and infrastructure definitions, and any dependency
vulnerability that is genuinely reachable from our code.

**Out of scope:** findings in third-party services we integrate with (report
those to the vendor); vulnerabilities requiring physical access or a
pre-compromised developer machine; missing hardening that carries no
demonstrable impact; results from automated scanners with no proven exploit path;
and denial of service via unrealistic request volumes.

## What this project already does

These are implemented and verifiable in the repository today, not aspirations:

- **No secrets in the repository.** `.env` is git-ignored; only the
  `.env.example` template is committed. `pnpm env:check` fails if the template
  ever contains a credential-shaped value.
- **Configuration is centralised.** An ESLint rule (`no-restricted-syntax`)
  makes reading `process.env` outside `@lookup-ai/config` a build failure, so
  no configuration reaches the code unvalidated.
- **Redaction is a declared policy.** `REDACTED_FIELDS` in
  `@lookup-ai/logger` enumerates every field that must never leave the process.
- **Third-party tokens are encrypted at rest** (AES-256-GCM) and decrypted only
  in the adapter making the outbound call — see `packages/auth`.
- **Authorisation is permission-based, not role-based**, and the permission set
  is a literal union so a typo is a compile error rather than a check that
  silently never passes.
- **Framework fingerprinting is disabled** on both the API
  (`app.disable('x-powered-by')`) and the dashboard (`poweredByHeader: false`).
- **Baseline security headers** are set on every dashboard route.
- **Datastores bind to loopback only** in local development, and Redis requires
  a password even locally so connection strings match production.
- **Dependency, static-analysis and secret scanning run in CI** — see
  `.github/workflows/`.

## Known accepted risks

Tracked deliberately rather than hidden. Each has a documented rationale in
`package.json` under `pnpm.//accepted-risk`:

| Advisory                                             | Component                                        | Status                                                                                                                                                                            |
| ---------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GHSA-mh99-v99m-4gvg (`brace-expansion`, ReDoS, high) | Dev toolchain only, via ESLint 8 → `minimatch@3` | Accepted. No version satisfies the advisory that `minimatch@3` can use. Resolved by the ESLint 9 migration (roadmap Phase 2). Input is our own config, never attacker-controlled. |
| ESLint 8.57.1 is end-of-life                         | Dev toolchain only                               | Accepted short-term. Migration to ESLint 9 + flat config is scheduled for Phase 2.                                                                                                |

## Security work still outstanding

The platform is at Phase 0. The following are **not yet implemented** and must
not be assumed:

- authentication and authorisation implementations (contracts only today) — Phase 2
- runtime configuration validation — Phase 1
- rate limiting, CORS policy, request validation, Content-Security-Policy — Phase 2
- audit logging, tenant-isolation tests, penetration test — Phases 18 and 20

See [`docs/roadmap.md`](./docs/roadmap.md).
