// @ts-check
/* eslint-env node */

/**
 * =============================================================================
 * Lookup AI — root ESLint configuration
 * =============================================================================
 * WHY `.eslintrc.cjs` (eslintrc) AND NOT `eslint.config.js` (flat config)?
 *   The eslintrc format is pinned deliberately for Phase 0 because the whole
 *   plugin matrix we need (next, import, promise, security, unused-imports)
 *   is stable on the ESLint 8 line. Migrating to flat config + ESLint 9 is
 *   tracked as an explicit roadmap item (see docs/roadmap.md, Phase 2) so it
 *   happens as a single reviewed change instead of a half-migrated repo.
 *
 * HOW IT IS APPLIED
 *   Every workspace runs `eslint .` from its own directory and extends this
 *   file. Running per-workspace (rather than one root sweep) keeps plugin and
 *   tsconfig resolution local, which is what makes it reliable under pnpm's
 *   strictly isolated node_modules.
 * =============================================================================
 */

/** @type {import('eslint').Linter.Config} */
module.exports = {
  root: true,

  env: {
    es2023: true,
    node: true,
  },

  parserOptions: {
    ecmaVersion: 2023,
    sourceType: 'module',
  },

  // Fail on `eslint-disable` comments that no longer suppress anything. Stale
  // suppressions are how rule coverage quietly erodes over time.
  reportUnusedDisableDirectives: true,

  // Kept here rather than in `.eslintignore`: ESLint 8 only reads
  // `.eslintignore` from the *current working directory*, which would silently
  // stop working the moment a workspace lints itself.
  ignorePatterns: [
    'node_modules/',
    'dist/',
    'build/',
    'coverage/',
    '.next/',
    '.turbo/',
    'next-env.d.ts',
    '*.min.js',
    'pnpm-lock.yaml',
  ],

  extends: [
    'eslint:recommended',
    'plugin:promise/recommended',
    // `prettier` MUST stay last: it switches off every stylistic rule that
    // would otherwise fight the formatter.
    'prettier',
  ],

  rules: {
    // --- Correctness ---------------------------------------------------------
    eqeqeq: ['error', 'always', { null: 'ignore' }],
    'no-var': 'error',
    'prefer-const': ['error', { destructuring: 'all' }],
    'no-implicit-coercion': 'error',
    'no-return-await': 'off', // superseded by @typescript-eslint/return-await
    'no-console': ['warn', { allow: ['warn', 'error'] }],
    'no-debugger': 'error',
    'no-alert': 'error',
    'no-param-reassign': ['error', { props: true }],
    'object-shorthand': ['error', 'always'],
    'prefer-template': 'error',

    // --- Architecture guard: no ad-hoc secret / env access -------------------
    // Configuration must flow through the validated, typed loader in
    // `packages/config`. Reading `process.env` inline is how unvalidated,
    // undocumented and untyped configuration (and leaked secrets) get in.
    // Bootstrap files and build tooling are exempted in the overrides below.
    'no-restricted-syntax': [
      'error',
      {
        selector: "MemberExpression[object.name='process'][property.name='env']",
        message:
          'Do not read process.env directly. Import the validated configuration from @lookup-ai/config instead.',
      },
    ],

    // --- Promise handling ----------------------------------------------------
    // Genuinely valuable: `.then()` chains are banned outright.
    'promise/prefer-await-to-then': 'error',
    // Turned OFF after a 100% false-positive rate in this codebase. It matches on
    // *shape and naming*, not on actual callback APIs, so it fired on:
    //   * `AsyncLocalStorage.run(store, callback)` — inherently callback-based,
    //     with no promise equivalent to migrate to;
    //   * any function whose first parameter is named `error` (Node error-first
    //     detection), including ordinary test callbacks;
    //   * `ExceptionFilter.catch(exception, host)` — not a promise at all.
    // A rule whose only effect is to accumulate `eslint-disable` comments erodes
    // the credibility of every other rule here. `no-floating-promises` and
    // `prefer-await-to-then` already cover the real risk.
    'promise/prefer-await-to-callbacks': 'off',
    'promise/always-return': ['error', { ignoreLastCallback: true }],
    'promise/catch-or-return': ['error', { allowFinally: true }],
  },

  overrides: [
    // =========================================================================
    // TypeScript — type-aware linting
    // =========================================================================
    {
      files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
      parser: '@typescript-eslint/parser',
      parserOptions: {
        // `project: true` picks the nearest tsconfig.json for each file, which
        // is exactly right in a monorepo where every workspace owns its own.
        project: true,
        ecmaFeatures: { jsx: true },
      },
      plugins: ['@typescript-eslint', 'import', 'unused-imports', 'security'],
      extends: [
        'plugin:@typescript-eslint/recommended-type-checked',
        'plugin:import/recommended',
        'plugin:import/typescript',
        'plugin:security/recommended-legacy',
        'prettier',
      ],
      settings: {
        // Auto-discovers the tsconfig.json of the workspace being linted.
        'import/resolver': {
          typescript: { alwaysTryTypes: true },
          node: { extensions: ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'] },
        },
        'import/parsers': {
          '@typescript-eslint/parser': ['.ts', '.tsx', '.mts', '.cts'],
        },
      },
      rules: {
        // --- The "no any" rule, enforced for real ----------------------------
        '@typescript-eslint/no-explicit-any': 'error',
        '@typescript-eslint/no-unsafe-assignment': 'error',
        '@typescript-eslint/no-unsafe-member-access': 'error',
        '@typescript-eslint/no-unsafe-call': 'error',
        '@typescript-eslint/no-unsafe-return': 'error',
        '@typescript-eslint/no-unsafe-argument': 'error',

        // --- Explicit boundaries --------------------------------------------
        // Public module boundaries are typed explicitly; internal helpers may
        // rely on inference. This keeps package `.d.ts` output stable.
        '@typescript-eslint/explicit-module-boundary-types': 'warn',
        '@typescript-eslint/consistent-type-imports': [
          'error',
          { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
        ],
        '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
        '@typescript-eslint/array-type': ['error', { default: 'array-simple' }],
        '@typescript-eslint/method-signature-style': ['error', 'property'],

        // --- Async / promise safety -----------------------------------------
        // The single most valuable type-aware rule: an unawaited promise in an
        // integration layer becomes a silent data-loss bug.
        '@typescript-eslint/no-floating-promises': 'error',
        '@typescript-eslint/no-misused-promises': 'error',
        '@typescript-eslint/await-thenable': 'error',
        '@typescript-eslint/require-await': 'error',
        '@typescript-eslint/return-await': ['error', 'in-try-catch'],
        '@typescript-eslint/promise-function-async': 'error',

        // --- Null safety -----------------------------------------------------
        '@typescript-eslint/no-non-null-assertion': 'error',
        '@typescript-eslint/prefer-nullish-coalescing': 'error',
        '@typescript-eslint/prefer-optional-chain': 'error',
        '@typescript-eslint/strict-boolean-expressions': 'off', // too noisy for React

        // --- Unused code: handled by `unused-imports` so it is auto-fixable --
        '@typescript-eslint/no-unused-vars': 'off',
        'unused-imports/no-unused-imports': 'error',
        'unused-imports/no-unused-vars': [
          'error',
          {
            vars: 'all',
            varsIgnorePattern: '^_',
            args: 'after-used',
            argsIgnorePattern: '^_',
            caughtErrors: 'all',
            caughtErrorsIgnorePattern: '^_',
          },
        ],

        // --- Import hygiene & deterministic ordering -------------------------
        // Module resolution is TypeScript's job (it understands `exports` maps
        // and workspace symlinks better than any ESLint resolver), so we do not
        // duplicate — and risk false-positiving — that check here.
        'import/no-unresolved': 'off',
        'import/named': 'off', // redundant under type-aware linting, and slow
        'import/no-named-as-default-member': 'off',
        'import/no-duplicates': ['error', { 'prefer-inline': false }],
        'import/no-default-export': 'off',
        'import/no-cycle': ['error', { maxDepth: 4, ignoreExternal: true }],
        'import/no-self-import': 'error',
        'import/no-useless-path-segments': ['error', { noUselessIndex: true }],
        'import/first': 'error',
        'import/newline-after-import': 'error',
        // Phantom dependencies are the classic monorepo failure: code compiles
        // locally thanks to hoisting, then explodes in Docker.
        'import/no-extraneous-dependencies': [
          'error',
          {
            devDependencies: [
              '**/*.test.ts',
              '**/*.test.tsx',
              '**/*.spec.ts',
              '**/*.spec.tsx',
              '**/test/**',
              '**/tests/**',
              '**/*.config.ts',
              '**/*.config.mts',
              '**/*.config.js',
              '**/*.config.mjs',
              '**/scripts/**',
              // Shared test tooling: a build-time file, so importing vitest from
              // devDependencies is correct here.
              'vitest.shared.ts',
            ],
            optionalDependencies: false,
            peerDependencies: true,
          },
        ],
        'import/order': [
          'error',
          {
            groups: [
              'builtin',
              'external',
              'internal',
              'parent',
              'sibling',
              'index',
              'object',
              'type',
            ],
            pathGroups: [
              // Node built-ins must be written with the `node:` prefix.
              { pattern: 'node:*', group: 'builtin', position: 'before' },
              // Our own packages form a visually distinct block between
              // third-party code and file-relative imports.
              { pattern: '@lookup-ai/**', group: 'internal', position: 'before' },
              { pattern: '@/**', group: 'internal', position: 'after' },
            ],
            pathGroupsExcludedImportTypes: ['builtin'],
            'newlines-between': 'always',
            alphabetize: { order: 'asc', caseInsensitive: true },
            warnOnUnassignedImports: true,
          },
        ],

        // --- Security --------------------------------------------------------
        // `detect-object-injection` fires on virtually every legitimate
        // `obj[key]` access; `noUncheckedIndexedAccess` in tsconfig already
        // forces the undefined check that actually matters. Kept off with the
        // reasoning recorded here rather than scattered inline disables.
        'security/detect-object-injection': 'off',
        'security/detect-non-literal-fs-filename': 'warn',
      },
    },

    // =========================================================================
    // Root-level TypeScript tooling that no workspace tsconfig owns
    // =========================================================================
    // `vitest.shared.ts` sits at the repository root, where `project: true`
    // finds no tsconfig.json — type-aware rules would fail with a parsing error.
    // It is still TYPE-CHECKED, because every workspace vitest.config.ts imports
    // it and therefore pulls it into that workspace's program. Here we keep the
    // syntactic and import rules and drop only the rules that need type
    // information, rather than excluding the file from linting altogether.
    {
      files: ['vitest.shared.ts'],
      extends: ['plugin:@typescript-eslint/disable-type-checked'],
      parserOptions: { project: null },
    },

    // =========================================================================
    // Declaration files
    // =========================================================================
    {
      files: ['**/*.d.ts'],
      rules: {
        '@typescript-eslint/consistent-type-definitions': 'off',
        'unused-imports/no-unused-vars': 'off',
      },
    },

    // =========================================================================
    // Tests — pragmatism over ceremony, but never `any`
    // =========================================================================
    {
      files: ['**/*.test.ts', '**/*.test.tsx', '**/*.spec.ts', '**/*.spec.tsx', '**/test/**'],
      env: { node: true },
      rules: {
        '@typescript-eslint/no-non-null-assertion': 'off',
        '@typescript-eslint/explicit-module-boundary-types': 'off',
        'no-restricted-syntax': 'off',
        'no-console': 'off',
        // A test double must match an async signature even when its body has
        // nothing to await — `async () => { expect(...) }` passed to a handler
        // typed `() => Promise<T>`. Requiring a token `await` there adds noise
        // without adding safety.
        '@typescript-eslint/require-await': 'off',
      },
    },

    // =========================================================================
    // Build tooling, bootstrap files and repo scripts
    // =========================================================================
    {
      // These files legitimately own the process boundary: they are the only
      // place allowed to read raw environment variables and log to stdout.
      files: [
        'scripts/**/*',
        '**/*.config.{js,mjs,cjs,ts,mts}',
        // Shared Vitest tooling. Named `.shared.ts` rather than `.config.ts`
        // because it exports a factory rather than being a config itself, so it
        // has to be listed explicitly.
        'vitest.shared.ts',
        '**/apps/*/src/main.ts',
        '**/apps/*/src/instrumentation.ts',
      ],
      rules: {
        'no-restricted-syntax': 'off',
        'no-console': 'off',
        'import/no-default-export': 'off',
      },
    },

    // =========================================================================
    // CommonJS files (this config, commitlint, ...) — `require` is expected
    // =========================================================================
    {
      files: ['**/*.cjs'],
      parserOptions: { sourceType: 'script' },
      env: { node: true, commonjs: true },
      rules: {
        '@typescript-eslint/no-require-imports': 'off',
        '@typescript-eslint/no-var-requires': 'off',
      },
    },
  ],
};
