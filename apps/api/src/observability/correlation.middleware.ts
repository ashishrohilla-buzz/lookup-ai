import { randomUUID } from 'node:crypto';

import { Inject, Injectable, type NestMiddleware } from '@nestjs/common';
import { type NextFunction, type Request, type Response } from 'express';

import { type Logger } from '@lookup-ai/logger';
import { runWithCorrelation } from '@lookup-ai/logger';

import { LOGGER } from './tokens';

/** Header used to accept and echo a correlation id. */
export const REQUEST_ID_HEADER = 'x-lookup-request-id';

/** Client-supplied ids are length-capped and character-restricted: the value is
 *  echoed in a response header and written to logs, so an unbounded string is a
 *  log-injection and header-smuggling vector. */
const CLIENT_REQUEST_ID_PATTERN = /^[\w.:-]{1,128}$/u;

/**
 * =============================================================================
 * Correlation middleware
 * =============================================================================
 * Establishes the correlation scope for every request, so that a single
 * identifier ties a user action to every downstream log record — including ones
 * emitted by the worker after a job is enqueued.
 *
 * Runs FIRST, before anything that might log or fail. A request that errors
 * inside authentication still needs a request id, because that is the id the
 * customer quotes to support.
 * =============================================================================
 */
@Injectable()
export class CorrelationMiddleware implements NestMiddleware {
  public constructor(@Inject(LOGGER) private readonly logger: Logger) {}

  public use(request: Request, response: Response, next: NextFunction): void {
    const requestId = this.resolveRequestId(request);

    // Echoed so a customer can quote it, and so a client can correlate its own
    // logs with ours.
    response.setHeader(REQUEST_ID_HEADER, requestId);

    const startedAt = process.hrtime.bigint();

    runWithCorrelation({ requestId }, () => {
      // `finish` rather than `close`: `close` also fires when a client
      // disconnects mid-response, which would report a misleading status.
      response.once('finish', () => {
        const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;

        // One record per request, at the end, with the outcome. Logging on the
        // way in as well would double the volume for no diagnostic gain.
        const context = {
          method: request.method,
          // `route.path` is the TEMPLATE (`/v1/projects/:id`), not the concrete
          // URL. Concrete URLs explode log and metric cardinality.
          route: this.resolveRoute(request),
          statusCode: response.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
        };

        if (response.statusCode >= 500) {
          this.logger.error('Request failed', undefined, context);
        } else if (response.statusCode >= 400) {
          // A 4xx is the client's problem, not an incident. Logging it as
          // `error` would destroy the meaning of our error rate.
          this.logger.warn('Request rejected', context);
        } else {
          this.logger.info('Request completed', context);
        }
      });

      next();
    });
  }

  /**
   * Accepts a client-supplied id when it is safe, otherwise generates one.
   *
   * Trusting an arbitrary client header would let a caller inject newlines into
   * our logs or poison correlation by reusing one id across unrelated requests.
   */
  private resolveRequestId(request: Request): string {
    const supplied = request.headers[REQUEST_ID_HEADER];
    const candidate = Array.isArray(supplied) ? supplied[0] : supplied;

    if (candidate !== undefined && CLIENT_REQUEST_ID_PATTERN.test(candidate)) {
      return candidate;
    }
    return `req_${randomUUID()}`;
  }

  /** Route template where Express has matched one, else a coarse fallback. */
  private resolveRoute(request: Request): string {
    const route = (request as { route?: { path?: string } }).route;
    return route?.path ?? request.path;
  }
}
