// `reflect-metadata` MUST be the very first import in the process: NestJS's
// dependency injection reads the `design:*` metadata that TypeScript emits, and
// the polyfill has to exist before any decorated class is evaluated.
//
// This is the one place `import/order` is deliberately overruled — the rule
// wants this side-effect import sorted alphabetically, which would break
// dependency injection at runtime. Correctness beats tidiness.
// eslint-disable-next-line import/order
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { type NestExpressApplication } from '@nestjs/platform-express';

import { AppModule } from './app.module';

/**
 * =============================================================================
 * API bootstrap
 * =============================================================================
 * The process boundary — and one of the few files allowed to read raw
 * environment variables (application bootstrap files are exempted from the
 * repo-wide `process.env` ban; see the overrides in the root ESLint config).
 * From Phase 1 onwards this reads the validated configuration object from
 * `@lookup-ai/config` instead.
 *
 * Phase 0 scope: start, log, shut down cleanly. No routes, no middleware that
 * would imply an endpoint, no database connection.
 * =============================================================================
 */

/** Default port, used when API_PORT is absent. Kept as a named constant so the
 * value is not duplicated between here, docker-compose and .env.example. */
const DEFAULT_PORT = 4000;

/**
 * Parses a port from the environment, refusing silently-wrong values.
 * An invalid port must fail loudly at startup rather than binding somewhere
 * unexpected.
 */
function resolvePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_PORT;

  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error(`Invalid API_PORT: "${raw}". Expected an integer between 1 and 65535.`);
  }
  return parsed;
}

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // Buffer startup logs so they are emitted through Nest's logger (and, from
    // Phase 1, through the structured logger in `@lookup-ai/logger`) rather
    // than being written before the logger exists.
    bufferLogs: true,
  });

  // Express advertises `X-Powered-By: Express` by default. It tells an attacker
  // which stack to target and gains a client nothing, so it goes off here — the
  // same decision as `poweredByHeader: false` in the dashboard's next.config.mjs.
  // Typed as NestExpressApplication above purely to reach this Express method.
  app.disable('x-powered-by');

  // Lets Nest run `onModuleDestroy`/`beforeApplicationShutdown` hooks on
  // SIGTERM. Without this, a container stop kills in-flight work and leaves
  // database connections dangling — the classic "graceful shutdown" bug.
  app.enableShutdownHooks();

  const port = resolvePort(process.env.API_PORT);
  await app.listen(port);

  logger.log(`Lookup AI API listening on http://localhost:${String(port)}`);
  // ASCII only in log output: non-ASCII punctuation is mangled by consoles that
  // are not running a UTF-8 codepage (notably cmd.exe on Windows).
  logger.log('Phase 0 foundation: no routes are registered yet - every path returns 404.');
}

// Top-level failures must terminate the process with a non-zero exit code so
// that orchestrators (Docker, Kubernetes, CI) detect the failure and restart or
// fail the deploy, instead of leaving a half-initialised process running.
void bootstrap().catch((reason: unknown) => {
  const message = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
  console.error(`[api] Fatal error during bootstrap:\n${message}`);
  process.exit(1);
});
