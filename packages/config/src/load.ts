import { type AiProvider, type Environment, type LogLevel } from '@lookup-ai/shared';

import { ConfigurationError } from './errors';
import { environmentRefinements, type RawEnvironment } from './schema';
import {
  type AiConfig,
  type AiProviderConfig,
  type AppConfig,
  type ServerConfig,
  type PublicConfig,
} from './types';

/**
 * =============================================================================
 * Configuration loader
 * =============================================================================
 * Parse once, at startup, then freeze. Configuration is a fact about the
 * process, not mutable state.
 *
 * Two properties matter more than anything else here:
 *
 *   1. **Every problem is reported at once.** Configuring a new environment must
 *      be a single pass, not a guess-fix-restart loop. A validator that stops at
 *      the first error turns a ten-variable mistake into ten deploys.
 *
 *   2. **A failure is fatal.** A process that boots without its encryption key
 *      and dies at the first write is strictly worse than one that refuses to
 *      start — the second is a deploy failure, the first is an incident.
 * =============================================================================
 */

/** Shape of what we read. Deliberately not `NodeJS.ProcessEnv` so a caller can
 *  pass a plain object in tests without pulling in Node types. */
export type EnvironmentSource = Readonly<Record<string, string | undefined>>;

/**
 * Formats one Zod issue as a line an operator can act on.
 *
 * The variable name comes first because that is what someone scans for when
 * fixing a `.env` file.
 */
function describeIssue(issue: {
  readonly path: readonly PropertyKey[];
  readonly message: string;
}): string {
  const variable = issue.path.length > 0 ? String(issue.path[0]) : '(root)';
  return `${variable}: ${issue.message}`;
}

/** Builds the per-provider AI configuration, including only configured vendors. */
function buildAiConfig(env: RawEnvironment): AiConfig {
  const providers: Partial<Record<AiProvider, AiProviderConfig>> = {};

  // Only a provider with a key is registered. The orchestrator then treats an
  // absent entry as "not available" and routes elsewhere, rather than
  // discovering the gap at first invocation.
  if (env.ANTHROPIC_API_KEY !== undefined) {
    providers.anthropic = {
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.ANTHROPIC_MODEL ?? 'claude-opus-5',
    };
  }
  if (env.OPENAI_API_KEY !== undefined) {
    providers.openai = { apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL ?? 'gpt-5' };
  }
  if (env.GEMINI_API_KEY !== undefined) {
    providers.gemini = { apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL ?? 'gemini-2.5-pro' };
  }

  return { defaultProvider: env.AI_DEFAULT_PROVIDER, providers };
}

/**
 * `NODE_ENV` has three values; deployment stages have four. `staging` is a
 * deployment concept that Node knows nothing about, so it is derived from the
 * public URL rather than invented.
 */
function resolveEnvironment(env: RawEnvironment): Environment {
  if (env.NODE_ENV !== 'production') return env.NODE_ENV;
  return env.NEXT_PUBLIC_APP_URL.includes('staging') ? 'staging' : 'production';
}

/**
 * Parses and validates the environment, returning a frozen configuration.
 *
 * @param source the environment to read, usually `process.env`
 * @returns the validated configuration, deeply frozen
 * @throws {ConfigurationError} listing EVERY invalid variable
 */
export function loadConfig(source: EnvironmentSource): AppConfig {
  const result = environmentRefinements.safeParse(source);

  if (!result.success) {
    // `issues` is the complete set, not the first failure.
    throw new ConfigurationError(result.error.issues.map(describeIssue));
  }

  const env = result.data;
  const environment = resolveEnvironment(env);

  const server: ServerConfig = {
    environment,
    isProduction: environment === 'production',
    ports: { dashboard: env.PORT, api: env.API_PORT, worker: env.WORKER_PORT },
    database: {
      url: env.DATABASE_URL,
      poolSize: env.DATABASE_POOL_SIZE,
      // TLS is required everywhere except local development, where the Compose
      // instance has no certificate.
      ssl: environment !== 'development' && environment !== 'test',
    },
    redis: {
      url: env.REDIS_URL,
      // Namespaced so a shared Redis cannot collide between environments.
      keyPrefix: `lookup-ai:${environment}`,
    },
    security: {
      jwtSecret: env.JWT_SECRET,
      accessTokenTtl: env.JWT_ACCESS_TOKEN_TTL,
      refreshTokenTtl: env.JWT_REFRESH_TOKEN_TTL,
      sessionSecret: env.NEXTAUTH_SECRET,
      encryptionKey: env.ENCRYPTION_KEY,
    },
    ai: buildAiConfig(env),
    observability: {
      logLevel: env.LOG_LEVEL satisfies LogLevel,
      serviceName: env.OTEL_SERVICE_NAME,
      ...(env.SENTRY_DSN === undefined ? {} : { sentryDsn: env.SENTRY_DSN }),
      ...(env.OTEL_EXPORTER_OTLP_ENDPOINT === undefined
        ? {}
        : { otlpEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT }),
    },
  };

  const publicConfig: PublicConfig = {
    environment,
    appUrl: env.NEXT_PUBLIC_APP_URL,
    apiUrl: env.NEXT_PUBLIC_API_URL,
  };

  // `Object.freeze` is shallow, so each nested object is frozen too. Without
  // this, a stray assignment somewhere would mutate configuration at runtime and
  // produce behaviour that cannot be reproduced from the environment.
  return deepFreeze({ server, public: publicConfig });
}

/**
 * Recursively freezes a configuration object.
 *
 * Typed to return the input type so callers keep their precise types; the cast
 * inside is contained to this one function rather than leaking to call sites.
 */
function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value;

  for (const key of Object.getOwnPropertyNames(value)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return Object.freeze(value);
}

/**
 * The conventional entry point: load from `process.env` and exit non-zero on
 * failure, with a report an operator can act on.
 *
 * Bootstrap files use this rather than `loadConfig` directly, so the
 * "print and exit" behaviour is identical across all three apps.
 *
 * @param source the environment to read
 * @returns the validated configuration
 */
export function loadConfigOrExit(source: EnvironmentSource): AppConfig {
  try {
    return loadConfig(source);
  } catch (error) {
    if (error instanceof ConfigurationError) {
      // Written to stderr directly: the logger itself needs configuration, so it
      // does not exist yet at this point.
      process.stderr.write(`\n${error.message}\n\n`);
      process.exit(1);
    }
    throw error;
  }
}
