import { describe, expect, it } from 'vitest';

import { addCorrelation, getCorrelation, runWithCorrelation } from './context';

describe('correlation context', () => {
  it('returns an empty context outside any scope', () => {
    // Deliberately not a throw: logging must never fail because it was called
    // from an unexpected place.
    expect(getCorrelation()).toStrictEqual({});
  });

  it('exposes the context inside a scope', () => {
    runWithCorrelation({ requestId: 'req_1', tenantId: 'org_1' }, () => {
      expect(getCorrelation()).toStrictEqual({ requestId: 'req_1', tenantId: 'org_1' });
    });
  });

  it('merges rather than replaces when scopes nest', () => {
    runWithCorrelation({ requestId: 'req_1' }, () => {
      runWithCorrelation({ tenantId: 'org_1' }, () => {
        // An inner scope adding a tenant must not discard the outer request id.
        expect(getCorrelation()).toStrictEqual({ requestId: 'req_1', tenantId: 'org_1' });
      });
    });
  });

  it('lets an inner scope override an outer value', () => {
    runWithCorrelation({ requestId: 'outer' }, () => {
      runWithCorrelation({ requestId: 'inner' }, () => {
        expect(getCorrelation().requestId).toBe('inner');
      });
    });
  });

  it('does not leak an inner scope back to the outer one', () => {
    runWithCorrelation({ requestId: 'req_1' }, () => {
      runWithCorrelation({ tenantId: 'org_1' }, () => undefined);
      expect(getCorrelation().tenantId).toBeUndefined();
    });
  });

  describe('addCorrelation', () => {
    it('adds fields to the current scope in place', () => {
      runWithCorrelation({ requestId: 'req_1' }, () => {
        // The real case: tenantId and userId are only known AFTER the token is
        // verified, which happens after the request id is assigned.
        addCorrelation({ tenantId: 'org_1', userId: 'usr_1' });

        expect(getCorrelation()).toStrictEqual({
          requestId: 'req_1',
          tenantId: 'org_1',
          userId: 'usr_1',
        });
      });
    });

    it('is visible across an await boundary within the same scope', async () => {
      await runWithCorrelation({ requestId: 'req_1' }, async () => {
        addCorrelation({ tenantId: 'org_1' });
        await Promise.resolve();
        expect(getCorrelation().tenantId).toBe('org_1');
      });
    });

    it('is a no-op outside a scope rather than an error', () => {
      expect(() => {
        addCorrelation({ tenantId: 'org_orphan' });
      }).not.toThrow();
      expect(getCorrelation()).toStrictEqual({});
    });
  });

  it('keeps concurrent scopes isolated across await points', async () => {
    const observed: Record<string, unknown> = {};

    await Promise.all([
      runWithCorrelation({ requestId: 'A', tenantId: 'org_A' }, async () => {
        await Promise.resolve();
        observed.a = getCorrelation().tenantId;
      }),
      runWithCorrelation({ requestId: 'B', tenantId: 'org_B' }, async () => {
        await Promise.resolve();
        observed.b = getCorrelation().tenantId;
      }),
    ]);

    // A module-level mutable variable would cross-contaminate here — which in a
    // multi-tenant product mislabels audit-relevant records.
    expect(observed).toStrictEqual({ a: 'org_A', b: 'org_B' });
  });

  it('returns the callback result', () => {
    expect(runWithCorrelation({ requestId: 'req_1' }, () => 42)).toBe(42);
  });
});
