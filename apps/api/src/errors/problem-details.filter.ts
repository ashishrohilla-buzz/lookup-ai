import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import { type Request, type Response } from 'express';

import { getCorrelation, type Logger } from '@lookup-ai/logger';
import {
  AppError,
  AuthenticationError,
  AuthorisationError,
  BudgetExceededError,
  ConflictError,
  NotFoundError,
  RateLimitedError,
  ReauthorisationRequiredError,
  ValidationError,
  VendorContractError,
  VendorRateLimitedError,
  VendorTimeoutError,
  VendorUnavailableError,
} from '@lookup-ai/shared';

import { LOGGER } from '../observability/tokens';

/** Base for the documented `type` URIs. Clients branch on these. */
const ERROR_DOCS_BASE = 'https://docs.lookup-ai.example/errors';

/** RFC 9457 media type. Not `application/json`. */
const PROBLEM_JSON = 'application/problem+json';

/** One field-level failure, reported in the `errors` extension. */
interface FieldProblem {
  readonly field: string;
  readonly code: string;
  readonly message: string;
}

/** An RFC 9457 problem-details document. */
interface ProblemDetails {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail: string;
  readonly instance: string;
  readonly requestId: string;
  readonly errors?: readonly FieldProblem[];
}

/** How an error maps to the wire. */
interface Mapping {
  readonly status: number;
  readonly slug: string;
  readonly title: string;
  /** Whether the error's own message may be shown to the client. False for
   *  anything that could carry internal detail. */
  readonly exposeMessage: boolean;
}

