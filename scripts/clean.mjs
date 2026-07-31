#!/usr/bin/env node
/**
 * =============================================================================
 * Repository cleaner
 * =============================================================================
 * Removes generated artefacts that Turborepo's per-workspace `clean` task does
 * not own (root-level caches, stray tsbuildinfo files, coverage reports).
 *
 * USAGE
 *   node scripts/clean.mjs           caches & build output (fast, safe)
 *   node scripts/clean.mjs --deep    also removes every node_modules directory
 *   node scripts/clean.mjs --dry-run print what would be removed, delete nothing
 *
 * DESIGN NOTES
 *   * `node_modules` is NOT removed by default. A full reinstall is minutes of
 *     a developer's time and is almost never what "clean" was meant to do.
 *   * The walk is explicitly bounded to `apps/*` and `packages/*` plus the repo
 *     root, never follows symlinks, and refuses to touch anything outside the
 *     repository — a cleanup script with a path bug is a very bad day.
 * =============================================================================
 */

import { readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const args = new Set(process.argv.slice(2));
const deep = args.has('--deep');
const dryRun = args.has('--dry-run');

/** Directory names that are always safe to delete. */
const ARTEFACT_DIRS = ['dist', 'build', 'out', '.next', '.turbo', 'coverage', '.cache'];
/** Only removed with --deep. */
const HEAVY_DIRS = ['node_modules'];
/** File name patterns that are always safe to delete. */
const ARTEFACT_FILES = [/\.tsbuildinfo$/, /^\.eslintcache$/];

/** Workspace roots to sweep, relative to the repository root. */
const WORKSPACE_GLOBS = ['apps', 'packages'];

/**
 * @param {string} candidate absolute path
 * @returns {boolean} true when the path is genuinely inside the repository
 */
function isInsideRepo(candidate) {
  const rel = relative(repoRoot, candidate);
  return rel !== '' && !rel.startsWith('..') && !resolve(candidate).startsWith(`..${sep}`);
}

/** @type {string[]} */
const removed = [];

/**
 * @param {string} target absolute path to delete
 */
function remove(target) {
  if (!isInsideRepo(target)) {
    throw new Error(`Refusing to delete a path outside the repository: ${target}`);
  }

  removed.push(relative(repoRoot, target));
  if (dryRun) return;

  // `force: true` keeps the script idempotent (no error if already gone);
  // `maxRetries` works around Windows holding transient locks on build output.
  rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

/**
 * Sweeps a single directory (non-recursively into artefact folders).
 *
 * @param {string} directory absolute path
 */
function sweep(directory) {
  /** @type {import('node:fs').Dirent[]} */
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return; // directory does not exist — nothing to do
  }

  const targets = deep ? [...ARTEFACT_DIRS, ...HEAVY_DIRS] : ARTEFACT_DIRS;

  for (const entry of entries) {
    const full = join(directory, entry.name);

    // Never traverse or delete through a symlink: it could point anywhere.
    if (entry.isSymbolicLink()) continue;

    if (entry.isDirectory() && targets.includes(entry.name)) {
      remove(full);
      continue;
    }

    if (entry.isFile() && ARTEFACT_FILES.some((pattern) => pattern.test(entry.name))) {
      remove(full);
    }
  }
}

// --- Repository root ----------------------------------------------------------
sweep(repoRoot);

// --- Each workspace -----------------------------------------------------------
for (const group of WORKSPACE_GLOBS) {
  const groupPath = join(repoRoot, group);

  let workspaces;
  try {
    workspaces = readdirSync(groupPath, { withFileTypes: true });
  } catch {
    continue;
  }

  for (const workspace of workspaces) {
    if (!workspace.isDirectory()) continue;

    const workspacePath = join(groupPath, workspace.name);
    sweep(workspacePath);

    // Next.js and NestJS nest build output one level deeper in some setups.
    for (const nested of ['src', 'test']) {
      const nestedPath = join(workspacePath, nested);
      try {
        if (statSync(nestedPath).isDirectory()) sweep(nestedPath);
      } catch {
        // not present — ignore
      }
    }
  }
}

// --- Report -------------------------------------------------------------------
const prefix = dryRun ? '[dry-run] would remove' : 'removed';

if (removed.length === 0) {
  console.log('Nothing to clean — the working tree is already free of build artefacts.');
} else {
  for (const path of removed.sort()) {
    console.log(`  ${prefix}: ${path}`);
  }
  console.log(`\n${removed.length} item(s) ${dryRun ? 'matched' : 'removed'}.`);
}

if (!deep) {
  console.log('\nTip: run `node scripts/clean.mjs --deep` to also delete node_modules.');
}
