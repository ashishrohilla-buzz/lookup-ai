#!/usr/bin/env node
/**
 * =============================================================================
 * `pnpm prepare` — install Git hooks, safely and verifiably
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
 * WHY IT VERIFIES AFTERWARDS
 *   Misconfiguring hooks is SILENT. If `core.hooksPath` ends up wrong, Git
 *   reports no error and simply runs no hooks — every commit-time gate stops
 *   existing and nobody finds out until unformatted code reaches CI. So the
 *   final step asserts the configuration actually took effect.
 *
 * Escape hatch: set HUSKY=0 to skip hook installation explicitly.
 * =============================================================================
 */

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Directory holding the hook scripts. Passed to husky as a STRING (see below). */
const HUSKY_DIR = '.husky';

// husky resolves `.git` and the hooks directory relative to the CURRENT WORKING
// DIRECTORY, not to this script. `pnpm prepare` already runs at the root, but
// being explicit makes the script safe to invoke from anywhere.
process.chdir(repoRoot);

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
  // husky v9 API: `husky(dir?: string)` — a STRING, not an array. It returns ''
  // on success, or a human-readable reason on failure.
  //
  // Passing an array is silently catastrophic: husky interpolates the argument
  // into `${dir}/_`, and `String([])` is '', so `core.hooksPath` becomes `/_` —
  // an absolute path that resolves nowhere. Git then reports no error and runs
  // no hooks whatsoever. Hence: a string, an inspected return value, and the
  // verification below.
  const { default: husky } = await import('husky');
  const result = husky(HUSKY_DIR);

  if (typeof result === 'string' && result !== '') {
    console.error(`[prepare] husky could not install hooks: ${result}`);
    process.exit(1);
  }

  // Verify rather than trust — see the header note on silent misconfiguration.
  const expected = `${HUSKY_DIR}/_`;
  const { execFileSync } = await import('node:child_process');
  const actual = execFileSync('git', ['config', '--get', 'core.hooksPath'], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).trim();

  if (actual !== expected) {
    console.error(
      `[prepare] Git hooks are NOT active: core.hooksPath is "${actual}", expected "${expected}".\n` +
        '          Commit-time checks would silently not run. Fix with:\n' +
        `          git config core.hooksPath ${expected}`,
    );
    process.exit(1);
  }

  console.log(`[prepare] Git hooks active (core.hooksPath=${actual}).`);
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
