<!--
  Keep this short and honest. The goal is to make review fast, not to produce
  paperwork. Delete any section that genuinely does not apply.
-->

## What & why

<!-- One paragraph: what changed, and the problem it solves. Link the issue. -->

Closes #

## Type of change

- [ ] `feat` — new capability
- [ ] `fix` — bug fix
- [ ] `refactor` — behaviour-preserving restructuring
- [ ] `perf` — performance
- [ ] `docs` — documentation
- [ ] `build` / `ci` — tooling, dependencies, pipeline
- [ ] Breaking change (describe the migration below)

## How it was verified

<!--
  State what you actually ran, not what should pass. If a check was skipped,
  say so and why.
-->

- [ ] `pnpm verify` passes locally (format, lint, typecheck, test, build)
- [ ] New behaviour is covered by tests
- [ ] Verified manually — describe the steps:

## Architecture & standards

- [ ] No `any` types introduced
- [ ] No secrets, tokens or credentials committed; new configuration is added to
      `.env.example` with a comment
- [ ] Configuration is read through `@lookup-ai/config`, not `process.env`
- [ ] Dependencies flow inward (domain has no framework or vendor imports)
- [ ] Public exports of touched packages have explicit return types
- [ ] Documentation updated (`README.md` / `docs/`) where behaviour changed

## Screenshots / output

<!-- UI changes: before & after. CLI/API changes: paste the relevant output. -->

## Risk & rollout

<!--
  Anything a reviewer or on-call engineer should know: migrations, backfills,
  feature flags, rate limits, or how to roll this back.
-->
