#!/usr/bin/env node
/**
 * =============================================================================
 * `pnpm prepare` — install Git hooks, safely
 * =============================================================================
 * WHY THIS WRAPPER EXISTS
 *   `"prepare": "husky"` is the documented one-liner, but it makes
 *   `pnpm install` FAIL in three legitimate situations:
 *     1. CI runners (hooks are pointless there and slow the install down),
 *     2. Docker builds (no .git directory in the build context),
 *     3. a source tarball / vendored copy that is not a Git checkout.
 *   An install that fails for those reasons is a self-inflicted outage, so we
 *   detect them and skip instead.
 *
 * Escape hatch: set HUSKY=0 to skip hook installation explicitly.
 * =============================================================================
 */

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Reasons to skip, in the order they are checked. */
const skipReason = (() => {
  if (process.env.HUSKY === '0') return 'HUSKY=0 is set';
  if (process.env.CI !== undefined && process.env.CI !== 'false') {
    return 'running in CI';
  }
  if (!existsSync(join(repoRoot, '.git'))) {
    return 'not a Git checkout (no .git directory)';
  }
  return null;
})();

if (skipReason !== null) {
  console.log(`[prepare] Skipping Git hook installation — ${skipReason}.`);
  process.exit(0);
}

// Imported lazily: husky is a devDependency and may be absent in a
// production-only install, which must not break `pnpm install --prod`.
try {
  // husky v9 API: `husky(args)`. Passing no arguments is the modern
  // equivalent of the deprecated `husky install`.
  const { default: husky } = await import('husky');
  const output = husky([]);
  console.log(`[prepare] ${output || 'Git hooks installed into .husky/_'}`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.warn(
    `[prepare] Could not install Git hooks (${message}). ` +
      'Commit-time checks will not run locally; CI still enforces them.',
  );
  // Deliberately exit 0: a missing local hook is a degraded developer
  // experience, not a broken installation.
  process.exit(0);
}