/**
 * =============================================================================
 * Problem-details exception filter
 * =============================================================================
 * The single place internal errors become HTTP responses. Domain code never
 * knows an HTTP status; this filter owns that translation — see
 * docs/error-handling.md §5.
 *
 * Two invariants:
 *
 *   1. **Nothing internal escapes.** No stack trace, SQL fragment, hostname or
 *      vendor response body reaches a client. Leaking those is information
 *      disclosure, not a debugging convenience.
 *
 *   2. **Every response carries `requestId`.** It is the handle that turns a
 *      support conversation into one log query instead of an hour of archaeology.
 * =============================================================================
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  public constructor(@Inject(LOGGER) private readonly logger: Logger) {}

  public catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const requestId = getCorrelation().requestId ?? 'unknown';
    const problem = this.toProblem(exception, request, requestId);

    this.logException(exception, problem);

    // `Retry-After` is mandatory on 429 and 503 — a client without it can only
    // guess, and guessing means retrying too fast.
    const retryAfter = this.resolveRetryAfter(exception);
    if (retryAfter !== null) {
      response.setHeader('Retry-After', String(retryAfter));
    }

    response.status(problem.status).type(PROBLEM_JSON).json(problem);
  }

  private toProblem(exception: unknown, request: Request, requestId: string): ProblemDetails {
    const mapping = this.resolveMapping(exception);

    const detail =
      mapping.exposeMessage && exception instanceof Error
        ? exception.message
        : this.genericDetail(mapping.status);

    return {
      type: `${ERROR_DOCS_BASE}/${mapping.slug}`,
      title: mapping.title,
      status: mapping.status,
      detail,
      instance: request.originalUrl,
      requestId,
      ...(exception instanceof ValidationError ? { errors: exception.fieldErrors } : {}),
    };
  }

  /**
   * Maps an error to its wire representation.
   *
   * Ordered most-specific first: `VendorRateLimitedError` extends `VendorError`
   * extends `AppError`, so a broad check placed early would swallow it.
   */
  private resolveMapping(exception: unknown): Mapping {
    if (exception instanceof ValidationError) {
      return {
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        slug: 'validation-failed',
        title: 'Validation failed',
        exposeMessage: true,
      };
    }
    if (exception instanceof AuthenticationError) {
      return {
        status: HttpStatus.UNAUTHORIZED,
        slug: 'authentication-required',
        title: 'Authentication required',
        exposeMessage: true,
      };
    }
    if (exception instanceof AuthorisationError) {
      return {
        status: HttpStatus.FORBIDDEN,
        slug: 'permission-denied',
        title: 'Permission denied',
        exposeMessage: true,
      };
    }
    if (exception instanceof NotFoundError) {
      return {
        status: HttpStatus.NOT_FOUND,
        slug: 'resource-not-found',
        title: 'Resource not found',
        exposeMessage: true,
      };
    }
    if (exception instanceof ReauthorisationRequiredError) {
      // 409, not 401: the CALLER is authenticated; the integration is not.
      return {
        status: HttpStatus.CONFLICT,
        slug: 'integration-reauthorisation-required',
        title: 'Integration needs reconnecting',
        exposeMessage: true,
      };
    }
    if (exception instanceof ConflictError) {
      return {
        status: HttpStatus.CONFLICT,
        slug: 'conflict',
        title: 'Conflict',
        exposeMessage: true,
      };
    }
    if (exception instanceof RateLimitedError || exception instanceof VendorRateLimitedError) {
      return {
        status: HttpStatus.TOO_MANY_REQUESTS,
        slug: 'rate-limited',
        title: 'Rate limit exceeded',
        exposeMessage: true,
      };
    }
    if (exception instanceof BudgetExceededError) {
      return {
        status: HttpStatus.TOO_MANY_REQUESTS,
        slug: 'ai-budget-exceeded',
        title: 'AI budget exceeded',
        exposeMessage: true,
      };
    }
    if (exception instanceof VendorTimeoutError) {
      return {
        status: HttpStatus.GATEWAY_TIMEOUT,
        slug: 'upstream-timeout',
        title: 'Upstream timed out',
        exposeMessage: true,
      };
    }
    if (exception instanceof VendorContractError) {
      // Exposing the vendor's raw response here would leak their payload; the
      // detail is logged for us and paged on instead.
      return {
        status: HttpStatus.BAD_GATEWAY,
        slug: 'upstream-contract-changed',
        title: 'Upstream returned an unexpected response',
        exposeMessage: false,
      };
    }
    if (exception instanceof VendorUnavailableError) {
      return {
        status: HttpStatus.BAD_GATEWAY,
        slug: 'upstream-unavailable',
        title: 'Upstream unavailable',
        exposeMessage: true,
      };
    }

    // Nest's own exceptions (including the 404 for an unmatched route).
    if (exception instanceof HttpException) {
      // `getStatus()` returns a plain number, so comparing it against the
      // HttpStatus enum directly is an unsafe-enum-comparison. Widening the enum
      // member to a number makes the comparison well-typed.
      const status = exception.getStatus();
      const isNotFound = status === Number(HttpStatus.NOT_FOUND);
      return {
        status,
        slug: isNotFound ? 'resource-not-found' : 'request-failed',
        title: isNotFound ? 'Resource not found' : 'Request failed',
        // Nest's messages are framework-authored and safe (e.g. "Cannot GET /x").
        exposeMessage: true,
      };
    }

    // Anything unmapped — including a bare AppError subclass we have not listed —
    // becomes a generic 500 with its detail suppressed.
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      slug: 'internal-error',
      title: 'Internal server error',
      exposeMessage: false,
    };
  }

  /** Client-safe text for a status whose real message must not be exposed. */
  private genericDetail(status: number): string {
    return status >= 500
      ? 'An unexpected error occurred. Quote the request id when contacting support.'
      : 'The request could not be completed.';
  }

  private resolveRetryAfter(exception: unknown): number | null {
    if (exception instanceof RateLimitedError) return exception.retryAfterSeconds;
    if (exception instanceof VendorRateLimitedError) {
      // Several vendors omit Retry-After; fall back to a conservative default
      // rather than inviting an immediate retry.
      return exception.retryAfterSeconds ?? 60;
    }
    return null;
  }

  /**
   * Logs once, at the level the outcome deserves.
   *
   * A 4xx is the client's problem and must not inflate our error rate; a 5xx is
   * ours and must be visible.
   */
  private logException(exception: unknown, problem: ProblemDetails): void {
    const context = {
      code: exception instanceof AppError ? exception.code : 'unmapped',
      status: problem.status,
      route: problem.instance,
      ...(exception instanceof AppError ? exception.context : {}),
    };

    if (problem.status >= 500) {
      this.logger.error('Unhandled request failure', exception, context);
    } else {
      this.logger.warn('Request rejected', context);
    }
  }
}
