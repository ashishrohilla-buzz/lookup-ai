import { describe, expect, it } from 'vitest';

import { REDACTED_FIELDS, REDACTION_PLACEHOLDER } from './contract';
import { isRedactedField, redact } from './redaction';

/**
 * =============================================================================
 * Redaction tests
 * =============================================================================
 * This file exists to satisfy a specific Phase 1 exit criterion:
 *
 *   "a test proves no field in REDACTED_FIELDS can reach the output"
 *
 * The exhaustive test below is generated FROM the constant, so adding a field to
 * `REDACTED_FIELDS` automatically extends coverage. A hand-written list would
 * drift the first time someone adds a field and forgets the test.
 * =============================================================================
 */

describe('redaction policy', () => {
  // --- The exit criterion, mechanically enforced -----------------------------
  it.each(REDACTED_FIELDS)('redacts "%s" at the top level', (field) => {
    const output = redact({ [field]: 'super-secret-value' }) as Record<string, unknown>;

    expect(output[field]).toBe(REDACTION_PLACEHOLDER);
    expect(JSON.stringify(output)).not.toContain('super-secret-value');
  });

  it.each(REDACTED_FIELDS)('redacts "%s" when deeply nested', (field) => {
    const output = redact({
      request: { integration: { credential: { [field]: 'super-secret-value' } } },
    });

    // The realistic case: nobody logs `{ token }` directly — they log an object
    // three levels up that happens to contain one.
    expect(JSON.stringify(output)).not.toContain('super-secret-value');
    expect(JSON.stringify(output)).toContain(REDACTION_PLACEHOLDER);
  });

  it.each(REDACTED_FIELDS)('redacts "%s" inside an array', (field) => {
    const output = redact({ credentials: [{ [field]: 'super-secret-value' }] });
    expect(JSON.stringify(output)).not.toContain('super-secret-value');
  });

  it('redacts case-insensitively and across naming styles', () => {
    const output = redact({
      APIKEY: 'leak-1',
      ApiKey: 'leak-2',
      api_key: 'leak-3',
      'x-api-key': 'leak-4',
      refresh_token_hash: 'leak-5',
      clientSecretValue: 'leak-6',
    });

    const serialised = JSON.stringify(output);
    for (const leak of ['leak-1', 'leak-2', 'leak-3', 'leak-4', 'leak-5', 'leak-6']) {
      expect(serialised).not.toContain(leak);
    }
  });

  // --- The counter-risk: over-redaction destroying real telemetry -----------
  describe('does not redact operational fields that merely contain a keyword', () => {
    it.each([
      'inputTokens',
      'outputTokens',
      'cachedTokens',
      'totalTokens',
      'tokenCount',
      'maxOutputTokens',
      'tokensConsumed',
    ])('keeps "%s"', (field) => {
      // Substring matching on "token" would silently destroy the AI cost
      // telemetry that docs/prompts.md requires. That is a data-loss bug, not a
      // safe default.
      expect(isRedactedField(field)).toBe(false);
      expect((redact({ [field]: 1234 }) as Record<string, unknown>)[field]).toBe(1234);
    });
  });

  it('preserves non-sensitive fields alongside redacted ones', () => {
    const output = redact({
      provider: 'google-search-console',
      accessToken: 'secret',
      durationMs: 412,
      itemsProcessed: 120,
    }) as Record<string, unknown>;

    expect(output.provider).toBe('google-search-console');
    expect(output.durationMs).toBe(412);
    expect(output.itemsProcessed).toBe(120);
    expect(output.accessToken).toBe(REDACTION_PLACEHOLDER);
  });

  // --- Robustness: logging must never crash the process ---------------------
  describe('robustness', () => {
    it('survives circular references', () => {
      const node: Record<string, unknown> = { name: 'a' };
      node.self = node;

      expect(() => redact(node)).not.toThrow();
      expect(JSON.stringify(redact(node))).toContain('[Circular]');
    });

    it('bounds recursion depth', () => {
      // Build something deeper than MAX_DEPTH.
      let deep: Record<string, unknown> = { value: 'bottom' };
      for (let i = 0; i < 20; i += 1) deep = { nested: deep };

      const serialised = JSON.stringify(redact(deep));
      expect(serialised).toContain('depth limit exceeded');
    });

    it('truncates very long arrays', () => {
      const output = redact({ rows: Array.from({ length: 500 }, (_, i) => i) }) as {
        rows: unknown[];
      };

      // A 50,000-row vendor payload in a log line is a cost and latency problem.
      expect(output.rows.length).toBeLessThanOrEqual(101);
      expect(JSON.stringify(output)).toContain('truncated');
    });

    it('preserves Error message, stack and cause chain', () => {
      const root = new Error('database refused the connection');
      const wrapper = new Error('sync failed', { cause: root });

      const output = redact(wrapper) as Record<string, unknown>;

      expect(output.message).toBe('sync failed');
      expect(output.stack).toContain('sync failed');
      // Losing the cause is the most common reason a stack trace is useless.
      expect((output.cause as Record<string, unknown>).message).toBe(
        'database refused the connection',
      );
    });

    it('redacts secrets carried on an error cause', () => {
      const cause = { apiKey: 'leaked-through-cause' };
      const error = new Error('vendor rejected the request', { cause });

      expect(JSON.stringify(redact(error))).not.toContain('leaked-through-cause');
    });

    it('does not walk into buffers or dates', () => {
      const output = redact({
        payload: Buffer.from('binary'),
        occurredAt: new Date('2026-07-31T12:00:00.000Z'),
      }) as Record<string, unknown>;

      expect(output.payload).toBe('[Buffer 6 bytes]');
      expect(output.occurredAt).toBe('2026-07-31T12:00:00.000Z');
    });

    it('passes primitives through unchanged', () => {
      expect(redact('plain')).toBe('plain');
      expect(redact(42)).toBe(42);
      expect(redact(null)).toBeNull();
      expect(redact(undefined)).toBeUndefined();
    });

    it('never mutates its input', () => {
      const input = { accessToken: 'secret', nested: { password: 'hunter2' } };
      redact(input);

      expect(input.accessToken).toBe('secret');
      expect(input.nested.password).toBe('hunter2');
    });
  });
});
