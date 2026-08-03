/**
 * =============================================================================
 * @lookup-ai/shared — public entry point
 * =============================================================================
 * WHAT BELONGS HERE
 *   Code that is meaningful to BOTH the browser and the server and depends on
 *   NOTHING: no Node built-ins, no React, no NestJS, no vendor SDK. In Clean
 *   Architecture terms this is the innermost ring — everything may import it,
 *   it may import nothing.
 *
 *   * branded/primitive types and type guards
 *   * domain-neutral constants
 *   * pure functions (same input -> same output, no I/O, no clock, no randomness)
 *
 * WHAT DOES NOT BELONG HERE
 *   Anything that reads configuration (-> @lookup-ai/config), logs
 *   (-> @lookup-ai/logger), talks to a network or a database (-> the API's
 *   infrastructure layer), or renders (-> @lookup-ai/ui). If a helper here ever
 *   needs one of those, it is in the wrong package.
 *
 * BARREL FILE POLICY
 *   This file only re-exports. Keeping it a pure barrel means consumers have a
 *   single, stable import path while the internal file layout stays free to
 *   change.
 * =============================================================================
 */

export * from './constants';
export * from './errors';
export * from './types';
