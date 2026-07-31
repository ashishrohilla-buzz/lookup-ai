import process from 'node:process';

/**
 * =============================================================================
 * Background worker bootstrap
 * =============================================================================
 * WHY A SEPARATE PROCESS?
 *   Data-integration work is slow, rate-limited and bursty: crawling a site,
 *   pulling 16 months of Search Console rows, waiting on an LLM. Running that
 *   inside the API process couples request latency to third-party latency and
 *   makes horizontal scaling impossible — the API scales on request volume, the
 *   worker scales on queue depth.
 *
 * PHASE 0 SCOPE
 *   Start, stay alive, shut down cleanly on a signal. There are NO jobs, NO
 *   schedules and NO queue connection yet. The value delivered here is the
 *   lifecycle contract that every future job will rely on:
 *     * a single place that registers shutdown handling,
 *     * a bounded, logged drain period,
 *     * a non-zero exit code on unexpected failure.
 *
 * WHAT ARRIVES LATER
 *   Phase 5: Redis-backed queue, retry/backoff policy, dead-letter handling.
 *   Phase 6+: one consumer per connector (WordPress, GitHub, Jira, GA4, GSC,
 *             Clarity, Semrush, calendars) and the AI analysis pipeline.
 * =============================================================================
 */

/** How long in-flight work is given to finish before the process is forced down.
 *  Must stay below the orchestrator's own grace period (see the
 *  `stop_grace_period` values in docker-compose.yml). */
const SHUTDOWN_GRACE_MS = 10_000;

/** Signals that mean "stop accepting work and exit". */
const SHUTDOWN_SIGNALS = ['SIGTERM', 'SIGINT'] as const;

let shuttingDown = false;

/**
 * Runs the shutdown sequence exactly once, even if several signals arrive.
 *
 * @param signal the signal that triggered shutdown, for the log record
 */
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;

  console.info(`[worker] Received ${signal}; draining (max ${String(SHUTDOWN_GRACE_MS)}ms).`);

  // A hard deadline guarantees the process cannot hang forever holding a lease
  // or a queue message. `unref()` lets the process exit early once draining is
  // genuinely done, instead of waiting out the full timer.
  const forceExit = setTimeout(() => {
    console.error('[worker] Drain timed out; forcing exit.');
    process.exit(1);
  }, SHUTDOWN_GRACE_MS);
  forceExit.unref();

  // Phase 5 replaces this with: stop consuming, await in-flight handlers,
  // close the Redis and database connections.
  console.info('[worker] Nothing to drain (no jobs are registered in Phase 0).');
  process.exit(0);
}

function bootstrap(): void {
  console.info('[worker] Lookup AI worker started.');
  console.info('[worker] Phase 0 foundation: no jobs registered; idling until a signal arrives.');

  for (const signal of SHUTDOWN_SIGNALS) {
    process.on(signal, () => {
      shutdown(signal);
    });
  }

  // A rejected promise nobody handled is a bug, and in a worker it usually means
  // a job silently died. Crash loudly so the orchestrator restarts us and the
  // failure is visible, rather than continuing in an unknown state.
  process.on('unhandledRejection', (reason: unknown) => {
    const message = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
    console.error(`[worker] Unhandled promise rejection:\n${message}`);
    process.exit(1);
  });

  process.on('uncaughtException', (error: Error) => {
    console.error(`[worker] Uncaught exception:\n${error.stack ?? error.message}`);
    process.exit(1);
  });

  // A referenced timer is what keeps the event loop alive: without it the
  // process would exit immediately, and an orchestrator would read that as a
  // crash-loop. Deleted in Phase 5, when a real queue consumer holds the
  // process open instead.
  setInterval(() => {
    // Intentionally silent — an idle placeholder must not spam logs.
  }, 60_000);
}

bootstrap();
