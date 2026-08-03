import { type AiProvider, type Environment, type LogLevel } from '@lookup-ai/shared';

/**
 * =============================================================================
 * Configuration contract
 * =============================================================================
 * THE CENTRAL DESIGN DECISION HERE IS THE SPLIT.
 *
 * `ServerConfig` contains secrets. `PublicConfig` contains only values that are
 * safe in a browser bundle. They are separate TYPES, reachable through separate
 * exports, so importing configuration into client-side code cannot pull a
 * secret along with it.
 *
 * A single `AppConfig` object with a `secrets` field would rely on every
 * developer remembering not to import it — which is not a control, it is a hope.
 * =============================================================================
 */

/** Connection settings for the primary relational store. */
export interface DatabaseConfig {
  /** Full connection URL. A secret: never logged, never serialised. */
  readonly url: string;
  /** Upper bound on pooled connections. Must be coordinated with PostgreSQL's
   *  own `max_connections` across ALL replicas, or the pool exhausts the server
   *  rather than queueing politely. */
  readonly poolSize: number;
  /** Whether TLS is required. Always true outside local development and test. */
  readonly ssl: boolean;
}

/** Connection settings for Redis (cache, rate limiting, job queue). */
export interface RedisConfig {
  readonly url: string;
  /** Prefix applied to every key, so environments sharing an instance cannot
   *  collide. */
  readonly keyPrefix: string;
}

/** Token and session settings. Every value here is a secret. */
export interface SecurityConfig {
  readonly jwtSecret: string;
  readonly accessTokenTtl: string;
  readonly refreshTokenTtl: string;
  readonly sessionSecret: string;
  /** AES-256-GCM key, base64. Rotating it requires re-encrypting every stored
   *  connector credential — see docs/deployment.md. */
  readonly encryptionKey: string;
}

/** Settings for a single AI vendor. */
export interface AiProviderConfig {
  readonly apiKey: string;
  readonly model: string;
}

/** The AI orchestration layer's configuration. */
export interface AiConfig {
  readonly defaultProvider: AiProvider;
  /** Partial by design: the platform must run with only one provider
   *  configured. Deployments differ, and some customers mandate a single vendor
   *  for data-residency or procurement reasons. */
  readonly providers: Partial<Record<AiProvider, AiProviderConfig>>;
}

/** Observability settings. All exporters optional in local development. */
export interface ObservabilityConfig {
  readonly logLevel: LogLevel;
  /** Service name attached to every log record and span — how you tell API logs
   *  from worker logs in a shared aggregator. */
  readonly serviceName: string;
  readonly sentryDsn?: string;
  readonly otlpEndpoint?: string;
}

/** Ports each app binds to locally. */
export interface PortConfig {
  readonly dashboard: number;
  readonly api: number;
  readonly worker: number;
}

/**
 * Server-side configuration. **Contains secrets — never import into client code.**
 *
 * The API and worker consume this. The dashboard consumes it only in Server
 * Components and Route Handlers, never in anything marked `'use client'`.
 */
export interface ServerConfig {
  readonly environment: Environment;
  readonly isProduction: boolean;
  readonly ports: PortConfig;
  readonly database: DatabaseConfig;
  readonly redis: RedisConfig;
  readonly security: SecurityConfig;
  readonly ai: AiConfig;
  readonly observability: ObservabilityConfig;
}

/**
 * Configuration that is safe to ship to a browser.
 *
 * Everything here is already public: it appears in URLs the user can read. If a
 * value could not be printed in a customer's browser console, it does not belong
 * in this interface.
 */
export interface PublicConfig {
  readonly environment: Environment;
  readonly appUrl: string;
  readonly apiUrl: string;
}

/** The complete validated configuration for a running process. */
export interface AppConfig {
  readonly server: ServerConfig;
  readonly public: PublicConfig;
}

/**
 * Marker for a value that must never appear in a log line, an error message, a
 * trace attribute or an API response.
 *
 * Phase 2 pairs this with a serialiser that refuses to stringify anything
 * branded `Secret`, making redaction a type-level guarantee rather than a
 * code-review habit.
 */
export type Secret<T extends string = string> = T & { readonly __secret: true };
