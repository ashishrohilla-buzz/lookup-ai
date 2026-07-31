import { type AI_PROVIDERS, type INTEGRATION_PROVIDERS } from './constants';

/**
 * =============================================================================
 * Shared type vocabulary
 * =============================================================================
 * Types only — this module emits no runtime code. Its job is to give every
 * workspace the same words for the same concepts, so an "integration provider"
 * or a "result" means exactly one thing across the API, the worker and the UI.
 *
 * No business entities are defined in Phase 0. What is here are the structural
 * primitives that later phases build on.
 * =============================================================================
 */

/** Every third-party system the platform can connect to. Derived from the
 *  constant so the list cannot drift from its runtime counterpart. */
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

/** Supported large-language-model vendors. */
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** Deployment environments, in promotion order. */
export type Environment = 'development' | 'test' | 'staging' | 'production';

/** Log severities, ordered from most to least verbose. */
export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

/**
 * Recursively marks every property readonly. Used for configuration objects and
 * domain entities that must not be mutated after construction.
 *
 * The callable branch is written as `(...args: never[]) => unknown` rather than
 * `Function`: the bare `Function` type accepts any callable and returns `any`,
 * which is exactly the hole in the type system this repo bans.
 */
export type DeepReadonly<T> =
  T extends Array<infer TItem>
    ? ReadonlyArray<DeepReadonly<TItem>>
    : T extends (...args: never[]) => unknown
      ? T
      : T extends object
        ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
        : T;

/** A value that may still be loading or absent, without resorting to `any`. */
export type Maybe<T> = T | null | undefined;

/** Nominal ("branded") type helper. `Brand<string, 'ProjectId'>` is assignable
 *  to `string` but a plain `string` is NOT assignable to it — which is how we
 *  stop a `UserId` from being passed where a `ProjectId` is expected. */
export type Brand<T, TBrand extends string> = T & { readonly __brand: TBrand };

/**
 * Explicit success/failure result.
 *
 * Preferred over throwing for *expected* failures (a rate-limited vendor API, a
 * malformed feed, an expired OAuth token). Exceptions stay reserved for
 * genuinely exceptional, unrecoverable situations. The discriminated union means
 * the compiler forces callers to handle the failure branch — the entire point.
 */
export type Result<TValue, TError = Error> =
  { readonly ok: true; readonly value: TValue } | { readonly ok: false; readonly error: TError };

/** Standard envelope for paginated collections, shared by the API and the UI so
 *  pagination is implemented once. */
export interface Paginated<TItem> {
  readonly items: readonly TItem[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly hasNextPage: boolean;
}

/** Timestamps every persisted entity carries. ISO-8601 strings rather than
 *  `Date`, so the shape survives JSON serialisation unchanged. */
export interface Timestamped {
  readonly createdAt: string;
  readonly updatedAt: string;
}
