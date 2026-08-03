/*
 * `ExceptionFilter.catch(exception, host)` is Nest's filter entry point, not a
 * promise handler — but the `promise/*` rules match on the method NAME alone, so
 * every invocation in this file trips them. Disabled once here, with the reason,
 * rather than repeating an inline disable at each call site.
 */
/* eslint-disable promise/prefer-await-to-then, promise/valid-params */

import { type ArgumentsHost, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { createSilentLogger, runWithCorrelation } from '@lookup-ai/logger';
import {
  AuthenticationError,
  AuthorisationError,
  BudgetExceededError,
  ConflictError,
  NotFoundError,
  RateLimitedError,
  ReauthorisationRequiredError,
  ValidationError,
  VendorContractError,
  VendorRateLimitedError,
  VendorTimeoutError,
  VendorUnavailableError,
} from '@lookup-ai/shared';

import { ProblemDetailsFilter } from './problem-details.filter';

/**
 * =============================================================================
 * Problem-details filter tests
 * =============================================================================
 * This is a security boundary as much as a formatting one: it is the last place
 * an internal detail could escape to a client. So the tests assert both the
 * mapping table AND the non-disclosure property.
 *
 * Nest's ArgumentsHost is faked rather than using @nestjs/testing: the filter
 * only needs `switchToHttp()`, and a fake keeps the test fast and free of
 * framework bootstrapping.
 * =============================================================================
 */

interface CapturedResponse {
  status: number;
  contentType: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function invokeFilter(exception: unknown, url = '/v1/projects'): CapturedResponse {
  const captured: CapturedResponse = { status: 0, contentType: '', headers: {}, body: {} };

  const response = {
    status(code: number) {
      captured.status = code;
      return this;
    },
    type(value: string) {
      captured.contentType = value;
      return this;
    },
    json(payload: Record<string, unknown>) {
      captured.body = payload;
      return this;
    },
    setHeader(name: string, value: string) {
      captured.headers[name] = value;
    },
  };

  // A minimal fake: the filter only ever calls `switchToHttp()`. Cast through
  // `unknown` rather than `any` so no unsafe-any value enters the call.
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ originalUrl: url, method: 'GET' }),
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;

  const filter = new ProblemDetailsFilter(createSilentLogger());
  filter.catch(exception, host);

  return captured;
}

