import { REDACTED_FIELDS, REDACTION_PLACEHOLDER } from './contract';

/**
 * =============================================================================
 * Redaction
 * =============================================================================
 * WHY THIS IS NOT DELEGATED TO PINO'S `redact` OPTION ALONE
 *   Pino's `redact` takes explicit paths (`req.headers.authorization`). That is
 *   fast and precise, but it only removes what you predicted. Our risk is the
 *   opposite shape: a developer logs an object they did not construct — a vendor
 *   response, an error's `cause`, a credential record — and a secret rides along
 *   under a name nobody enumerated a path for.
 *
 *   So we redact by FIELD NAME, wherever it appears at any depth. Pino's
 *   path-based redaction is used as well, for the hot, known paths.
 *
 * COST
 *   Deep traversal is not free. It is applied only to the `context` argument,
 *   which is small by convention, and skipped entirely when the level is
 *   filtered out (Pino does that check before the serialiser runs).
 * =============================================================================
 */

/**
 * Normalises a field name for comparison: lower-cased with every separator
 * removed.
 *
 * Stripping separators is what makes `apiKey`, `APIKEY`, `api_key` and the
 * hyphenated HTTP header `x-api-key` all collapse to `xapikey`/`apikey` and
 * match. Without it, header names slip through — `x-api-key` contains neither
 * `apikey` nor `api_key` as a substring, which is exactly the leak a test
 * caught here.
 */
function normaliseFieldName(fieldName: string): string {
  return fieldName.toLowerCase().replace(/[^a-z0-9]/gu, '');
}

/** Normalised redaction policy, built once at module load. */
const REDACTED_LOOKUP: ReadonlySet<string> = new Set(REDACTED_FIELDS.map(normaliseFieldName));

/** Depth ceiling. A cyclic or pathologically nested object must not be able to
 *  hang the logger — logging is not allowed to take the process down. */
const MAX_DEPTH = 8;

/** Above this, arrays are truncated rather than serialised in full. A 50,000-row
 *  vendor payload in a log line is a cost and a performance problem. */
const MAX_ARRAY_LENGTH = 100;

/**
 * Field names that contain a redacted substring but are NOT secrets, and which
 * we positively need in logs.
 *
 * This list exists because substring matching on `token` would otherwise redact
 * `inputTokens` and `outputTokens` — silently destroying the AI cost telemetry
 * that docs/prompts.md requires us to record. An over-eager redactor that
 * quietly deletes operational data is its own kind of bug.
 *
 * Anything added here must be justified: it is an explicit assertion that the
 * field can never hold credential material.
 */
const SAFE_FIELDS: ReadonlySet<string> = new Set(
  [
    'tokenCount',
    'inputTokens',
    'outputTokens',
    'cachedTokens',
    'promptTokens',
    'completionTokens',
    'totalTokens',
    'maxOutputTokens',
    'tokensConsumed',
    'tokenBudget',
    'secretsCount',
  ].map(normaliseFieldName),
);

/**
 * Returns true when a field name should have its value replaced.
 *
 * Matches on substring, not equality: real payloads use `x-api-key`,
 * `refresh_token_hash` and `clientSecretValue`, all of which exact matching
 * would miss. The cost of a false positive (one over-redacted field) is far
 * lower than a leaked credential — but see `SAFE_FIELDS` for the cases where a
 * false positive would destroy data we need.
 */
export function isRedactedField(fieldName: string): boolean {
  const normalised = normaliseFieldName(fieldName);

  // Allow-list wins, so a deliberate exception cannot be overridden by a
  // broader pattern.
  if (SAFE_FIELDS.has(normalised)) return false;

  if (REDACTED_LOOKUP.has(normalised)) return true;

  for (const candidate of REDACTED_LOOKUP) {
    if (normalised.includes(candidate)) return true;
  }
  return false;
}

/**
 * Recursively replaces the value of any field whose name matches the redaction
 * policy.
 *
 * @param value the value to sanitise
 * @param depth current recursion depth
 * @param seen objects already visited, to survive cycles
 * @returns a sanitised copy; the input is never mutated
 */
export function redact(value: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): unknown {
  if (depth > MAX_DEPTH) return '[Object depth limit exceeded]';

  if (value === null || typeof value !== 'object') return value;

  // Cycles are common in ORM entities and HTTP client objects.
  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (Array.isArray(value)) {
    const truncated = value.length > MAX_ARRAY_LENGTH;
    const items = (truncated ? value.slice(0, MAX_ARRAY_LENGTH) : value).map((item) =>
      redact(item, depth + 1, seen),
    );
    return truncated
      ? [...items, `[${String(value.length - MAX_ARRAY_LENGTH)} more items truncated]`]
      : items;
  }

  // Errors do not enumerate their own properties, so a plain spread loses
  // message and stack entirely — the two things you actually wanted.
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack,
      ...(value.cause === undefined ? {} : { cause: redact(value.cause, depth + 1, seen) }),
    };
  }

  // Dates and buffers should not be walked into.
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return `[Buffer ${String(value.byteLength)} bytes]`;

  const output: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value)) {
    output[key] = isRedactedField(key) ? REDACTION_PLACEHOLDER : redact(nested, depth + 1, seen);
  }
  return output;
}
