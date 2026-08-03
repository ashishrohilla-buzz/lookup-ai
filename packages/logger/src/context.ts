import { AsyncLocalStorage } from 'node:async_hooks';

import { type LogContext, type LogCorrelation } from './contract';

/**
 * =============================================================================
 * Correlation context
 * =============================================================================
 * THE PROBLEM THIS SOLVES
 *   Every log record inside a request should carry `requestId` and `tenantId`.
 *   Threading a logger through every function signature to achieve that is
 *   invasive — it changes the shape of code that has nothing to do with logging,
 *   and it is the reason teams give up and log without correlation.
 *
 *   `AsyncLocalStorage` carries the identifiers implicitly across await points,
 *   so a function twelve frames deep logs with full correlation while taking no
 *   logger parameter at all.
 *
 * WHY NOT A MODULE-LEVEL MUTABLE VARIABLE
 *   Node handles many requests concurrently on one thread. A shared variable
 *   would leak request A's `tenantId` into request B's logs — which in a
 *   multi-tenant product is a data-labelling bug with audit consequences, not
 *   just a cosmetic one.
 * =============================================================================
 */

export type CorrelationContext = LogContext & LogCorrelation;

const storage = new AsyncLocalStorage<CorrelationContext>();

/**
 * Runs `callback` with the given correlation context attached.
 *
 * Called once at a boundary — an inbound HTTP request, or a job being consumed.
 * Everything downstream inherits it automatically.
 *
 * @param context identifiers to attach to every record inside the callback
 * @param callback the work to run
 * @returns whatever the callback returns
 */
export function runWithCorrelation<T>(context: CorrelationContext, callback: () => T): T {
  // Merge rather than replace, so a nested scope can add without discarding
  // what an outer scope established.
  const merged = { ...getCorrelation(), ...context };
  return storage.run(merged, callback);
}

/**
 * Returns the current correlation context, or an empty object outside one.
 *
 * Deliberately returns `{}` rather than throwing: logging must never fail
 * because it was called from an unexpected place. A record with no `requestId`
 * is worth strictly more than an exception thrown from a log statement.
 */
export function getCorrelation(): CorrelationContext {
  return storage.getStore() ?? {};
}

/**
 * Adds fields to the current correlation context in place.
 *
 * Used when an identifier is discovered part-way through a request — `tenantId`
 * and `userId` are only known after the token is verified, which happens after
 * the request-id has already been assigned.
 *
 * No-op outside a correlation scope, rather than an error, for the same reason
 * as `getCorrelation`.
 */
export function addCorrelation(fields: CorrelationContext): void {
  const current = storage.getStore();
  if (current === undefined) return;
  Object.assign(current, fields);
}
