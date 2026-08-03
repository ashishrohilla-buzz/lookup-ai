/**
 * =============================================================================
 * Error taxonomy
 * =============================================================================
 * Lives in `@lookup-ai/shared` because the API, the worker and the domain all
 * need the same vocabulary, and this package imports nothing — so an error class
 * can be thrown from domain code without dragging a framework in.
 *
 * Every error carries three machine-readable properties. They are what let the
 * retry policy, the HTTP mapper and the alerting rules all make decisions
 * without string-matching a message — see docs/error-handling.md.
 * =============================================================================
 */

/**
 * How the system should respond to an error, decided by the error itself rather
 * than at each call site. One policy, applied consistently.
 */
export type Retryability =
  | 'retryable' // transient: retry with exponential backoff
  | 'retryable-after' // retry, but honour a specific delay (429)
  | 'fatal' // will never succeed: do not retry, dead-letter it
  | 'needs-action'; // a human must intervene (reauthorise, fix config)

/** Structured, non-secret context attached to an error for logging. */
export type ErrorContext = Readonly<Record<string, unknown>>;

/**
 * Base class for every error the platform raises deliberately.
 *
 * `abstract` so nobody throws a bare `AppError`: an error must always identify
 * its kind, because that is what the mapper and the retry policy branch on.
 */
export abstract class AppError extends Error {
  /** Stable, greppable, safe to expose to a client. Never reword these — clients
   *  and dashboards branch on them. */
  public abstract readonly code: string;

  /** Drives the retry policy. */
  public abstract readonly retryability: Retryability;

  /** Structured context for logs. MUST contain no secrets. */
  public readonly context: ErrorContext;

