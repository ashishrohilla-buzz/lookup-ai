import process from 'node:process';

import { loadConfigOrExit } from '@lookup-ai/config';
import { createLogger, type Logger } from '@lookup-ai/logger';

export { runJob, type JobEnvelope } from './job-context';

/**
 * =============================================================================
 * Background worker bootstrap
 * =============================================================================
 * WHY A SEPARATE PROCESS?
 *   Data-integration work is slow, rate-limited and bursty: crawling a site,
 *   pulling 16 months of Search Console rows, waiting on an LLM. Running that
 *   inside the API couples request latency to third-party latency and makes
 *   scaling impossible — the API scales on request volume, the worker on queue
 *   depth.
 *
 * PHASE 1 SCOPE
 *   Validated configuration, structured logging, correlation, and a clean
 *   lifecycle. There are still NO jobs, NO schedules and NO queue connection.
 *   The value delivered is the contract every future job relies on:
 *     * configuration validated before any work is attempted,
 *     * correlation inherited from the enqueueing request,
 *     * a bounded, logged drain period,
 *     * a non-zero exit code on unexpected failure.
 *
 * WHAT ARRIVES LATER
 *   Phase 5: Redis-backed queue, retry/backoff, dead-letter handling.
 *   Phase 6+: one consumer per connector, and the AI analysis pipeline.
 * =============================================================================
 */

/** Build identifier attached to every log record. Injected by CI. */
const BUILD_VERSION = process.env.BUILD_VERSION ?? 'local';

/** How long in-flight work is given to finish before the process is forced down.
 *  Must stay below the orchestrator's own grace period (see `stop_grace_period`
 *  in docker-compose.yml). */
const SHUTDOWN_GRACE_MS = 10_000;

/** Signals meaning "stop accepting work and exit". */
const SHUTDOWN_SIGNALS = ['SIGTERM', 'SIGINT'] as const;

let shuttingDown = false;

/**
 * Runs the shutdown sequence exactly once, even if several signals arrive.
 *
 * @param signal the signal that triggered shutdown, for the log record
 * @param logger the logger to report through
 */
function shutdown(signal: string, logger: Logger): void {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info('Shutdown requested', { signal, graceMs: SHUTDOWN_GRACE_MS });

  // A hard deadline guarantees the process cannot hang forever holding a lease
  // or a queue message. `unref()` lets the process exit early once draining is
  // genuinely done, rather than waiting out the full timer.
  const forceExit = setTimeout(() => {
    logger.error('Drain timed out; forcing exit', undefined, { signal });
    process.exit(1);
  }, SHUTDOWN_GRACE_MS);
  forceExit.unref();

  // Phase 5 replaces this with: stop consuming, await in-flight handlers, close
  // the Redis and database connections.
  logger.info('Nothing to drain (no jobs are registered in Phase 1)');
  process.exit(0);
}

function bootstrap(): void {
  // Configuration first: a worker that starts without its encryption key would
  // fail at the first credential decryption, mid-job, having already consumed
  // vendor quota.
  const config = loadConfigOrExit(process.env);

  const logger: Logger = createLogger(
    {
      level: config.server.observability.logLevel,
      serviceName: config.server.observability.serviceName,
      pretty: config.server.environment === 'development',
    },
    { service: 'worker', environment: config.server.environment, version: BUILD_VERSION },
  );

  logger.info('Worker started', {
    environment: config.server.environment,
    logLevel: config.server.observability.logLevel,
    aiProviders: Object.keys(config.server.ai.providers),
  });
  logger.info('No jobs registered in Phase 1; idling until a signal arrives');

  for (const signal of SHUTDOWN_SIGNALS) {
    process.on(signal, () => {
      shutdown(signal, logger);
    });
  }

  // An unhandled rejection in a worker usually means a job silently died. Crash
  // loudly so the orchestrator restarts a known-good process and the failure is
  // visible, rather than continuing in an unknown state.
  process.on('unhandledRejection', (reason: unknown) => {
    logger.fatal('Unhandled promise rejection', reason);
    process.exit(1);
  });

  process.on('uncaughtException', (error: Error) => {
    logger.fatal('Uncaught exception', error);
    process.exit(1);
  });

  // A referenced timer keeps the event loop alive: without it the process would
  // exit immediately and an orchestrator would read that as a crash-loop.
  // Deleted in Phase 5, when a real queue consumer holds the process open.
  setInterval(() => {
    // Intentionally silent — an idle placeholder must not spam logs.
  }, 60_000);
}

bootstrap();
