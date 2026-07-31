# `scripts/`

Repository automation that is **not** application code. Everything here is
invoked through a `package.json` script so contributors never need to memorise a
command line.

## Conventions

| Rule                                   | Reason                                                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Plain `.mjs`, zero deps                | These scripts must run _before_ `pnpm install` completes and inside minimal Docker/CI images. No build step, no packages. |
| JSDoc types + `node --check`           | We get type safety without adding these files to a `tsconfig` project.                                                    |
| Exit codes are the contract            | `0` = success, non-zero = fail the pipeline. Never `process.exit(0)` on a real error.                                     |
| Never print secret values              | Scripts run in CI logs. Key _names_ are fine; values are not.                                                             |
| Destructive scripts need a `--dry-run` | Anything that deletes must be inspectable first.                                                                          |

## Inventory

| Script              | `pnpm` entry point                | Purpose                                                                                              |
| ------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `prepare-husky.mjs` | `pnpm prepare` (automatic)        | Installs Git hooks, skipping CI, Docker builds and non-Git checkouts instead of failing the install. |
| `check-env.mjs`     | `pnpm env:check`, `pnpm env:init` | Validates `.env.example`, bootstraps `.env`, and reports drift between the two.                      |
| `clean.mjs`         | `pnpm clean`                      | Removes build output and caches; `--deep` also removes `node_modules`.                               |

## Adding a script

1. Write it as `.mjs` with a header comment explaining **why it exists**, not
   just what it does.
2. Add a `package.json` script so it is discoverable via `pnpm run`.
3. Add a row to the inventory table above.
4. If CI depends on it, wire it into [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)
   and keep it fast — CI time is a shared resource.
