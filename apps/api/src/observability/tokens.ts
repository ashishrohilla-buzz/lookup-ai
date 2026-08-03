/**
 * Injection tokens for values that have no class to inject by.
 *
 * `AppConfig` and `Logger` are interfaces, so there is no constructor to use as
 * a token. Symbols avoid the string-collision problem that plain string tokens
 * have in a growing application.
 */
export const CONFIG = Symbol('LOOKUP_AI_CONFIG');
export const LOGGER = Symbol('LOOKUP_AI_LOGGER');
