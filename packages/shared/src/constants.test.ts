import { describe, expect, it } from 'vitest';

import {
  AI_PROVIDERS,
  DEFAULT_PAGE_SIZE,
  INTEGRATION_PROVIDERS,
  MAX_PAGE_SIZE,
  PROJECT_NAME,
  PROJECT_SLUG,
  PROJECT_VERSION,
} from './constants';

/**
 * =============================================================================
 * Foundation smoke tests
 * =============================================================================
 * These are deliberately trivial. Their purpose is not to test business logic
 * (there is none in Phase 0) but to prove the toolchain end to end: Vitest
 * resolves TypeScript, the strict compiler options do not reject the test file,
 * and `turbo run test` reports a real pass/fail. A green CI run on an empty
 * project is worthless if the test harness silently found nothing to execute.
 *
 * They also lock two invariants that are cheap to break and expensive to debug.
 * =============================================================================
 */

/**
 * Asserts lower-kebab-case without a nested-quantifier regex.
 *
 * The obvious pattern (`/^[a-z0-9]+(-[a-z0-9]+)*$/`) has a star height of two,
 * which `security/detect-unsafe-regex` correctly flags: patterns of that shape
 * are how catastrophic backtracking gets introduced. Two linear checks express
 * the same rule and cannot backtrack.
 */
function expectKebabCase(value: string): void {
  expect(value).toMatch(/^[a-z0-9-]+$/);
  expect(value).not.toMatch(/^-|-$|--/);
}

describe('project identity', () => {
  it('exposes a human name and a machine slug', () => {
    expect(PROJECT_NAME).toBe('Lookup AI');
    // The slug is used in cache-key prefixes, container names and log service
    // names, so it must stay lower-kebab-case with no spaces.
    expectKebabCase(PROJECT_SLUG);
  });

  it('declares a semver version', () => {
    // Split first, then match each part with a flat pattern — same reason as
    // expectKebabCase above.
    const [core = '', prerelease] = PROJECT_VERSION.split('-');
    expect(core).toMatch(/^\d+\.\d+\.\d+$/);
    if (prerelease !== undefined) {
      expect(prerelease).toMatch(/^[\w.]+$/);
    }
  });
});

describe('integration providers', () => {
  it('contains no duplicates', () => {
    // A duplicate here would produce a union type that looks correct but breaks
    // exhaustiveness checking downstream.
    expect(new Set(INTEGRATION_PROVIDERS).size).toBe(INTEGRATION_PROVIDERS.length);
  });

  it('uses lower-kebab-case identifiers', () => {
    // These strings become database values and URL segments; casing drift there
    // is a migration, not a rename.
    for (const provider of INTEGRATION_PROVIDERS) {
      expectKebabCase(provider);
    }
  });

  it('covers every integration the platform is designed for', () => {
    expect(INTEGRATION_PROVIDERS).toContain('wordpress');
    expect(INTEGRATION_PROVIDERS).toContain('github');
    expect(INTEGRATION_PROVIDERS).toContain('jira');
    expect(INTEGRATION_PROVIDERS).toContain('google-analytics-4');
    expect(INTEGRATION_PROVIDERS).toContain('google-search-console');
    expect(INTEGRATION_PROVIDERS).toContain('microsoft-clarity');
    expect(INTEGRATION_PROVIDERS).toContain('semrush');
    expect(INTEGRATION_PROVIDERS).toContain('google-calendar');
    expect(INTEGRATION_PROVIDERS).toContain('outlook-calendar');
  });

  it('lists the three supported AI vendors', () => {
    expect(AI_PROVIDERS).toStrictEqual(['anthropic', 'openai', 'gemini']);
  });
});

describe('pagination limits', () => {
  it('keeps the default below the hard ceiling', () => {
    // Inverting these silently lets a client request an unbounded page.
    expect(DEFAULT_PAGE_SIZE).toBeLessThanOrEqual(MAX_PAGE_SIZE);
    expect(DEFAULT_PAGE_SIZE).toBeGreaterThan(0);
  });
});
