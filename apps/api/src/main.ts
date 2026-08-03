// `reflect-metadata` must be the FIRST import in the process: NestJS's
// dependency injection reads the `design:*` metadata TypeScript emits, and the
// polyfill has to exist before any decorated class is evaluated. Alphabetical
// import ordering would move it, which breaks DI at runtime — hence the disable.
/* eslint-disable import/order */
import 'reflect-metadata';
/* eslint-enable import/order */

import { NestFactory } from '@nestjs/core';
import { type NestExpressApplication } from '@nestjs/platform-express';

import { loadConfigOrExit } from '@lookup-ai/config';
import { createLogger, type Logger } from '@lookup-ai/logger';

import { AppModule } from './app.module';
import { ProblemDetailsFilter } from './errors/problem-details.filter';
import { LOGGER } from './observability/tokens';

/**
 * =============================================================================
 * API bootstrap
 * =============================================================================
 * The process boundary, and one of the few files permitted to read raw
 * environment variables (app bootstrap files are exempted from the repo-wide
 * `process.env` ban — see the overrides in the root ESLint config).
 *
 * ORDER MATTERS HERE
 *   1. Load and validate configuration. A failure exits non-zero listing EVERY
 *      problem — before anything else is constructed, so a misconfigured process
 *      never reaches a half-initialised state.
 *   2. Create a logger, so steps 3 onwards are observable.
 *   3. Build the application around that configuration.
 * =============================================================================
 */

/** Build identifier attached to every log record, so an incident can be tied to
 *  a specific deploy. Injected by CI; `local` when absent. */
const BUILD_VERSION = process.env.BUILD_VERSION ?? 'local';

async function bootstrap(): Promise<void> {
  // Step 1. Fails fast and loudly, reporting every invalid variable at once.
  const config = loadConfigOrExit(process.env);

  // Step 2. A bootstrap-scoped logger for anything that happens before Nest's
  // DI container exists.
  const bootstrapLogger: Logger = createLogger(
    {
      level: config.server.observability.logLevel,
      serviceName: config.server.observability.serviceName,
      pretty: config.server.environment === 'development',
    },
    { service: 'api', environment: config.server.environment, version: BUILD_VERSION },
  );

  // Step 3.
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.forRoot(config, BUILD_VERSION),
    {
      // Buffer startup logs so they are emitted through our logger rather than
      // being written before it exists.
      bufferLogs: true,
      // Nest's own console logger is disabled: it writes unstructured text,
      // which would break JSON log ingestion. Framework messages we care about
      // are logged explicitly below.
      logger: false,
    },
  );

  // Express advertises `X-Powered-By: Express` by default. It tells an attacker
  // which stack to target and gains a client nothing — the same decision as
  // `poweredByHeader: false` in the dashboard's next.config.mjs.
  app.disable('x-powered-by');

  // Reject unknown properties rather than ignoring them, so a typo'd field is an
  // error instead of a silently-dropped value. Registered globally here rather
  // than per-controller so no future endpoint can forget it.
  app.useGlobalFilters(new ProblemDetailsFilter(app.get<Logger>(LOGGER)));

  // Lets Nest run `onModuleDestroy`/`beforeApplicationShutdown` on SIGTERM.
  // Without this, a container stop kills in-flight work and leaves connections
  // dangling — the classic graceful-shutdown bug.
  app.enableShutdownHooks();

  const port = config.server.ports.api;
  await app.listen(port);

  bootstrapLogger.info('API started', {
    port,
    environment: config.server.environment,
    logLevel: config.server.observability.logLevel,
    // Which AI providers are usable, without logging any key.
    aiProviders: Object.keys(config.server.ai.providers),
  });
  bootstrapLogger.info('Routes registered: GET /health, GET /ready. No business endpoints yet.');
}

// A top-level failure must terminate with a non-zero exit code so orchestrators
// (Docker, Kubernetes, CI) detect it and restart or fail the deploy, rather than
// leaving a half-initialised process running.
// An async IIFE with try/catch rather than `.then().catch()`: the API compiles to
// CommonJS, so top-level `await` is unavailable, and this keeps the error path as
// ordinary control flow.
void (async (): Promise<void> => {
  try {
    await bootstrap();
  } catch (error) {
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    // The logger may not exist yet at this point, so this writes directly.
    console.error(`[api] Fatal error during bootstrap:\n${message}`);
    process.exit(1);
  }
})();
