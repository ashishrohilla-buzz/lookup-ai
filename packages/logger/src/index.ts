/**
 * =============================================================================
 * @lookup-ai/logger — structured logging
 * =============================================================================
 * The `Logger` interface is a PORT: every layer, including the domain, depends
 * on it rather than on a logging library. That is what keeps the domain testable
 * and the backend replaceable — see docs/logging.md.
 *
 * Barrel file: re-exports only.
 * =============================================================================
 */

export {
  LOG_LEVEL_SEVERITY,
  REDACTED_FIELDS,
  REDACTION_PLACEHOLDER,
  type LogContext,
  type LogCorrelation,
  type Logger,
  type LoggerOptions,
} from './contract';

export {
  addCorrelation,
  getCorrelation,
  runWithCorrelation,
  type CorrelationContext,
} from './context';

export { createLogger, createSilentLogger } from './pino-adapter';

export { isRedactedField, redact } from './redaction';