describe('ProblemDetailsFilter', () => {
  describe('mapping table', () => {
    it.each([
      [
        new ValidationError([{ field: 'siteUrl', code: 'invalid_url', message: 'bad' }]),
        422,
        'validation-failed',
      ],
      [new AuthenticationError(), 401, 'authentication-required'],
      [new AuthorisationError('project:write'), 403, 'permission-denied'],
      [new NotFoundError('Project'), 404, 'resource-not-found'],
      [new ConflictError('version mismatch'), 409, 'conflict'],
      [new ReauthorisationRequiredError('github'), 409, 'integration-reauthorisation-required'],
      [new RateLimitedError(30), 429, 'rate-limited'],
      [new VendorRateLimitedError('semrush', 45), 429, 'rate-limited'],
      [new BudgetExceededError(), 429, 'ai-budget-exceeded'],
      [new VendorTimeoutError('jira', 5000), 504, 'upstream-timeout'],
      [new VendorUnavailableError('wordpress', 503), 502, 'upstream-unavailable'],
      [
        new VendorContractError('google-analytics-4', 'missing rows'),
        502,
        'upstream-contract-changed',
      ],
    ])('maps %s to %i %s', (exception, expectedStatus, expectedSlug) => {
      const result = invokeFilter(exception);

      expect(result.status).toBe(expectedStatus);
      expect(result.body.status).toBe(expectedStatus);
      expect(result.body.type).toBe(`https://docs.lookup-ai.example/errors/${expectedSlug}`);
    });

    it('maps an unknown error to a generic 500', () => {
      const result = invokeFilter(
        new Error('connection string postgres://user:hunter2@db/x failed'),
      );

      expect(result.status).toBe(500);
      expect(result.body.type).toContain('internal-error');
    });

    it('passes through a Nest HttpException status', () => {
      expect(invokeFilter(new NotFoundException('Cannot GET /x')).status).toBe(404);
      expect(invokeFilter(new HttpException('teapot', HttpStatus.I_AM_A_TEAPOT)).status).toBe(418);
    });

    it('reports a reauthorisation need as 409, not 401', () => {
      // The CALLER is authenticated; the integration is not. A 401 would make a
      // dashboard log the user out, which is the wrong remedy entirely.
      expect(invokeFilter(new ReauthorisationRequiredError('jira')).status).toBe(409);
    });
  });

  // --- The non-disclosure property -----------------------------------------
  describe('never leaks internal detail', () => {
    it('suppresses the message of an unmapped error', () => {
      const leaky = new Error('FATAL: password authentication failed for user "lookup_ai"');
      const result = invokeFilter(leaky);

      const serialised = JSON.stringify(result.body);
      expect(serialised).not.toContain('password authentication failed');
      expect(serialised).not.toContain('lookup_ai');
      expect(result.body.detail).toContain('Quote the request id');
    });

    it('suppresses a vendor payload on a contract error', () => {
      const result = invokeFilter(
        new VendorContractError('semrush', 'unexpected field "internal_debug_token"'),
      );

      // The vendor's response body is theirs, not ours to republish.
      expect(JSON.stringify(result.body)).not.toContain('internal_debug_token');
    });

    it('never includes a stack trace', () => {
      const result = invokeFilter(new Error('boom'));
      expect(JSON.stringify(result.body)).not.toContain('at ');
      expect(result.body).not.toHaveProperty('stack');
    });
  });

  describe('response shape', () => {
    it('uses the problem+json media type, not application/json', () => {
      expect(invokeFilter(new NotFoundError('Project')).contentType).toBe(
        'application/problem+json',
      );
    });

    it('always includes the requestId from the correlation scope', () => {
      runWithCorrelation({ requestId: 'req_abc' }, () => {
        expect(invokeFilter(new NotFoundError('Project')).body.requestId).toBe('req_abc');
      });
    });

    it('falls back to "unknown" outside a correlation scope rather than omitting it', () => {
      // A missing field would break a client that always reads it.
      expect(invokeFilter(new NotFoundError('Project')).body.requestId).toBe('unknown');
    });

    it('records the requested path as instance', () => {
      expect(invokeFilter(new NotFoundError('Project'), '/v1/projects/42').body.instance).toBe(
        '/v1/projects/42',
      );
    });

    it('includes field-level errors for a validation failure, all at once', () => {
      const result = invokeFilter(
        new ValidationError([
          { field: 'siteUrl', code: 'invalid_url', message: 'Must be an absolute https URL.' },
          { field: 'pageSize', code: 'out_of_range', message: 'Must be between 1 and 100.' },
        ]),
      );

      // Reporting one field at a time turns a two-field mistake into two requests.
      expect(result.body.errors).toHaveLength(2);
    });

    it('omits the errors extension for non-validation failures', () => {
      expect(invokeFilter(new NotFoundError('Project')).body).not.toHaveProperty('errors');
    });
  });

  describe('Retry-After', () => {
    it('is set from our own rate limit', () => {
      expect(invokeFilter(new RateLimitedError(30)).headers['Retry-After']).toBe('30');
    });

    it('is set from a vendor-supplied value', () => {
      expect(invokeFilter(new VendorRateLimitedError('semrush', 45)).headers['Retry-After']).toBe(
        '45',
      );
    });

    it('falls back to a conservative default when the vendor omits it', () => {
      // Several vendors 429 without Retry-After. Omitting the header would invite
      // an immediate retry and a longer ban.
      expect(invokeFilter(new VendorRateLimitedError('semrush', null)).headers['Retry-After']).toBe(
        '60',
      );
    });

    it('is absent for errors that are not rate limits', () => {
      expect(invokeFilter(new NotFoundError('Project')).headers['Retry-After']).toBeUndefined();
    });
  });
});
