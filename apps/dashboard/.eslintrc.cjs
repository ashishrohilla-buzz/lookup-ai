// @ts-check
/* eslint-env node */

/**
 * =============================================================================
 * ESLint — dashboard (Next.js + React)
 * =============================================================================
 * Extends the repo-wide rules and layers the Next.js preset on top. This config
 * lives in the workspace (rather than as a root override) so that ESLint
 * resolves `eslint-config-next` and its bundled plugins from THIS package's
 * node_modules — the only arrangement that is reliable under pnpm's strictly
 * isolated dependency layout.
 * =============================================================================
 */

/** @type {import('eslint').Linter.Config} */
module.exports = {
  root: true,
  extends: [
    '../../.eslintrc.cjs',
    // `core-web-vitals` promotes the performance-critical Next rules from
    // warning to error (image usage, script strategy, font loading).
    'next/core-web-vitals',
    // Must remain last so formatting rules stay disabled.
    'prettier',
  ],
  settings: {
    // Tells @next/eslint-plugin-next where the app lives; without it the plugin
    // reports a false "pages directory not found" warning in a monorepo.
    next: { rootDir: __dirname },
    react: { version: 'detect' },
  },
  rules: {
    // --- React 19 / App Router -------------------------------------------------
    // The new JSX transform makes the React import unnecessary.
    'react/react-in-jsx-scope': 'off',
    'react/prop-types': 'off', // TypeScript owns prop validation
    'react/jsx-curly-brace-presence': ['error', { props: 'never', children: 'never' }],
    'react/self-closing-comp': 'error',
    'react/jsx-boolean-value': ['error', 'never'],
    // Hooks rules are correctness rules, not style: keep them as errors.
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'error',

    // --- Next.js conventions ---------------------------------------------------
    // Route files (`page.tsx`, `layout.tsx`, `route.ts`) must default-export.
    'import/no-default-export': 'off',
    // `<a>` for internal navigation causes a full page reload.
    '@next/next/no-html-link-for-pages': 'error',

    // --- Configuration access ---------------------------------------------------
    // The repo-wide rule bans `process.env` outright. The dashboard needs one
    // narrow exception: Next.js inlines `NEXT_PUBLIC_*` variables into the
    // client bundle at BUILD time by statically matching the literal expression
    // `process.env.NEXT_PUBLIC_...`. Routing those through a helper function
    // would defeat the substitution and ship `undefined` to the browser.
    // Everything else must still come from @lookup-ai/config.
    'no-restricted-syntax': [
      'error',
      {
        selector:
          "MemberExpression[object.object.name='process'][object.property.name='env'][property.name!=/^NEXT_PUBLIC_/]",
        message:
          'Only NEXT_PUBLIC_* variables may be read from process.env here (Next.js inlines them at build time). Everything else must come from @lookup-ai/config.',
      },
    ],

    // --- Client/server boundary ------------------------------------------------
    // Server Components run in Node; browser globals there are a runtime crash.
    // Enforced properly by the Next TS plugin, kept here as a reminder anchor
    // for reviewers when the first client components land in Phase 2.
    'no-restricted-globals': [
      'error',
      { name: 'event', message: 'Use the event argument passed to your handler.' },
    ],
  },
  overrides: [
    {
      // Next.js requires default exports from its special files.
      files: ['src/app/**/{page,layout,template,error,loading,not-found,route}.tsx'],
      rules: {
        '@typescript-eslint/explicit-module-boundary-types': 'off',
      },
    },
  ],
};
