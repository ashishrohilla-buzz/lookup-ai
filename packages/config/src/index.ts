/**
 * =============================================================================
 * @lookup-ai/config — the only module that reads the environment
 * =============================================================================
 * WHY THIS PACKAGE EXISTS
 *   Reading `process.env` wherever a value happens to be needed produces four
 *   recurring production failures:
 *     1. a typo'd variable name silently becomes `undefined`,
 *     2. numbers and booleans arrive as strings,
 *     3. a missing credential is discovered by a customer, not by a boot check,
 *     4. nobody can enumerate what the system actually needs to run.
 *   Centralising access fixes all four. ESLint enforces it: reading
 *   `process.env` anywhere except this package and the app bootstrap files is a
 *   lint error.
 *
 * USAGE
 *   Bootstrap (once, at the process boundary):
 *     const config = loadConfigOrExit(process.env);
 *
 *   Everywhere else: receive the config (or the slice you need) by injection.
 *   Do not re-read the environment.
 *
 * SEE ALSO
 *   docs/security.md — configuration and secret handling
 *   .env.example     — the human-facing declaration of every variable
 * =============================================================================
 */

export { ConfigurationError } from './errors';
export { loadConfig, loadConfigOrExit, type EnvironmentSource } from './load';
export { environmentSchema, environmentRefinements, type RawEnvironment } from './schema';
export type {
  AiConfig,
  AiProviderConfig,
  AppConfig,
  DatabaseConfig,
  ObservabilityConfig,
  PortConfig,
  PublicConfig,
  RedisConfig,
  Secret,
  SecurityConfig,
  ServerConfig,
} from './types';
