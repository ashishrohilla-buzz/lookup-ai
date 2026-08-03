import { createVitestConfig } from '../../vitest.shared';

/**
 * Vitest configuration for the API.
 *
 * Excluded from coverage:
 *   * `main.ts` — process bootstrap; importing it would start a real server.
 *   * `*.module.ts` — Nest module declarations are wiring, not logic. Their
 *     correctness is proven by the app booting, which CI does via the Compose
 *     smoke test, not by a unit test asserting a decorator's contents.
 *
 * Thresholds are deliberately modest for now: the exception filter and health
 * indicators are covered, but the correlation middleware needs an HTTP-level
 * test (Phase 2, alongside the first real endpoints).
 */
export default createVitestConfig({
  name: 'api',
  coverageExclude: ['src/main.ts', 'src/**/*.module.ts'],
  thresholds: {
    statements: 60,
    branches: 75,
    functions: 55,
    lines: 60,
  },
});
