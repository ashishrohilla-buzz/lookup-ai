/**
 * =============================================================================
 * Project-wide constants
 * =============================================================================
 * Values that are identical everywhere and must never drift between the API,
 * the dashboard and the worker. A constant belongs here only if changing it
 * should change every consumer at once.
 *
 * Anything environment-dependent (URLs, ports, credentials, feature flags) is
 * configuration, NOT a constant — it belongs in `@lookup-ai/config`.
 * =============================================================================
 */

/** Human-readable product name. Used in page titles, logs and email subjects. */
export const PROJECT_NAME = 'Lookup AI';

/** Machine-readable slug. Used for log service names, cache-key prefixes and
 *  container/network naming. Must stay in sync with docker-compose.yml. */
export const PROJECT_SLUG = 'lookup-ai';

/** Current version. Kept in step with the root package.json `version` field. */
export const PROJECT_VERSION = '0.1.0';

/** Delivery phase this build belongs to — see docs/roadmap.md. Displayed in the
 *  placeholder UI so it is obvious at a glance what the running build contains. */
export const PROJECT_PHASE = 'Phase 0 · Foundation';

/**
 * The integrations the platform is being built to support.
 *
 * Declared here in Phase 0 for one specific reason: it forces every later phase
 * to satisfy the SAME connector contract instead of inventing a bespoke shape
 * per vendor. `as const` gives us a literal union (`IntegrationProvider`) that
 * the compiler can exhaustively check, so adding a provider surfaces every
 * switch statement that has not handled it yet.
 */
export const INTEGRATION_PROVIDERS = [
  'wordpress',
  'github',
  'jira',
  'google-analytics-4',
  'google-search-console',
  'microsoft-clarity',
  'semrush',
  'google-calendar',
  'outlook-calendar',
] as const;

/** AI providers behind the model-agnostic orchestration layer (Phase 8). */
export const AI_PROVIDERS = ['anthropic', 'openai', 'gemini'] as const;

/**
 * Cache-key namespace separator. Centralised because a change here invalidates
 * every key in Redis at once, and that has to be a deliberate, reviewable act.
 */
export const CACHE_KEY_SEPARATOR = ':';

/** Default page size for any paginated listing, API or UI. */
export const DEFAULT_PAGE_SIZE = 25;

/** Upper bound on a client-requested page size. An unbounded `limit` is a
 *  denial-of-service vector, so the ceiling lives in one place. */
export const MAX_PAGE_SIZE = 100;
