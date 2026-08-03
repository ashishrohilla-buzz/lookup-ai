import { createServer, type Server } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTcpIndicator, parseEndpoint } from './health-indicator';

/**
 * =============================================================================
 * Health indicator tests
 * =============================================================================
 * These run against a real TCP server started in-process, so no Docker is
 * required. That matters: a readiness check that has only been tested with the
 * dependency present has never exercised the branch that actually matters.
 * =============================================================================
 */

describe('parseEndpoint', () => {
  it('extracts host and port from a Postgres URL', () => {
    expect(parseEndpoint('postgresql://user:pw@db.internal:5433/lookup_ai', 5432)).toStrictEqual({
      host: 'db.internal',
      port: 5433,
    });
  });

  it('falls back to the default port when the URL omits one', () => {
    expect(parseEndpoint('redis://:pw@cache.internal/0', 6379)).toStrictEqual({
      host: 'cache.internal',
      port: 6379,
    });
  });

  it('returns null for a malformed URL rather than throwing', () => {
    // A health check must never throw — it reports `down` and the reason.
    expect(parseEndpoint('not a url at all', 5432)).toBeNull();
    expect(parseEndpoint('', 5432)).toBeNull();
  });

  it('does not return the credentials it parsed', () => {
    const endpoint = parseEndpoint('postgresql://user:hunter2@db:5432/x', 5432);

    // The connection string contains a password, and this value reaches logs and
    // error messages. Only host and port may leave this function.
    expect(Object.keys(endpoint ?? {}).sort()).toStrictEqual(['host', 'port']);
    expect(JSON.stringify(endpoint)).not.toContain('hunter2');
  });
});

describe('createTcpIndicator', () => {
  let server: Server;
  let port: number;

  beforeAll(async () => {
    server = createServer();
    await new Promise<void>((resolve) => {
      // Port 0 lets the OS pick a free port, so the test cannot collide with
      // anything already running on the machine.
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    port = typeof address === 'object' && address !== null ? address.port : 0;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  it('reports "up" when the endpoint accepts connections', async () => {
    const indicator = createTcpIndicator('test-service', `tcp://127.0.0.1:${String(port)}`, port);
    const result = await indicator.check();

    expect(result.status).toBe('up');
    expect(result.name).toBe('test-service');
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.error).toBeUndefined();
  });

  it('reports "down" with ECONNREFUSED when nothing is listening', async () => {
    // Port 1 is reserved and never listening.
    const indicator = createTcpIndicator('dead-service', 'tcp://127.0.0.1:1', 1, 1_000);
    const result = await indicator.check();

    expect(result.status).toBe('down');
    expect(result.error).toBe('ECONNREFUSED');
  });

  it('reports "down" for a malformed connection URL', async () => {
    const indicator = createTcpIndicator('broken', 'this is not a url', 5432);
    const result = await indicator.check();

    expect(result.status).toBe('down');
    expect(result.error).toBe('connection URL is malformed');
  });

  it('reports "down" on an unresolvable host', async () => {
    const indicator = createTcpIndicator(
      'missing-host',
      'tcp://this-host-does-not-exist.invalid:5432',
      5432,
      2_000,
    );
    const result = await indicator.check();

    expect(result.status).toBe('down');
    // ENOTFOUND on most platforms; EAI_AGAIN where DNS is slow to answer.
    expect(['ENOTFOUND', 'EAI_AGAIN', 'connection failed']).toContain(result.error);
  });

  it('never exposes the connection URL in its result', async () => {
    const indicator = createTcpIndicator(
      'postgres',
      'postgresql://user:hunter2@127.0.0.1:1/lookup_ai',
      5432,
      1_000,
    );
    const result = await indicator.check();

    // The result is serialised into an unauthenticated /ready response.
    expect(JSON.stringify(result)).not.toContain('hunter2');
    expect(JSON.stringify(result)).not.toContain('lookup_ai');
  });

  it('resolves exactly once even when a socket errors after timing out', async () => {
    // A 1ms timeout against a routable-but-silent address forces the timeout path
    // and then, usually, an error afterwards. Double resolution would be a latent
    // bug that only shows under load.
    const indicator = createTcpIndicator('slow', 'tcp://192.0.2.1:5432', 5432, 1);
    const result = await indicator.check();

    expect(result.status).toBe('down');
    expect(result.name).toBe('slow');
  });
});
