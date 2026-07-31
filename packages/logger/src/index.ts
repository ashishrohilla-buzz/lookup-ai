import { type LogLevel } from '@lookup-ai/shared';

/**
 * =============================================================================
 * @lookup-ai/logger — logging contract
 * =============================================================================
 * WHY AN INTERFACE BEFORE AN IMPLEMENTATION
 *   Logging is the one dependency that reaches into every layer, including the
 *   domain. If application code imports a concrete logger (Pino, Winston, the
 *   Nest logger), that library becomes un-replaceable and the domain becomes
 *   untestable without it. So the contract is defined here — a port, in Clean
 *   Architecture terms — and the adapter is injected. Swapping the backend later
 *   is then a one-file change, not a repo-wide sweep.
 *
 * WHY STRUCTURED, NOT `console.log`
 *   A platform whose whole job is pulling data from a dozen third-party APIs
 *   lives or dies by its ability to answer "which tenant, which connector, which
 *   request, and what did the vendor actually return?". That requires machine
 *   queryable JSON with stable field names — not interpolated strings.
 *
 * PHASE 0 SCOPE
 *   Types and constants only. No implementation, no dependency on a logging
 *   library. Phase 1 adds the Pino-based adapter, request-scoped child loggers
 *   via AsyncLocalStorage, and automatic redaction.
 * =============================================================================
 */

/**
 * Structured metadata attached to a log record.
 *
 * `unknown` rather than `any` for the value type: the logger serialises whatever
 * it is given, but callers cannot then perform unchecked operations on it — the
 * exact property that makes `any` unsafe.
 */
export type LogContext = Readonly<Record<string, unknown>>;

/**
 * Field names that MUST be redacted before a record leaves the process.
 *
 * Declared as data rather than handled ad hoc so redaction is auditable: a
 * reviewer can see the complete list in one place, and a test can assert that
 * every one of them is stripped.
 */
export const REDACTED_FIELDS = [
  'password',
  'token',
  'accessToken',
  'refreshToken',
  'apiKey',
  'api_key',
  'authorization',
  'cookie',
  'secret',
  'clientSecret',
  'privateKey',
  'jwt',
  'sessionId',
] as const;

/** Placeholder written in place of a redacted value. Constant so log-processing
 *  pipelines can match on it reliably. */
export const REDACTION_PLACEHOLDER = '[REDACTED]';

/**
 * Correlation fields that should be present on every record inside a request or
 * job. They are what makes a distributed trace reconstructable from logs alone.
 */
export interface LogCorrelation {
  /** Unique per inbound request or job execution. */
  readonly requestId?: string;
  /** W3C trace context id, when tracing is enabled (Phase 18). */
  readonly traceId?: string;
  /** Tenant/organisation the work belongs to. Essential for multi-tenant
   *  debugging, and for proving isolation during an audit. */
  readonly tenantId?: string;
  /** Acting user, where one exists (absent for scheduled jobs). */
  readonly userId?: string;
}

/**
 * The logging port. Every layer depends on THIS, never on a concrete logger.
 *
 * Signature note: `(message, context?)` rather than `(...args)` — a fixed shape
 * is what guarantees the output is parseable, and it prevents the gradual slide
 * back into string interpolation.
 */
export interface Logger {
  /** Extremely verbose; local debugging only. */
  readonly trace: (message: string, context?: LogContext) => void;
  /** Developer-facing detail. Off in production by default. */
  readonly debug: (message: string, context?: LogContext) => void;
  /** Notable, expected events: a connector synced, a job completed. */
  readonly info: (message: string, context?: LogContext) => void;
  /** Something recoverable that a human should eventually look at. */
  readonly warn: (message: string, context?: LogContext) => void;
  /** A failed operation. Always pass the `Error` so the stack is preserved. */
  readonly error: (message: string, error?: unknown, context?: LogContext) => void;
  /** The process cannot continue. Expect a crash and a restart. */
  readonly fatal: (message: string, error?: unknown, context?: LogContext) => void;

  /**
   * Derives a logger that automatically includes `bindings` on every record.
   *
   * This is the feature that makes correlation practical: create one child at
   * the start of a request or job, pass it down, and every downstream log line
   * carries the identifiers without any call site repeating them.
   */
  readonly child: (bindings: LogContext & LogCorrelation) => Logger;
}

/** Options accepted by the Phase 1 logger factory. */
export interface LoggerOptions {
  /** Minimum level to emit. Anything below it is dropped without formatting
   *  cost, which is why this is a construction-time decision. */
  readonly level: LogLevel;
  /** Service name attached to every record — how you tell API logs from worker
   *  logs in a shared aggregator. */
  readonly serviceName: string;
  /** Human-readable colourised output for local development; JSON everywhere
   *  else. Never enable pretty-printing in production: it is slow and breaks
   *  log ingestion. */
  readonly pretty: boolean;
  /** Additional field names to redact, merged with `REDACTED_FIELDS`. */
  readonly redact?: readonly string[];
}

/**
 * Numeric severity per level, matching the syslog-derived convention used by
 * Pino and most log aggregators.
 *
 * Numbers (not string comparison) are what make level filtering a cheap integer
 * compare on the hot path, and they sort correctly in log-search backends.
 */
export const LOG_LEVEL_SEVERITY: Readonly<Record<LogLevel, number>> = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
  fatal: 60,
};
