import { createVitestConfig } from '../../vitest.shared';

/**
 * Vitest configuration for @lookup-ai/logger.
 *
 * Thresholds are high because this package's failure mode is a leaked
 * credential in a log aggregator — an untested redaction branch is a security
 * defect, not a coverage statistic.
 */
export default createVitestConfig({
  name: 'logger',
  // Set to what the package actually achieves (100 / 97.18 / 100 / 100).
  // Branches carries a small margin because it is the most volatile metric;
  // everything else is pinned at full coverage. Raise these as coverage rises;
  // never lower one to make a build pass.
  thresholds: {
    statements: 100,
    branches: 95,
    functions: 100,
    lines: 100,
  },
});
