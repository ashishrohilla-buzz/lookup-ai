import { describe, expect, it, vi } from 'vitest';

import { runWithCorrelation } from './context';
import { type Logger, REDACTED_FIELDS } from './contract';
import { createLogger, createSilentLogger } from './pino-adapter';

/**
 * =============================================================================
 * Logger adapter tests
 * =============================================================================
 * These assert on the ACTUAL emitted JSON, captured by patching stdout. Testing
 * the redaction helper in isolation proves the helper works; only capturing real
 * output proves the wiring does — and the wiring is where a leak would happen.
 * =============================================================================
 */

const BASE = { service: 'test', environment: 'test', version: 'test-sha' };

/**
 * Starts capturing `process.stdout.write`, returning a stop function that yields
 * the captured lines.
 *
 * Pino writes synchronously to fd 1 by default, so spying on
 * `process.stdout.write` captures real output without a transport or a temp
 * file. The single cast is confined here: `write` has three overloads, so a mock
 * implementation cannot match its type structurally.
 */
function beginCapture(): () => string[] {
  const written: string[] = [];

  const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown): boolean => {
    written.push(String(chunk));
    return true;
  }) as typeof process.stdout.write);

  return (): string[] => {
    spy.mockRestore();
    return written
      .join('')
      .split('\n')
      .filter((line) => line.trim() !== '');
  };
}

/** Captures the output of a synchronous logger interaction at `trace` level. */
function captureOutput(run: (log: Logger) => void): string[] {
  const stop = beginCapture();
  try {
    run(createLogger({ level: 'trace', serviceName: 'test', pretty: false }, BASE));
  } catch (error) {
    // Restore the spy before rethrowing, or a failure here breaks every
    // subsequent test in the file. `return` inside `finally` would swallow the
    // error, which is why this is a catch rather than a finally.
    stop();
    throw error;
  }
  return stop();
}

