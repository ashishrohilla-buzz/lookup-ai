// @ts-check
/* eslint-env node */

/**
 * =============================================================================
 * ESLint — shared UI library
 * =============================================================================
 * Layers React and accessibility rules on top of the repo-wide config. Unlike
 * the dashboard, this package must NOT depend on `eslint-config-next`: it is
 * framework-agnostic by design, so that a future marketing site, Storybook
 * instance or admin app can consume it without pulling in Next.js.
 *
 * Accessibility rules are errors, not warnings. Retrofitting a11y is far more
 * expensive than getting it right in the component that is being written.
 * =============================================================================
 */

/** @type {import('eslint').Linter.Config} */
module.exports = {
  root: true,
  extends: [
    '../../.eslintrc.cjs',
    'plugin:react/recommended',
    'plugin:react/jsx-runtime',
    'plugin:react-hooks/recommended',
    'plugin:jsx-a11y/recommended',
    'prettier',
  ],
  settings: {
    react: { version: 'detect' },
  },
  rules: {
    // The automatic JSX runtime makes an explicit React import unnecessary.
    'react/react-in-jsx-scope': 'off',
    // TypeScript prop interfaces replace runtime prop-types entirely.
    'react/prop-types': 'off',

    // --- Component conventions -------------------------------------------------
    'react/jsx-boolean-value': ['error', 'never'],
    'react/jsx-curly-brace-presence': ['error', { props: 'never', children: 'never' }],
    'react/self-closing-comp': 'error',
    'react/jsx-no-useless-fragment': ['error', { allowExpressions: true }],
    // Spreading unknown props defeats the type system and leaks invalid
    // attributes into the DOM; be explicit about what a component accepts.
    'react/jsx-props-no-spreading': 'off', // allowed for deliberate `...rest` forwarding
    'react/no-unstable-nested-components': 'error',
    'react/function-component-definition': [
      'error',
      { namedComponents: 'function-declaration', unnamedComponents: 'arrow-function' },
    ],

    // --- Hooks: correctness, not style -----------------------------------------
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'error',

    // --- Shared-library specific ----------------------------------------------
    // A component library has one public entry point (src/index.ts). Named
    // exports keep that barrel explicit and tree-shakeable; a default export
    // would let consumers import from deep paths and freeze our file layout.
    'import/no-default-export': 'error',
  },
  overrides: [
    {
      // The barrel file itself only re-exports.
      files: ['src/index.ts'],
      rules: {
        '@typescript-eslint/explicit-module-boundary-types': 'off',
      },
    },
  ],
};
