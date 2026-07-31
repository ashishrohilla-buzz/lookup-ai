/**
 * =============================================================================
 * PostCSS — Tailwind CSS v4
 * =============================================================================
 * Tailwind v4 ships its own high-performance engine and no longer needs
 * `autoprefixer` or a `tailwind.config.js`: vendor prefixing is built in, and
 * the design tokens live in CSS via `@theme` (see src/app/globals.css).
 * That is why this file has exactly one plugin.
 * =============================================================================
 */

/** @type {import('postcss-load-config').Config} */
const config = {
  plugins: {
    '@tailwindcss/postcss': {},
  },
};

export default config;
