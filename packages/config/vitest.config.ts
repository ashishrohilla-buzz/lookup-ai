import { createVitestConfig } from '../../vitest.shared';

/**
 * Vitest configuration for @lookup-ai/config.
 *
 * Thresholds are set to what the package actually achieves. Configuration
 * validation is the kind of code where an untested branch is a startup failure
 * in production, so the bar is deliberately high.
 */
export default createVitestConfig({
  name: 'config',
  thresholds: {
    statements: 90,
    branches: 85,
    functions: 90,
    lines: 90,
  },
});
