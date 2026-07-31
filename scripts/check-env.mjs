#!/usr/bin/env node
/**
 * =============================================================================
 * Environment template validator
 * =============================================================================
 * PROBLEM THIS SOLVES
 *   The most common onboarding failure in a monorepo is a `.env` that predates
 *   a new required variable: the app boots, then fails at runtime with a
 *   confusing error deep inside an integration. This script makes the contract
 *   between `.env.example` and `.env` explicit and machine-checked.
 *
 * USAGE
 *   node scripts/check-env.mjs                  compare .env against the template
 *   node scripts/check-env.mjs --init           create .env from the template
 *   node scripts/check-env.mjs --template-only  lint the template itself (CI)
 *   node scripts/check-env.mjs --strict         also fail on EMPTY values
 *
 * NOTE
 *   Values are never printed — only key names — so this is safe to run in CI
 *   logs. Phase 1 replaces the runtime half of this check with a schema-based
 *   loader in `packages/config`; this script keeps guarding the template.
 * =============================================================================
 */

import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const templatePath = resolve(repoRoot, '.env.example');
const envPath = resolve(repoRoot, '.env');

const args = new Set(process.argv.slice(2));
const wantsInit = args.has('--init');
const templateOnly = args.has('--template-only');
const strict = args.has('--strict');

/** Keys that are allowed to be blank in a working local setup. */
const OPTIONAL_KEYS = new Set([
  'SENTRY_DSN',
  'OTEL_EXPORTER_OTLP_ENDPOINT',
  'TURBO_TOKEN',
  'TURBO_TEAM',
  'GITHUB_APP_ID',
  'GITHUB_APP_PRIVATE_KEY',
  'GITHUB_WEBHOOK_SECRET',
]);

/**
 * Minimal dotenv parser. Intentionally not using a dependency: this script must
 * run before `pnpm install` has necessarily completed.
 *
 * @param {string} contents raw file contents
 * @returns {Map<string, string>} declared keys in file order
 */
function parseEnv(contents) {
  /** @type {Map<string, string>} */
  const entries = new Map();

  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    // Skip blank lines and comments (both `#` and the `#---` banner style).
    if (line === '' || line.startsWith('#')) continue;

    const separatorIndex = line.indexOf('=');
    if (separatorIndex === -1) continue;

    const key = line
      .slice(0, separatorIndex)
      .trim()
      .replace(/^export\s+/, '');
    const value = line
      .slice(separatorIndex + 1)
      .trim()
      .replace(/^['"]|['"]$/g, '');

    if (key !== '') entries.set(key, value);
  }

  return entries;
}

/** @param {string} message */
function fail(message) {
  console.error(`\n\u001B[31m✖ ${message}\u001B[0m\n`);
  process.exit(1);
}

// --- 1. The template must exist and be parseable ------------------------------
if (!existsSync(templatePath)) {
  fail('.env.example is missing. It is the source of truth for configuration.');
}

const template = parseEnv(readFileSync(templatePath, 'utf8'));

if (template.size === 0) {
  fail('.env.example declares no variables — that is almost certainly a mistake.');
}

// --- 2. Lint the template itself ---------------------------------------------
// A template must never contain a real-looking secret. This is a heuristic, not
// a security boundary, but it catches the classic "committed my key" accident.
const SECRET_LOOKING = /^(sk-|pk_|ghp_|gho_|github_pat_|xox[baprs]-|AIza|AKIA|-----BEGIN)/;
const leaked = [...template.entries()]
  .filter(([, value]) => SECRET_LOOKING.test(value))
  .map(([key]) => key);

if (leaked.length > 0) {
  fail(
    `.env.example appears to contain real credentials for: ${leaked.join(', ')}. ` +
      'Replace them with empty placeholders and rotate the exposed keys immediately.',
  );
}

const duplicateCheck = readFileSync(templatePath, 'utf8')
  .split(/\r?\n/)
  .filter((line) => /^[A-Z0-9_]+=/.test(line.trim()))
  .map((line) => line.trim().split('=')[0]);
const duplicates = duplicateCheck.filter((key, index) => duplicateCheck.indexOf(key) !== index);

if (duplicates.length > 0) {
  fail(`.env.example declares duplicate keys: ${[...new Set(duplicates)].join(', ')}`);
}

console.log(`✔ .env.example is valid (${template.size} variables declared).`);

if (templateOnly) {
  process.exit(0);
}

// --- 3. Optionally bootstrap a local .env ------------------------------------
if (!existsSync(envPath)) {
  if (wantsInit) {
    copyFileSync(templatePath, envPath);
    console.log('✔ Created .env from .env.example. Fill in the blanks before running the apps.');
    process.exit(0);
  }
  fail('No .env file found. Run `pnpm env:init` to create one from the template.');
}

// --- 4. Compare the local .env against the template --------------------------
const local = parseEnv(readFileSync(envPath, 'utf8'));

const missing = [...template.keys()].filter((key) => !local.has(key));
const unknown = [...local.keys()].filter((key) => !template.has(key));
const empty = [...template.keys()].filter(
  (key) => local.has(key) && local.get(key) === '' && !OPTIONAL_KEYS.has(key),
);

if (unknown.length > 0) {
  console.warn(
    `\u001B[33m! .env declares ${unknown.length} variable(s) not present in the template: ` +
      `${unknown.join(', ')}.\n  Add them to .env.example (with a comment) so the rest of the ` +
      `team knows they exist.\u001B[0m`,
  );
}

if (missing.length > 0) {
  fail(
    `.env is missing ${missing.length} required variable(s):\n  - ${missing.join('\n  - ')}\n` +
      '  Copy the missing lines from .env.example.',
  );
}

if (strict && empty.length > 0) {
  fail(
    `.env has ${empty.length} variable(s) with no value:\n  - ${empty.join('\n  - ')}\n` +
      '  Provide a value, or add the key to OPTIONAL_KEYS in scripts/check-env.mjs.',
  );
}

if (empty.length > 0) {
  console.warn(
    `\u001B[33m! ${empty.length} variable(s) are declared but empty: ${empty.join(', ')}.` +
      '\n  Features that depend on them will be unavailable.\u001B[0m',
  );
}

console.log('✔ .env matches .env.example.');
