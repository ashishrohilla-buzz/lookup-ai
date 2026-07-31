// @ts-check

/**
 * =============================================================================
 * Next.js configuration — Lookup AI dashboard
 * =============================================================================
 * Phase 0 keeps this minimal but production-shaped: strict builds, security
 * headers, and correct monorepo transpilation. Feature-specific configuration
 * (image domains, redirects, i18n) arrives with the features themselves.
 * =============================================================================
 */

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Surfaces double-invoked effects and legacy API usage during development.
  reactStrictMode: true,

  // Never leak the framework version to clients.
  poweredByHeader: false,

  // Deterministic trailing-slash behaviour keeps canonical URLs stable — which
  // matters more than usual for an SEO product.
  trailingSlash: false,

  // ---------------------------------------------------------------------------
  // Standalone output — opt-in via NEXT_BUILD_STANDALONE=true
  // ---------------------------------------------------------------------------
  // `output: 'standalone'` emits a minimal, self-contained server bundle and is
  // required for the small runtime images in Phase 19. It is NOT the default
  // because the file-tracing step creates symlinks, and Windows refuses that
  // without Developer Mode or elevation (EPERM) — which would mean `pnpm build`
  // simply fails for a subset of the team.
  //
  // It is therefore explicit rather than implicit: CI and the Dockerfile set the
  // flag, so the deployment artefact is still exercised on every pull request,
  // while a local build stays portable. A conditional spread (rather than
  // `output: undefined`) keeps the key absent altogether when the flag is off.
  ...(process.env.NEXT_BUILD_STANDALONE === 'true' ? { output: 'standalone' } : {}),

  // ---------------------------------------------------------------------------
  // Monorepo: `@lookup-ai/ui` is a "just-in-time" package that ships TypeScript
  // source rather than a compiled bundle, so Next must transpile it. Packages
  // that publish compiled `dist/` output (config, logger, shared) do not need
  // to be listed here.
  // ---------------------------------------------------------------------------
  transpilePackages: ['@lookup-ai/ui'],

  // ---------------------------------------------------------------------------
  // Build integrity: a type error or lint error must fail the build.
  // These default to `false`, but they are spelled out because silently
  // flipping them to `true` is the most common way a broken build ships.
  // ---------------------------------------------------------------------------
  typescript: {
    ignoreBuildErrors: false,
  },
  eslint: {
    ignoreDuringBuilds: false,
    dirs: ['src'],
  },

  // NOTE: no `experimental` block on purpose. Experimental flags are opted into
  // one at a time, with the reason recorded here, so an upgrade never silently
  // changes behaviour we depend on.

  // ---------------------------------------------------------------------------
  // Baseline security headers. These apply to every route; a Content-Security
  // -Policy with nonces is added in Phase 2 alongside the auth layer, because a
  // CSP written before the real script/style graph exists is either useless or
  // permanently in report-only mode.
  // ---------------------------------------------------------------------------
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // Block MIME-type sniffing.
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // Disallow framing (clickjacking protection).
          { key: 'X-Frame-Options', value: 'DENY' },
          // Send the origin only on cross-origin requests.
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Deny powerful browser APIs the dashboard does not use.
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), browsing-topics=()',
          },
          // Isolate the browsing context from cross-origin windows.
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
