import { runWithCorrelation } from '@lookup-ai/logger';

/**
 * =============================================================================
 * Job correlation
 * =============================================================================
 * Extracted from main.ts so it can be tested without starting the worker —
 * importing a module that calls `bootstrap()` at load time would spawn a real
 * process during the test run.
 * =============================================================================
 */

/**
 * The shape of every queue message.
 *
 * `requestId` travels in the PAYLOAD deliberately: correlation cannot cross a
 * process boundary any other way, and without it the trail dies exactly where
 * the interesting work begins. Phase 5 makes this the base type every job
 * extends.
 */
export interface JobEnvelope {
  readonly jobName: string;
  readonly jobId: string;
  readonly attempt: number;
  /** Propagated from the API request that enqueued this job. */
  readonly requestId?: string;
  readonly tenantId?: string;
  readonly userId?: string;
}

/**
 * Runs a job handler inside the correlation scope carried by its envelope.
 *
 * This is what makes a worker log line traceable back to the click that caused
 * it. Phase 5's queue consumer wraps every handler in it.
 *
 * @param envelope the job's identifiers, including inherited correlation
 * @param handler the work to perform
 * @returns whatever the handler returns
 */
export async function runJob<T>(envelope: JobEnvelope, handler: () => Promise<T>): Promise<T> {
  return runWithCorrelation(
    {
      // Absent keys are omitted rather than set to `undefined`, so records do not
      // carry empty fields (`exactOptionalPropertyTypes` is enabled).
      ...(envelope.requestId === undefined ? {} : { requestId: envelope.requestId }),
      ...(envelope.tenantId === undefined ? {} : { tenantId: envelope.tenantId }),
      ...(envelope.userId === undefined ? {} : { userId: envelope.userId }),
      jobName: envelope.jobName,
      jobId: envelope.jobId,
      attempt: envelope.attempt,
    },
    handler,
  );
}
