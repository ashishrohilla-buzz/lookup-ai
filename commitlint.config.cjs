// @ts-check
/* eslint-env node */

/**
 * =============================================================================
 * Commit message policy (Conventional Commits)
 * =============================================================================
 * Enforced by the `commit-msg` Git hook. This is not bikeshedding: a machine
 * readable history is what lets us generate changelogs, derive semantic
 * versions, and answer "which release broke the Search Console connector?"
 * without archaeology.
 *
 * Format:  <type>(<scope>): <subject>
 * Example: feat(connectors/gsc): add search-analytics query builder
 * =============================================================================
 */

/** @type {import('@commitlint/types').UserConfig} */
module.exports = {
  extends: ['@commitlint/config-conventional'],
  rules: {
    // Allowed commit types. `chore` is deliberately narrow so that real work
    // is not hidden behind it.
    'type-enum': [
      2,
      'always',
      [
        'feat', // new user-visible capability
        'fix', // bug fix
        'docs', // documentation only
        'style', // formatting only, no code behaviour change
        'refactor', // behaviour-preserving restructuring
        'perf', // performance improvement
        'test', // adding or correcting tests
        'build', // build system, Docker, dependencies
        'ci', // GitHub Actions / pipeline changes
        'chore', // repo housekeeping
        'revert', // reverts a previous commit
      ],
    ],
    // Scope is optional but, when present, must be lower-case and should name a
    // workspace or a domain (e.g. `api`, `dashboard`, `ui`, `connectors/jira`).
    'scope-case': [2, 'always', 'kebab-case'],
    'subject-case': [2, 'never', ['sentence-case', 'start-case', 'pascal-case', 'upper-case']],
    'subject-empty': [2, 'never'],
    'subject-full-stop': [2, 'never', '.'],
    'header-max-length': [2, 'always', 100],
    'body-max-line-length': [2, 'always', 100],
    // Breaking changes must be documented in the body/footer, never implied.
    'body-leading-blank': [2, 'always'],
    'footer-leading-blank': [2, 'always'],
  },
};
