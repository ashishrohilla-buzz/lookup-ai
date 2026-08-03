import { z } from 'zod';

import { AI_PROVIDERS } from '@lookup-ai/shared';

/**
 * =============================================================================
 * Environment schema
 * =============================================================================
 * Mirrors `.env.example`. The template is the human-facing documentation; this
 * is the machine-checked contract. They must stay in step — `pnpm env:check`
 * guards the template, and this schema guards the runtime.
 *
 * DESIGN NOTES
 *   * Everything arrives as a string. Coercion happens HERE, once, so the rest
 *     of the codebase deals in `number` and `boolean` rather than parsing at
 *     each call site.
 *   * Optional means "the platform runs without it, with a feature disabled" —
 *     not "we forgot to require it". Each optional field says which feature it
 *     unlocks.
 *   * Secrets carry a minimum length. A truncated or placeholder key is a
 *     configuration error we can catch at startup rather than at first use.
 * =============================================================================
 */

/** Trimmed non-empty string. Whitespace-only env vars are a classic copy-paste
 *  artefact and must not pass as "present". */
const requiredString = (label: string): z.ZodString =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(1, `${label} must not be empty`);

/** A secret with a minimum entropy floor expressed as length. */
const secret = (label: string, minLength: number): z.ZodString =>
  requiredString(label).min(
    minLength,
    `${label} must be at least ${String(minLength)} characters (generate with: openssl rand -base64 48)`,
  );

/** Optional string that treats "" as absent — `.env` files are full of empty
 *  placeholder lines, and an empty string is not a value. */
const optionalString = z
  .string()
  .trim()
  .transform((value) => (value === '' ? undefined : value))
  .optional();

/**
 * Bounded integer parsed from an optional string.
 *
 * Implemented as a validating transform rather than
 * `.pipe(z.coerce.number())`: in Zod 4 the coercion schemas accept `unknown`,
 * so piping a `string` into one is a type error — and coercion would also
 * silently accept `"12abc"` as `12`, which is precisely the kind of quiet
 * misconfiguration this schema exists to catch.
 */
const boundedInt = (
  label: string,
  fallback: number,
  min: number,
  max: number,
): z.ZodType<number, string | undefined> =>
  z
    .string()
    .optional()
    .transform((value, ctx) => {
      const raw = value === undefined || value.trim() === '' ? String(fallback) : value.trim();

      // Number() rejects "12abc" (NaN) where parseInt would accept it.
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
        ctx.addIssue({
          code: 'custom',
          message: `${label} must be an integer between ${String(min)} and ${String(max)} (received "${raw}")`,
        });
        return z.NEVER;
      }
      return parsed;
    });

const port = (label: string, fallback: number): z.ZodType<number, string | undefined> =>
  boundedInt(label, fallback, 1, 65_535);

const positiveInt = (label: string, fallback: number): z.ZodType<number, string | undefined> =>
  boundedInt(label, fallback, 1, Number.MAX_SAFE_INTEGER);

