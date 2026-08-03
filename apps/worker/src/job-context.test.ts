import { describe, expect, it } from 'vitest';

import { getCorrelation } from '@lookup-ai/logger';

import { runJob, type JobEnvelope } from './job-context';

/**
 * =============================================================================
 * Job correlation tests
 * =============================================================================
 * These cover the second half of a Phase 1 exit criterion: "a request produces
 * correlated log lines across API and worker".
 *
 * The API half is proven by the middleware; this proves the worker inherits the
 * same `requestId` from the job payload, which is the only way correlation can
 * survive a process boundary.
 * =============================================================================
 */

function anEnvelope(overrides: Partial<JobEnvelope> = {}): JobEnvelope {
  return {
    jobName: 'sync-search-analytics',
    jobId: 'job_01H',
    attempt: 1,
    ...overrides,
  };
}

describe('runJob', () => {
  it('inherits requestId, tenantId and userId from the envelope', async () => {
    await runJob(
      anEnvelope({ requestId: 'req_from_api', tenantId: 'org_1', userId: 'usr_1' }),
      async () => {
        // Everything logged inside the handler now carries the identifiers of the
        // API request that enqueued this job.
        expect(getCorrelation()).toStrictEqual({
          requestId: 'req_from_api',
          tenantId: 'org_1',
          userId: 'usr_1',
          jobName: 'sync-search-analytics',
          jobId: 'job_01H',
          attempt: 1,
        });
      },
    );
  });

  it('always adds job identifiers even without inherited correlation', async () => {
    // A scheduled job has no originating request — but must still be traceable.
    await runJob(anEnvelope(), async () => {
      const correlation = getCorrelation();
      expect(correlation.jobName).toBe('sync-search-analytics');
      expect(correlation.attempt).toBe(1);
      expect(correlation.requestId).toBeUndefined();
    });
  });

  it('omits absent identifiers rather than setting them to undefined', async () => {
    await runJob(anEnvelope({ requestId: 'req_1' }), async () => {
      // `exactOptionalPropertyTypes` is enabled, and a record carrying
      // `"tenantId": undefined` is noise in every log line.
      expect(Object.keys(getCorrelation()).sort()).toStrictEqual([
        'attempt',
        'jobId',
        'jobName',
        'requestId',
      ]);
    });
  });

  it('preserves correlation across await points inside the handler', async () => {
    await runJob(anEnvelope({ requestId: 'req_1' }), async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 1));
      // Real handlers await network and database calls; correlation must survive
      // every one of them.
      expect(getCorrelation().requestId).toBe('req_1');
    });
  });

  it('records the attempt number so a retry is distinguishable', async () => {
    await runJob(anEnvelope({ attempt: 3 }), async () => {
      expect(getCorrelation().attempt).toBe(3);
    });
  });

  it('returns the handler result', async () => {
    const result = await runJob(anEnvelope(), async () => 'done');
    expect(result).toBe('done');
  });

  it('propagates a handler failure to the caller', async () => {
    // The queue must see the rejection so it can count the attempt and back off.
    await expect(
      runJob(anEnvelope(), async () => {
        throw new Error('vendor refused');
      }),
    ).rejects.toThrow('vendor refused');
  });

  it('keeps concurrent jobs isolated', async () => {
    const observed: Record<string, unknown> = {};

    await Promise.all([
      runJob(anEnvelope({ jobId: 'job_A', requestId: 'req_A' }), async () => {
        await Promise.resolve();
        observed.a = getCorrelation().requestId;
      }),
      runJob(anEnvelope({ jobId: 'job_B', requestId: 'req_B' }), async () => {
        await Promise.resolve();
        observed.b = getCorrelation().requestId;
      }),
    ]);

    // A worker processes many jobs concurrently. Cross-contamination here would
    // attribute one tenant's work to another in the logs.
    expect(observed).toStrictEqual({ a: 'req_A', b: 'req_B' });
  });
});
