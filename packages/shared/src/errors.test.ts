import { describe, expect, it } from 'vitest';

import {
  AiUnavailableError,
  AppError,
  assertNever,
  AuthenticationError,
  AuthorisationError,
  BudgetExceededError,
  ConflictError,
  InfrastructureError,
  isAppError,
  NotFoundError,
  RateLimitedError,
  ReauthorisationRequiredError,
  ValidationError,
  VendorContractError,
  VendorError,
  VendorRateLimitedError,
  VendorTimeoutError,
  VendorUnavailableError,
} from './errors';

/**
 * =============================================================================
 * Error taxonomy tests
 * =============================================================================
 * The `instanceof` assertions look trivial and are the most important thing here.
 * Subclassing a built-in breaks the prototype chain unless
 * `Object.setPrototypeOf` is called — and when it breaks, EVERY error falls
 * through the exception filter's mapping to a generic 500. A customer sees
 * "internal server error" instead of "reconnect GitHub", and nothing in the code
 * looks wrong.
 * =============================================================================
 */

describe('error taxonomy', () => {
  describe('prototype chain', () => {
    it.each([
      new ValidationError([]),
      new AuthenticationError(),
      new AuthorisationError('project:write'),
      new NotFoundError('Project'),
      new ConflictError('version mismatch'),
      new InfrastructureError('database unreachable'),
      new RateLimitedError(30),
      new VendorRateLimitedError('semrush', 45),
      new ReauthorisationRequiredError('github'),
      new VendorUnavailableError('jira'),
      new VendorTimeoutError('wordpress', 5000),
      new VendorContractError('google-analytics-4', 'missing rows'),
      new BudgetExceededError(),
      new AiUnavailableError(),
    ])('$constructor.name is instanceof Error and AppError', (error) => {
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(AppError);
      expect(isAppError(error)).toBe(true);
    });

    it('preserves the specific subclass, not just the base', () => {
      const error = new ReauthorisationRequiredError('github');

      // The filter branches on the specific class; a broken chain would make this
      // false while `instanceof AppError` stayed true.
      expect(error).toBeInstanceOf(ReauthorisationRequiredError);
      expect(error).toBeInstanceOf(VendorError);
      expect(error).not.toBeInstanceOf(NotFoundError);
    });

    it('reports the concrete subclass in `name`', () => {
      expect(new NotFoundError('Project').name).toBe('NotFoundError');
      expect(new VendorRateLimitedError('semrush', null).name).toBe('VendorRateLimitedError');
    });

    it('produces a usable stack trace', () => {
      expect(new NotFoundError('Project').stack).toContain('NotFoundError');
    });
  });

  describe('machine-readable properties', () => {
    it.each([
      [new ValidationError([]), 'validation_failed', 'fatal'],
      [new AuthenticationError(), 'authentication_required', 'fatal'],
      [new AuthorisationError('x'), 'permission_denied', 'fatal'],
      [new NotFoundError('x'), 'resource_not_found', 'fatal'],
      [new ConflictError('x'), 'conflict', 'fatal'],
      [new InfrastructureError('x'), 'infrastructure_error', 'retryable'],
      [new RateLimitedError(1), 'rate_limited', 'retryable-after'],
      [new VendorRateLimitedError('p', 1), 'vendor_rate_limited', 'retryable-after'],
      [
        new ReauthorisationRequiredError('p'),
        'integration_reauthorisation_required',
        'needs-action',
      ],
      [new VendorUnavailableError('p'), 'upstream_unavailable', 'retryable'],
      [new VendorTimeoutError('p', 1), 'upstream_timeout', 'retryable'],
      [new VendorContractError('p', 'x'), 'upstream_contract_changed', 'fatal'],
      [new BudgetExceededError(), 'ai_budget_exceeded', 'needs-action'],
      [new AiUnavailableError(), 'ai_unavailable', 'retryable'],
    ])('exposes a stable code and retryability', (error, code, retryability) => {
      expect(error.code).toBe(code);
      expect(error.retryability).toBe(retryability);
    });

    it('marks a revoked grant as needing human action, never retryable', () => {
      // Retrying a revoked token cannot succeed, and presenting it as a 5xx is
      // what makes integrations "randomly stop working" for a customer.
      expect(new ReauthorisationRequiredError('jira').retryability).toBe('needs-action');
    });

    it('marks a changed vendor contract as fatal, not retryable', () => {
      // An unchanged mapper against an unchanged response will fail identically.
      expect(new VendorContractError('semrush', 'x').retryability).toBe('fatal');
    });
  });

  describe('context', () => {
    it('records the provider on every vendor error', () => {
      expect(new VendorTimeoutError('wordpress', 3000).context).toMatchObject({
        provider: 'wordpress',
        timeoutMs: 3000,
      });
    });

    it('records the required permission on an authorisation failure', () => {
      expect(new AuthorisationError('integration:connect').context.permission).toBe(
        'integration:connect',
      );
    });

    it('merges caller-supplied context without losing built-in fields', () => {
      const error = new VendorUnavailableError('github', 503, { projectId: 'prj_1' });

      expect(error.context).toMatchObject({
        provider: 'github',
        upstreamStatus: 503,
        projectId: 'prj_1',
      });
    });

    it('omits an absent optional status rather than setting it undefined', () => {
      expect(new VendorUnavailableError('github').context).not.toHaveProperty('upstreamStatus');
    });

    it('defaults to an empty context', () => {
      expect(new AuthenticationError().context).toStrictEqual({});
    });
  });

  describe('cause chain', () => {
    it('preserves the original error as `cause`', () => {
      const root = new Error('ECONNREFUSED');
      const wrapped = new InfrastructureError('database unreachable', {}, { cause: root });

      // Losing the cause is the most common reason a production stack trace is
      // useless.
      expect(wrapped.cause).toBe(root);
    });
  });

  describe('ValidationError', () => {
    it('carries every field error so the API can report them all at once', () => {
      const error = new ValidationError([
        { field: 'siteUrl', code: 'invalid_url', message: 'Must be absolute.' },
        { field: 'pageSize', code: 'out_of_range', message: 'Must be 1-100.' },
      ]);

      expect(error.fieldErrors).toHaveLength(2);
      expect(error.message).toContain('2 field(s)');
    });
  });

  describe('rate limits', () => {
    it('carries our own retry-after as a number', () => {
      expect(new RateLimitedError(30).retryAfterSeconds).toBe(30);
    });

    it('allows a null vendor retry-after, because several vendors omit the header', () => {
      expect(new VendorRateLimitedError('semrush', null).retryAfterSeconds).toBeNull();
    });
  });

  describe('helpers', () => {
    it('isAppError rejects non-AppError values', () => {
      expect(isAppError(new Error('plain'))).toBe(false);
      expect(isAppError('a string')).toBe(false);
      expect(isAppError(null)).toBe(false);
      expect(isAppError(undefined)).toBe(false);
    });

    it('assertNever throws, so an unhandled union member fails loudly', () => {
      // Reached only when a runtime value escapes the type system.
      expect(() => assertNever('unexpected' as never)).toThrow('Unhandled case');
    });
  });
});