/** A URL that must be absolute. Relative URLs silently break OAuth callbacks. */
const absoluteUrl = (label: string): z.ZodString =>
  requiredString(label).regex(/^https?:\/\//u, `${label} must be an absolute http(s) URL`);

/**
 * A base64-encoded 32-byte key for AES-256-GCM.
 *
 * Validated by decoded LENGTH, not by string length: base64 of 32 bytes is 44
 * characters, but checking the string would accept 44 characters of invalid
 * base64 and fail later inside the cipher — at which point every connector
 * credential is undecryptable and the error is far from its cause.
 */
const base64Key32 = requiredString('ENCRYPTION_KEY').refine((value) => {
  try {
    return Buffer.from(value, 'base64').length === 32;
  } catch {
    return false;
  }
}, 'ENCRYPTION_KEY must be exactly 32 bytes, base64-encoded (generate with: openssl rand -base64 32)');

/** `postgresql://` or `postgres://`. A wrong scheme here is a confusing driver
 *  error much later. */
const postgresUrl = requiredString('DATABASE_URL').regex(
  /^postgres(ql)?:\/\//u,
  'DATABASE_URL must start with postgresql:// or postgres://',
);

const redisUrl = requiredString('REDIS_URL').regex(
  /^rediss?:\/\//u,
  'REDIS_URL must start with redis:// or rediss://',
);

/**
 * The full environment contract.
 *
 * `strip` (Zod's default for objects) rather than `strict`: the process
 * environment always contains hundreds of unrelated variables (`PATH`, `HOME`,
 * CI injections), so rejecting unknown keys would make startup impossible.
 */
export const environmentSchema = z.object({
  // --- Runtime --------------------------------------------------------------
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  PORT: port('PORT', 3000),
  API_PORT: port('API_PORT', 4000),
  WORKER_PORT: port('WORKER_PORT', 4100),
  NEXT_PUBLIC_APP_URL: absoluteUrl('NEXT_PUBLIC_APP_URL'),
  NEXT_PUBLIC_API_URL: absoluteUrl('NEXT_PUBLIC_API_URL'),

  // --- Datastores -----------------------------------------------------------
  DATABASE_URL: postgresUrl,
  DATABASE_POOL_SIZE: positiveInt('DATABASE_POOL_SIZE', 10),
  REDIS_URL: redisUrl,

  // --- Security -------------------------------------------------------------
  // 32 characters is the floor for a signing secret; the template suggests
  // `openssl rand -base64 48`, which yields 64.
  JWT_SECRET: secret('JWT_SECRET', 32),
  JWT_ACCESS_TOKEN_TTL: requiredString('JWT_ACCESS_TOKEN_TTL').default('15m'),
  JWT_REFRESH_TOKEN_TTL: requiredString('JWT_REFRESH_TOKEN_TTL').default('30d'),
  NEXTAUTH_SECRET: secret('NEXTAUTH_SECRET', 32),
  ENCRYPTION_KEY: base64Key32,

  // --- AI providers (all optional: the platform runs with one configured) ---
  AI_DEFAULT_PROVIDER: z.enum(AI_PROVIDERS).default('anthropic'),
  ANTHROPIC_API_KEY: optionalString,
  ANTHROPIC_MODEL: optionalString,
  OPENAI_API_KEY: optionalString,
  OPENAI_MODEL: optionalString,
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: optionalString,

  // --- Observability (optional in development) ------------------------------
  SENTRY_DSN: optionalString,
  OTEL_EXPORTER_OTLP_ENDPOINT: optionalString,
  OTEL_SERVICE_NAME: requiredString('OTEL_SERVICE_NAME').default('lookup-ai'),
});

/**
 * The parsed, coerced environment.
 *
 * Named `RawEnvironment` rather than `Environment` on purpose: `@lookup-ai/shared`
 * already exports `Environment` for the deployment-stage union
 * (`development | test | staging | production`). Two different meanings for one
 * name is exactly the kind of collision that produces a confusing import.
 */
export type RawEnvironment = z.infer<typeof environmentSchema>;

/**
 * Cross-field rules that a per-field schema cannot express.
 *
 * Kept separate from the object schema so each rule reads as a sentence and can
 * be tested in isolation.
 */
export const environmentRefinements = environmentSchema.superRefine((env, ctx) => {
  // The chosen default provider must actually be configured, or every AI
  // feature fails at first use with an opaque vendor error.
  const providerKeys: Record<(typeof AI_PROVIDERS)[number], string | undefined> = {
    anthropic: env.ANTHROPIC_API_KEY,
    openai: env.OPENAI_API_KEY,
    gemini: env.GEMINI_API_KEY,
  };

  if (providerKeys[env.AI_DEFAULT_PROVIDER] === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['AI_DEFAULT_PROVIDER'],
      message:
        `AI_DEFAULT_PROVIDER is "${env.AI_DEFAULT_PROVIDER}" but its API key is not set. ` +
        `Set the matching key, or change AI_DEFAULT_PROVIDER to a configured provider.`,
    });
  }

  // Production must not run with development defaults. These are the values a
  // developer copies from the template and forgets — and the failure mode is a
  // signing secret that is public knowledge.
  if (env.NODE_ENV === 'production') {
    if (env.NEXT_PUBLIC_APP_URL.includes('localhost')) {
      ctx.addIssue({
        code: 'custom',
        path: ['NEXT_PUBLIC_APP_URL'],
        message: 'NEXT_PUBLIC_APP_URL must not point at localhost when NODE_ENV=production',
      });
    }
    if (env.DATABASE_URL.includes('lookup_ai_dev_password')) {
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL still contains the development password from docker-compose.yml',
      });
    }
  }
});
