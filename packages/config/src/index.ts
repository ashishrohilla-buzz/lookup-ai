import { type AiProvider, type Environment, type LogLevel } from '@lookup-ai/shared';

/**
 * =============================================================================
 * @lookup-ai/config — configuration contract
 * =============================================================================
 * WHY THIS PACKAGE EXISTS
 *   Reading `process.env` wherever a value happens to be needed produces four
 *   recurring production failures:
 *     1. a typo'd variable name silently becomes `undefined`,
 *     2. numbers and booleans arrive as strings,
 *     3. a missing credential is discovered by a customer, not by a boot check,
 *     4. nobody can enumerate what the system actually needs to run.
 *   Centralising access fixes all four at once. ESLint enforces it: reading
 *   `process.env` anywhere except this package and the app bootstrap files is a
 *   lint error (`no-restricted-syntax` in the root config).
 *
 * PHASE 0 SCOPE — TYPES ONLY, BY DESIGN
 *   This file defines the SHAPE of configuration and nothing else. There is no
 *   loader, no validator and no `process.env` access yet, because a validator
 *   written before the features exist would either be wrong or would force
 *   every developer to populate credentials for connectors that do not exist.
 *
 * PHASE 1 ADDS
 *   * a Zod schema mirroring `.env.example`, one field at a time,
 *   * `loadConfig()`: parse once at startup, fail fast with a readable report
 *     listing every invalid variable (never just the first),
 *   * a frozen, deeply-readonly singleton so configuration cannot be mutated
 *     at runtime,
 *   * separate server-only and client-safe surfaces, so a secret can never be
 *     imported into a browser bundle.
 * =============================================================================
 */

/** Connection settings for the primary relational store. */
export interface DatabaseConfig {
  /** Full connection URL. Treated as a secret: never logged, never serialised. */
  readonly url: string;
  /** Upper bound on pooled connections. Must be coordinated with PostgreSQL's
   *  own `max_connections` across ALL replicas, or the pool will exhaust the
   *  server rather than queue politely. */
  readonly poolSize: number;
  /** Whether TLS is required. Always true outside local development. */
  readonly ssl: boolean;
}

/** Connection settings for Redis (cache, rate limiting, job queue). */
export interface RedisConfig {
  readonly url: string;
  /** Prefix applied to every key so cache namespaces cannot collide between
   *  environments that share an instance. */
  readonly keyPrefix: string;
}

/** Token and session settings. Every value here is a secret. */
export interface SecurityConfig {
  readonly jwtSecret: string;
  readonly accessTokenTtl: string;
  readonly refreshTokenTtl: string;
  /** AES-256-GCM key used to encrypt third-party OAuth tokens at rest. */
  readonly encryptionKey: string;
}

/** Settings for a single AI vendor. Optional: the platform must run with only
 *  one provider configured. */
export interface AiProviderConfig {
  readonly apiKey: string;
  readonly model: string;
}

/** The AI orchestration layer's configuration (Phase 8). */
export interface AiConfig {
  readonly defaultProvider: AiProvider;
  /** Partial by design: an operator configures the vendors they pay for. */
  readonly providers: Partial<Record<AiProvider, AiProviderConfig>>;
}

/** Observability settings. All optional in local development. */
export interface ObservabilityConfig {
  readonly logLevel: LogLevel;
  readonly sentryDsn?: string;
  readonly otlpEndpoint?: string;
  readonly serviceName: string;
}

/**
 * The complete, validated configuration for a running process.
 *
 * Deeply readonly on purpose: configuration is resolved once at startup and is
 * then a fact about the process, not mutable state. Anything that legitimately
 * changes at runtime is a feature flag and belongs in its own service.
 */
export interface AppConfig {
  readonly environment: Environment;
  readonly database: DatabaseConfig;
  readonly redis: RedisConfig;
  readonly security: SecurityConfig;
  readonly ai: AiConfig;
  readonly observability: ObservabilityConfig;
}

/**
 * Marker for a configuration value that must never appear in a log line, an
 * error message, a trace attribute or an API response.
 *
 * Phase 1 pairs this with a serialiser that redacts anything branded `Secret`,
 * so redaction is a type-level guarantee rather than a code-review habit.
 */
export type Secret<T extends string = string> = T & { readonly __secret: true };

/**
 * Thrown when configuration is invalid or incomplete.
 *
 * A dedicated error type (rather than a generic `Error`) so the bootstrap code
 * can distinguish "the operator misconfigured this deployment" — which must
 * exit non-zero immediately with an actionable message — from an ordinary
 * runtime fault that might be retried.
 */
export class ConfigurationError extends Error {
  /**
   * @param issues one human-readable message per invalid variable. Reporting
   *   every problem at once turns configuring a new environment into a single
   *   pass instead of a guess-fix-restart loop.
   */
  public constructor(public readonly issues: readonly string[]) {
    super(
      `Invalid configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}\n` +
        'Compare your .env against .env.example, or run `pnpm env:check`.',
    );
    // Assigned in the constructor rather than as a class field: `name` is
    // inherited from Error, and a field declaration would need an `override`
    // modifier for no benefit.
    this.name = 'ConfigurationError';
    // Restores the prototype chain, which is lost when subclassing a built-in
    // and compiling to a target older than ES2015 semantics. Without it,
    // `instanceof ConfigurationError` returns false.
    Object.setPrototypeOf(this, ConfigurationError.prototype);
  }
}