  protected constructor(
    message: string,
    context: ErrorContext = {},
    options?: { cause?: unknown },
  ) {
    super(message, options);
    // `new.target.name` gives the concrete subclass name rather than "AppError".
    this.name = new.target.name;
    this.context = context;
    // Restores the prototype chain, lost when subclassing a built-in. Without
    // it, `instanceof` returns false and every mapper falls through to 500.
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

// --- Client-caused ----------------------------------------------------------

/** One field-level validation failure, reported in the API's `errors` extension. */
export interface FieldError {
  readonly field: string;
  readonly code: string;
  readonly message: string;
}

/** Input failed validation. Carries per-field detail so the API can report every
 *  problem at once rather than first-failure-only. */
export class ValidationError extends AppError {
  public readonly code = 'validation_failed';
  public readonly retryability = 'fatal';

  public constructor(
    public readonly fieldErrors: readonly FieldError[],
    context: ErrorContext = {},
  ) {
    super(`Validation failed for ${String(fieldErrors.length)} field(s)`, context);
  }
}

export class AuthenticationError extends AppError {
  public readonly code = 'authentication_required';
  public readonly retryability = 'fatal';

  public constructor(message = 'Authentication is required', context: ErrorContext = {}) {
    super(message, context);
  }
}

export class AuthorisationError extends AppError {
  public readonly code = 'permission_denied';
  public readonly retryability = 'fatal';

  public constructor(permission: string, context: ErrorContext = {}) {
    super(`Missing required permission: ${permission}`, { ...context, permission });
  }
}

/**
 * A resource does not exist, or is not visible to this tenant.
 *
 * Deliberately does not distinguish the two: a different response for
 * "exists but not yours" is an enumeration oracle.
 */
export class NotFoundError extends AppError {
  public readonly code = 'resource_not_found';
  public readonly retryability = 'fatal';

  public constructor(resource: string, context: ErrorContext = {}) {
    super(`${resource} was not found`, { ...context, resource });
  }
}

export class ConflictError extends AppError {
  public readonly code = 'conflict';
  public readonly retryability = 'fatal';

  public constructor(message: string, context: ErrorContext = {}) {
    super(message, context);
  }
}

// --- Ours -------------------------------------------------------------------

export class InfrastructureError extends AppError {
  public readonly code = 'infrastructure_error';
  public readonly retryability = 'retryable';

  public constructor(message: string, context: ErrorContext = {}, options?: { cause?: unknown }) {
    super(message, context, options);
  }
}

/** Our own rate limit, applied to a caller. Distinct from a vendor's. */
export class RateLimitedError extends AppError {
  public readonly code = 'rate_limited';
  public readonly retryability = 'retryable-after';

  public constructor(
    public readonly retryAfterSeconds: number,
    context: ErrorContext = {},
  ) {
    super('Rate limit exceeded', { ...context, retryAfterSeconds });
  }
}

// --- Vendor-caused ----------------------------------------------------------

/** Base for anything a third-party system caused. */
export abstract class VendorError extends AppError {
  protected constructor(
    public readonly provider: string,
    message: string,
    context: ErrorContext = {},
    options?: { cause?: unknown },
  ) {
    super(message, { ...context, provider }, options);
  }
}

/** The vendor rate-limited us. */
export class VendorRateLimitedError extends VendorError {
  public readonly code = 'vendor_rate_limited';
  public readonly retryability = 'retryable-after';

  public constructor(
    provider: string,
    /** From `Retry-After` where the vendor sends one. Several do not. */
    public readonly retryAfterSeconds: number | null,
    context: ErrorContext = {},
  ) {
    super(provider, `${provider} rate limit reached`, { ...context, retryAfterSeconds });
  }
}

/**
 * The grant was revoked, expired, or lacks a required scope.
 *
 * `needs-action`, never retryable: retrying cannot help, and surfacing this as a
 * 500 is exactly what makes integrations "randomly stop working" from a
 * customer's point of view.
 */
export class ReauthorisationRequiredError extends VendorError {
  public readonly code = 'integration_reauthorisation_required';
  public readonly retryability = 'needs-action';

  public constructor(provider: string, context: ErrorContext = {}) {
    super(provider, `${provider} needs to be reconnected`, context);
  }
}

export class VendorUnavailableError extends VendorError {
  public readonly code = 'upstream_unavailable';
  public readonly retryability = 'retryable';

  public constructor(provider: string, status?: number, context: ErrorContext = {}) {
    super(provider, `${provider} is unavailable`, {
      ...context,
      ...(status === undefined ? {} : { upstreamStatus: status }),
    });
  }
}

export class VendorTimeoutError extends VendorError {
  public readonly code = 'upstream_timeout';
  public readonly retryability = 'retryable';

  public constructor(provider: string, timeoutMs: number, context: ErrorContext = {}) {
    super(provider, `${provider} did not respond within ${String(timeoutMs)}ms`, {
      ...context,
      timeoutMs,
    });
  }
}

/**
 * The vendor's response did not match the shape we parse.
 *
 * `fatal` — retrying an unchanged mapper against an unchanged response cannot
 * succeed. This one should page us rather than the customer: it means the vendor
 * changed their API.
 */
export class VendorContractError extends VendorError {
  public readonly code = 'upstream_contract_changed';
  public readonly retryability = 'fatal';

  public constructor(provider: string, detail: string, context: ErrorContext = {}) {
    super(provider, `${provider} returned an unexpected response: ${detail}`, context);
  }
}

// --- AI ---------------------------------------------------------------------

export class BudgetExceededError extends AppError {
  public readonly code = 'ai_budget_exceeded';
  public readonly retryability = 'needs-action';

  public constructor(context: ErrorContext = {}) {
    super('AI usage budget exceeded', context);
  }
}

export class AiUnavailableError extends AppError {
  public readonly code = 'ai_unavailable';
  public readonly retryability = 'retryable';

  public constructor(
    message = 'No AI provider is currently available',
    context: ErrorContext = {},
  ) {
    super(message, context);
  }
}

// --- Helpers ----------------------------------------------------------------

/** Narrowing helper, so callers do not need `instanceof` chains. */
export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

/**
 * Exhaustiveness guard for `switch` statements over unions.
 *
 * Adding a case to a union makes every switch that does not handle it a compile
 * error, which is the point.
 */
export function assertNever(value: never): never {
  throw new Error(`Unhandled case: ${JSON.stringify(value)}`);
}