function parseRecords(lines: readonly string[]): Array<Record<string, unknown>> {
  return lines.map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe('createLogger', () => {
  it('emits one JSON object per record with the expected base fields', () => {
    const [record] = parseRecords(captureOutput((log) => log.info('sync completed')));

    expect(record).toBeDefined();
    expect(record?.level).toBe('info');
    expect(record?.msg).toBe('sync completed');
    expect(record?.service).toBe('test');
    expect(record?.version).toBe('test-sha');
    // ISO 8601, not epoch milliseconds — readable during an incident.
    expect(String(record?.time)).toMatch(/^\d{4}-\d{2}-\d{2}T/u);
  });

  it('writes level as a label, not a number', () => {
    const records = parseRecords(
      captureOutput((log) => {
        log.warn('degraded');
        log.error('failed', new Error('boom'));
      }),
    );

    expect(records.map((r) => r.level)).toStrictEqual(['warn', 'error']);
  });

  it('puts variables in context, keeping the message low-cardinality', () => {
    const [record] = parseRecords(
      captureOutput((log) =>
        log.info('Connector sync completed', {
          provider: 'google-search-console',
          itemsProcessed: 120,
          durationMs: 412,
        }),
      ),
    );

    expect(record?.msg).toBe('Connector sync completed');
    expect(record?.provider).toBe('google-search-console');
    expect(record?.itemsProcessed).toBe(120);
  });

  // --- The exit criterion, through the real pipeline -------------------------
  describe('redaction in emitted output', () => {
    it.each(REDACTED_FIELDS)('never emits the value of "%s"', (field) => {
      const lines = captureOutput((log) => {
        log.info('top level', { [field]: 'CANARY-VALUE' });
        log.info('nested', { credential: { [field]: 'CANARY-VALUE' } });
        log.error('on an error cause', new Error('x', { cause: { [field]: 'CANARY-VALUE' } }));
        log.child({ [field]: 'CANARY-VALUE' }).info('via child bindings');
      });

      // One assertion over all four shapes: the canary must appear nowhere.
      expect(lines.join('\n')).not.toContain('CANARY-VALUE');
    });

    it('redacts secrets attached to child bindings on every subsequent record', () => {
      const lines = captureOutput((log) => {
        const scoped = log.child({ apiKey: 'CANARY-VALUE', provider: 'semrush' });
        scoped.info('first');
        scoped.info('second');
      });

      // Bindings repeat on every record, so a leak here is a leak many times.
      expect(lines.join('\n')).not.toContain('CANARY-VALUE');
      expect(lines.join('\n')).toContain('semrush');
      expect(lines).toHaveLength(2);
    });

    it('still records token counts, which merely contain a redacted keyword', () => {
      const [record] = parseRecords(
        captureOutput((log) =>
          log.info('AI invocation', {
            inputTokens: 1200,
            outputTokens: 340,
            provider: 'anthropic',
          }),
        ),
      );

      expect(record?.inputTokens).toBe(1200);
      expect(record?.outputTokens).toBe(340);
    });
  });

  describe('errors', () => {
    it('serialises message, stack and the cause chain', () => {
      const root = new Error('connection refused');
      const [record] = parseRecords(
        captureOutput((log) => log.error('sync failed', new Error('wrapped', { cause: root }))),
      );

      const err = record?.err as Record<string, unknown>;
      expect(err.message).toBe('wrapped');
      expect(String(err.stack)).toContain('wrapped');
      expect((err.cause as Record<string, unknown>).message).toBe('connection refused');
    });

    it('handles a thrown non-Error without crashing', () => {
      // Code throws strings, and vendor SDKs throw plain objects.
      const [record] = parseRecords(captureOutput((log) => log.error('odd', 'just a string')));

      expect((record?.err as Record<string, unknown>).message).toBe('just a string');
    });

    it('includes code and retryability when present', () => {
      class RateLimited extends Error {
        public readonly code = 'vendor_rate_limited';
        public readonly retryability = 'retryable-after';
      }

      const [record] = parseRecords(
        captureOutput((log) => log.error('rate limited', new RateLimited('429'))),
      );

      const err = record?.err as Record<string, unknown>;
      // These drive alerting and the retry policy, so they must survive.
      expect(err.code).toBe('vendor_rate_limited');
      expect(err.retryability).toBe('retryable-after');
    });
  });

  describe('correlation', () => {
    it('attaches the ambient correlation context to every record', () => {
      const records = parseRecords(
        captureOutput((log) => {
          runWithCorrelation({ requestId: 'req_1', tenantId: 'org_1' }, () => {
            log.info('inside scope');
            // A function many frames deep takes no logger parameter and still
            // emits correlated output — the whole point of AsyncLocalStorage.
            log.info('also inside scope');
          });
          log.info('outside scope');
        }),
      );

      expect(records[0]?.requestId).toBe('req_1');
      expect(records[0]?.tenantId).toBe('org_1');
      expect(records[1]?.requestId).toBe('req_1');
      expect(records[2]?.requestId).toBeUndefined();
    });

    it('keeps concurrent scopes isolated', async () => {
      const stop = beginCapture();
      const log = createLogger({ level: 'info', serviceName: 'test', pretty: false }, BASE);

      // Interleaved awaits are how a real server behaves. A module-level mutable
      // variable would leak tenant A's id into tenant B's logs.
      await Promise.all([
        runWithCorrelation({ requestId: 'req_A', tenantId: 'org_A' }, async () => {
          await Promise.resolve();
          log.info('from A');
        }),
        runWithCorrelation({ requestId: 'req_B', tenantId: 'org_B' }, async () => {
          await Promise.resolve();
          log.info('from B');
        }),
      ]);

      const records = parseRecords(stop());

      const fromA = records.find((r) => r.msg === 'from A');
      const fromB = records.find((r) => r.msg === 'from B');

      expect(fromA?.tenantId).toBe('org_A');
      expect(fromB?.tenantId).toBe('org_B');
    });

    it('lets an explicit context field override ambient correlation', () => {
      const [record] = parseRecords(
        captureOutput((log) => {
          runWithCorrelation({ requestId: 'req_ambient' }, () => {
            log.info('explicit wins', { requestId: 'req_explicit' });
          });
        }),
      );

      expect(record?.requestId).toBe('req_explicit');
    });
  });

  it('accepts the pretty transport without throwing', () => {
    // Local development uses pino-pretty. Constructing it in a test guards
    // against the transport config being malformed — which would only surface
    // as a crash on a developer's machine, never in CI or production.
    expect(() =>
      createLogger({ level: 'info', serviceName: 'test', pretty: true }, BASE),
    ).not.toThrow();
  });

  describe('level filtering', () => {
    it('drops records below the configured level', () => {
      const stop = beginCapture();
      const log = createLogger({ level: 'warn', serviceName: 'test', pretty: false }, BASE);
      log.debug('should not appear');
      log.info('should not appear');
      log.warn('should appear');
      const lines = stop();

      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('should appear');
    });
  });
});

describe('createSilentLogger', () => {
  it('writes nothing at any level', () => {
    const stop = beginCapture();
    const log = createSilentLogger();
    log.trace('t');
    log.debug('d');
    log.info('i');
    log.warn('w');
    log.error('e', new Error('boom'));
    log.fatal('f', new Error('boom'));

    expect(stop()).toStrictEqual([]);
  });

  it('returns itself from child, so it can be passed anywhere a Logger is expected', () => {
    const log = createSilentLogger();
    // Far cleaner in tests than stubbing six methods individually.
    expect(log.child({ requestId: 'req_1' })).toBe(log);
  });
});
