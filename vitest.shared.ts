import { defineConfig, type ViteUserConfig } from 'vitest/config';

/**
 * =============================================================================
 * Shared Vitest configuration
 * =============================================================================
 * WHY A SHARED FILE INSTEAD OF A CONFIG PER WORKSPACE
 *   Coverage provider, reporters and exclusion rules must be identical
 *   everywhere, or "80% coverage" means a different thing in each package and
 *   the number stops being comparable. Each workspace imports this and supplies
 *   only its own thresholds.
 *
 * WHY THRESHOLDS ARE PER-WORKSPACE
 *   A single repo-wide number is gameable: a package with 2,000 trivial lines
 *   can carry a package with 50 critical untested ones. Each workspace declares
 *   what it is willing to be held to.
 *
 * IMPORTANT — this file is not a Vitest project itself. It exports a factory.
 * =============================================================================
 */

/** Coverage thresholds a workspace commits to. */
export interface CoverageThresholds {
  readonly statements: number;
  readonly branches: number;
  readonly functions: number;
  readonly lines: number;
}

interface SharedConfigOptions {
  /** Workspace name, used in reporter output so a failure names its package. */
  readonly name: string;
  /**
   * Thresholds to enforce. Omit ONLY for a workspace that has no runtime logic
   * yet — and when you omit it, `passWithNoTests` must stay in that workspace's
   * test script, because there is genuinely nothing to measure.
   */
  readonly thresholds?: CoverageThresholds;
  /**
   * Extra paths to exclude from coverage, on top of the shared defaults.
   *
   * Intended for process bootstrap files that cannot be imported without side
   * effects (`main.ts` starts a server). Every entry needs a comment at the call
   * site justifying it — excluding code from coverage to hit a threshold is
   * exactly the gaming this policy exists to prevent.
   */
  readonly coverageExclude?: readonly string[];
}

/**
 * Builds a Vitest config with the repository's shared conventions applied.
 *
 * @param options per-workspace name and thresholds
 * @returns a Vitest configuration object
 */
export function createVitestConfig(options: SharedConfigOptions): ViteUserConfig {
  const { name, thresholds, coverageExclude = [] } = options;

  return defineConfig({
    test: {
      name,
      // Node by default. A workspace that renders components overrides this
      // with `jsdom`/`happy-dom` once it has component tests (Phase 4).
      environment: 'node',
      include: ['src/**/*.{test,spec}.{ts,tsx}'],
      // Fail rather than silently pass when a test file contains no assertions —
      // a test that asserts nothing is worse than no test, because it reads as
      // coverage.
      passWithNoTests: false,
      // Surface slow tests early; a suite nobody waits for is a suite nobody runs.
      slowTestThreshold: 1_000,
      reporters: process.env.CI === 'true' ? ['default', 'github-actions'] : ['default'],

      coverage: {
        // v8 is the native provider: no instrumentation step, so coverage
        // numbers reflect the code that actually runs.
        provider: 'v8',
        reporter: ['text-summary', 'lcov', 'json-summary'],
        reportsDirectory: './coverage',
        // Measure every source file, not just the ones a test happened to
        // import. Without this, deleting a test RAISES the coverage percentage —
        // the single most misleading way to configure a coverage gate.
        all: true,
        include: ['src/**/*.{ts,tsx}'],
        exclude: [
          'src/**/*.{test,spec}.{ts,tsx}',
          'src/**/__tests__/**',
          'src/**/__mocks__/**',
          // Type-only modules compile to nothing, so they would otherwise show
          // as 0% and drag every threshold down for no reason.
          'src/**/types.ts',
          'src/**/*.d.ts',
          // Barrel files only re-export; covering them measures nothing.
          'src/index.ts',
          ...coverageExclude,
        ],
        ...(thresholds === undefined ? {} : { thresholds: { ...thresholds } }),
      },
    },
  });
}
