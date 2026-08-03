import { createVitestConfig } from '../../vitest.shared';

/**
 * Vitest configuration for the worker.
 *
 * `main.ts` is excluded from coverage: it is the process bootstrap and calls
 * `bootstrap()` at module load, so importing it to measure coverage would start
 * a real worker inside the test run. Its logic is deliberately thin for exactly
 * that reason — everything worth testing lives in job-context.ts.
 */
export default createVitestConfig({
  name: 'worker',
  coverageExclude: ['src/main.ts'],
  thresholds: {
    statements: 100,
    branches: 90,
    functions: 100,
    lines: 100,
  },
});
