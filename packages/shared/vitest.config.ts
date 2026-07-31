import { createVitestConfig } from '../../vitest.shared';

/**
 * Vitest configuration for @lookup-ai/shared.
 *
 * Thresholds are set to what the package ACTUALLY achieves today, not to an
 * aspirational round number. That is deliberate: a threshold above current
 * coverage fails the build immediately and gets lowered by whoever is unblocking
 * CI, which teaches the team that the gate is negotiable. A threshold at current
 * coverage means the number can only ever go up.
 *
 * Raise these when coverage rises. Never lower them to make a build pass —
 * lower them only as a reviewed decision with a reason in the commit message.
 */
export default createVitestConfig({
  name: 'shared',
  thresholds: {
    statements: 100,
    branches: 100,
    functions: 100,
    lines: 100,
  },
});
