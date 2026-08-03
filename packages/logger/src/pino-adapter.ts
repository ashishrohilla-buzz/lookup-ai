import { pino, type Logger as PinoLogger } from 'pino';

import { getCorrelation } from './context';
import { type LogContext, type Logger, type LoggerOptions } from './contract';
import { redact } from './redaction';

/**
 * =============================================================================
 * Pino adapter
 * =============================================================================
 * The one place in the codebase that knows Pino exists. Everything else depends
 * on the `Logger` port, so replacing this file replaces the logging backend.
 *
 * Pino is chosen for being the fastest mature JSON logger in Node, with native
 * child loggers and a low-allocation hot path — logging is on the critical path
 * of every request, so its cost matters.
 * =============================================================================
 */

/** Fields the adapter injects on every record. */
interface BaseFields {
  readonly service: string;
  readonly environment: string;
  readonly version: string;
}

/**
 * Serialises an unknown thrown value into a loggable shape.
 *
 * Accepts `unknown` because `catch` gives `unknown` and a thrown value is not
 * guaranteed to be an `Error` — code throws strings, and vendor SDKs throw
 * plain objects.
 */
function serialiseError(error: unknown): LogContext {
  if (error instanceof Error) {
    return {
      err: {
        name: error.name,
        message: error.message,
        stack: error.stack,
        // The cause chain is usually where the real reason lives. Losing it is
        // the most common reason a production stack trace is useless.
        ...(error.cause === undefined ? {} : { cause: redact(error.cause) }),
        // Our AppError subclasses carry these; they drive alerting and retries.
        ...('code' in error ? { code: (error as { code?: unknown }).code } : {}),
        ...('retryability' in error
          ? { retryability: (error as { retryability?: unknown }).retryability }
          : {}),
      },
    };
  }
  return { err: { message: String(error), thrownValue: redact(error) } };
}

/**
 * Wraps a Pino instance in the `Logger` port.
 *
 * Correlation is read from `AsyncLocalStorage` at CALL time, not at construction
 * time. That is what lets a single module-level logger emit correctly-correlated
 * records for concurrent requests.
 */
function wrap(instance: PinoLogger, bindings: LogContext): Logger {
  const emit =
    (level: 'trace' | 'debug' | 'info' | 'warn') =>
    (message: string, context?: LogContext): void => {
      // Pino filters by level before this object is built where possible, but the
      // explicit check keeps redaction off the hot path for disabled levels.
      if (!instance.isLevelEnabled(level)) return;
      instance[level](
        { ...getCorrelation(), ...((context === undefined ? {} : redact(context)) as LogContext) },
        message,
      );
    };

  const emitWithError =
    (level: 'error' | 'fatal') =>
    (message: string, error?: unknown, context?: LogContext): void => {
      instance[level](
        {
          ...getCorrelation(),
          ...(error === undefined ? {} : serialiseError(error)),
          ...((context === undefined ? {} : redact(context)) as LogContext),
        },
        message,
      );
    };

  return {
    trace: emit('trace'),
    debug: emit('debug'),
    info: emit('info'),
    warn: emit('warn'),
    error: emitWithError('error'),
    fatal: emitWithError('fatal'),
    child: (childBindings) =>
      // Redacted on the way in: bindings are attached to every subsequent record,
      // so a secret here would leak repeatedly rather than once.
      wrap(instance.child(redact(childBindings) as LogContext), {
        ...bindings,
        ...childBindings,
      }),
  };
}

/**
 * Creates the application logger.
 *
 * @param options level, service name, and whether to pretty-print
 * @param base fields attached to every record
 * @returns a `Logger` implementation
 */
export function createLogger(options: LoggerOptions, base: BaseFields): Logger {
  const instance = pino({
    level: options.level,
    base: { ...base },

    // ISO 8601 rather than Pino's default epoch milliseconds: log aggregators
    // parse it without configuration, and a human can read it during an
    // incident without converting.
    timestamp: pino.stdTimeFunctions.isoTime,

    formatters: {
      // Emit `"level": "warn"` rather than `"level": 40`. Numeric levels are
      // marginally faster but force every query and dashboard to know the
      // mapping.
      level: (label) => ({ level: label }),
    },

    serializers: {
      // Pass our own error shape through untouched. Pino's default `err`
      // serialiser would re-format it — appending the cause to `message`, which
      // makes the field non-deterministic — and, more importantly, it would
      // re-read the ORIGINAL error rather than the copy we have already passed
      // through redaction. Two reasons, one of them a security property.
      err: (value: unknown) => value,
    },

    // Path-based redaction for the known hot paths, as a second layer beneath
    // the name-based deep redaction in redaction.ts. Cheap, and it catches the
    // request/response shapes we can predict.
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-api-key"]',
        'res.headers["set-cookie"]',
        'password',
        '*.password',
        'token',
        '*.token',
      ],
      censor: '[REDACTED]',
      remove: false,
    },

    ...(options.pretty
      ? {
          transport: {
            target: 'pino-pretty',
            options: { colorize: true, translateTime: 'HH:MM:ss.l', ignore: 'pid,hostname' },
          },
        }
      : {}),
  });

  return wrap(instance, {});
}

/**
 * A logger that discards everything. For tests that exercise code paths without
 * asserting on output — far cleaner than mocking each of six methods.
 */
export function createSilentLogger(): Logger {
  const noop = (): void => undefined;
  const silent: Logger = {
    trace: noop,
    debug: noop,
    info: noop,
    warn: noop,
    error: noop,
    fatal: noop,
    child: () => silent,
  };
  return silent;
}
