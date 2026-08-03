import { describe, expect, it } from 'vitest';

import { ConfigurationError } from './errors';
import { loadConfig, type EnvironmentSource } from './load';

/**
 * =============================================================================
 * Configuration loader tests
 * =============================================================================
 * These are the tests that make the Phase 1 exit criterion checkable: "a missing
 * or malformed variable prevents startup with an actionable message".
 *
 * The most important test in this file is `reports every problem at once` — a
 * validator that stops at the first error turns a ten-variable mistake into ten
 * deploys, and that behaviour regresses silently unless asserted.
 * =============================================================================
 */

/** A minimal environment that passes validation. Tests override one key at a
 *  time so a failure names exactly one cause. */
function validEnvironment(overrides: EnvironmentSource = {}): EnvironmentSource {
  return {
    NODE_ENV: 'test',
    NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
    NEXT_PUBLIC_API_URL: 'http://localhost:4000',
    DATABASE_URL: 'postgresql://lookup_ai:pw@127.0.0.1:5432/lookup_ai',
    REDIS_URL: 'redis://:pw@127.0.0.1:6379/0',
    JWT_SECRET: 'x'.repeat(48),
    NEXTAUTH_SECRET: 'y'.repeat(48),
    // 32 bytes, base64 — the length is checked after decoding.
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    AI_DEFAULT_PROVIDER: 'anthropic',
    ANTHROPIC_API_KEY: 'sk-ant-test',
    ...overrides,
  };
}

describe('loadConfig', () => {
  it('accepts a complete environment and returns a frozen config', () => {
    const config = loadConfig(validEnvironment());

    expect(config.server.environment).toBe('test');
    expect(config.server.database.poolSize).toBe(10);
    expect(config.public.appUrl).toBe('http://localhost:3000');

    // Configuration is a fact about the process, not mutable state.
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.server)).toBe(true);
    expect(Object.isFrozen(config.server.security)).toBe(true);
  });

  it('applies documented defaults', () => {
    const config = loadConfig(validEnvironment());

    expect(config.server.ports.api).toBe(4000);
    expect(config.server.ports.worker).toBe(4100);
    expect(config.server.observability.logLevel).toBe('info');
    expect(config.server.observability.serviceName).toBe('lookup-ai');
    expect(config.server.security.accessTokenTtl).toBe('15m');
  });

  // --- The criterion that matters most --------------------------------------
  it('reports EVERY problem at once, not just the first', () => {
    const broken: EnvironmentSource = {
      NODE_ENV: 'test',
      NEXT_PUBLIC_APP_URL: 'not-a-url',
      NEXT_PUBLIC_API_URL: 'also-not-a-url',
      DATABASE_URL: 'mysql://wrong-engine',
      REDIS_URL: 'http://wrong-scheme',
      JWT_SECRET: 'too-short',
      NEXTAUTH_SECRET: 'also-too-short',
      ENCRYPTION_KEY: 'not-32-bytes',
    };

    let caught: unknown;
    try {
      loadConfig(broken);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ConfigurationError);
    const issues = (caught as ConfigurationError).issues;

    // Seven independent problems. A first-failure-only validator returns 1.
    expect(issues.length).toBeGreaterThanOrEqual(7);

    // Each message names its variable, so an operator can scan for it.
    const joined = issues.join('\n');
    for (const variable of [
      'NEXT_PUBLIC_APP_URL',
      'NEXT_PUBLIC_API_URL',
      'DATABASE_URL',
      'REDIS_URL',
      'JWT_SECRET',
      'NEXTAUTH_SECRET',
      'ENCRYPTION_KEY',
    ]) {
      expect(joined).toContain(variable);
    }
  });

  it('produces an actionable message, not just a type name', () => {
    let caught: unknown;
    try {
      loadConfig(validEnvironment({ ENCRYPTION_KEY: 'short' }));
    } catch (error) {
      caught = error;
    }

    const message = (caught as ConfigurationError).message;
    // Tells the operator how to generate a correct value.
    expect(message).toContain('openssl rand -base64 32');
    expect(message).toContain('pnpm env:check');
  });

  describe('required variables', () => {
    it.each([
      'DATABASE_URL',
      'REDIS_URL',
      'JWT_SECRET',
      'NEXTAUTH_SECRET',
      'ENCRYPTION_KEY',
      'NEXT_PUBLIC_APP_URL',
    ])('rejects a missing %s', (variable) => {
      const env = { ...validEnvironment() } as Record<string, string | undefined>;
      delete env[variable];

      expect(() => loadConfig(env)).toThrow(ConfigurationError);
    });

    it('treats a whitespace-only value as absent', () => {
      // A classic copy-paste artefact in .env files.
      expect(() => loadConfig(validEnvironment({ JWT_SECRET: '   ' }))).toThrow(ConfigurationError);
    });
  });

  describe('numeric coercion', () => {
    it('parses a valid port', () => {
      expect(loadConfig(validEnvironment({ API_PORT: '8080' })).server.ports.api).toBe(8080);
    });

    it.each(['0', '70000', '-1', 'abc', '12abc', '3.5'])('rejects port "%s"', (value) => {
      // "12abc" is the important case: parseInt would silently accept it as 12.
      expect(() => loadConfig(validEnvironment({ API_PORT: value }))).toThrow(ConfigurationError);
    });
  });

  describe('encryption key', () => {
    it('validates by DECODED byte length, not string length', () => {
      // 44 characters, but not valid base64 for 32 bytes.
      const wrong = '!'.repeat(44);
      expect(() => loadConfig(validEnvironment({ ENCRYPTION_KEY: wrong }))).toThrow(
        ConfigurationError,
      );
    });

    it('accepts exactly 32 decoded bytes', () => {
      const key = Buffer.alloc(32, 1).toString('base64');
      expect(
        loadConfig(validEnvironment({ ENCRYPTION_KEY: key })).server.security.encryptionKey,
      ).toBe(key);
    });

    it('rejects 31 and 33 bytes', () => {
      for (const size of [31, 33]) {
        const key = Buffer.alloc(size, 1).toString('base64');
        expect(() => loadConfig(validEnvironment({ ENCRYPTION_KEY: key }))).toThrow(
          ConfigurationError,
        );
      }
    });
  });

  describe('AI providers', () => {
    it('registers only configured providers', () => {
      const config = loadConfig(
        validEnvironment({ ANTHROPIC_API_KEY: 'sk-ant-x', OPENAI_API_KEY: 'sk-oai-x' }),
      );

      expect(config.server.ai.providers.anthropic).toBeDefined();
      expect(config.server.ai.providers.openai).toBeDefined();
      // Absent rather than present-with-empty-key, so the orchestrator can route
      // around it instead of failing at first invocation.
      expect(config.server.ai.providers.gemini).toBeUndefined();
    });

    it('rejects a default provider whose key is not set', () => {
      expect(() =>
        loadConfig(validEnvironment({ AI_DEFAULT_PROVIDER: 'gemini', GEMINI_API_KEY: undefined })),
      ).toThrow(ConfigurationError);
    });

    it('treats an empty key as not configured', () => {
      expect(() =>
        loadConfig(validEnvironment({ AI_DEFAULT_PROVIDER: 'openai', OPENAI_API_KEY: '' })),
      ).toThrow(ConfigurationError);
    });
  });

  describe('production guards', () => {
    const productionEnvironment = (overrides: EnvironmentSource = {}): EnvironmentSource =>
      validEnvironment({
        NODE_ENV: 'production',
        NEXT_PUBLIC_APP_URL: 'https://app.lookup-ai.example',
        NEXT_PUBLIC_API_URL: 'https://api.lookup-ai.example',
        ...overrides,
      });

    it('accepts a well-formed production environment', () => {
      expect(loadConfig(productionEnvironment()).server.isProduction).toBe(true);
    });

    it('requires TLS for the database outside development', () => {
      expect(loadConfig(productionEnvironment()).server.database.ssl).toBe(true);
      expect(loadConfig(validEnvironment()).server.database.ssl).toBe(false);
    });

    it('rejects a localhost app URL in production', () => {
      expect(() =>
        loadConfig(productionEnvironment({ NEXT_PUBLIC_APP_URL: 'http://localhost:3000' })),
      ).toThrow(ConfigurationError);
    });

    it('rejects the docker-compose development password in production', () => {
      // The value a developer copies from the template and forgets.
      expect(() =>
        loadConfig(
          productionEnvironment({
            DATABASE_URL: 'postgresql://lookup_ai:lookup_ai_dev_password@db:5432/lookup_ai',
          }),
        ),
      ).toThrow(ConfigurationError);
    });

    it('derives the staging stage from the app URL', () => {
      const config = loadConfig(
        productionEnvironment({ NEXT_PUBLIC_APP_URL: 'https://staging.lookup-ai.example' }),
      );
      expect(config.server.environment).toBe('staging');
      expect(config.server.isProduction).toBe(false);
    });
  });

  describe('public/server split', () => {
    it('keeps every secret out of the public surface', () => {
      const config = loadConfig(validEnvironment());

      // The whole point of the split: serialising the public config — which is
      // what reaches a browser — must not leak a credential.
      const serialisedPublic = JSON.stringify(config.public);
      for (const secret of [
        config.server.security.jwtSecret,
        config.server.security.sessionSecret,
        config.server.security.encryptionKey,
        config.server.database.url,
        config.server.redis.url,
      ]) {
        expect(serialisedPublic).not.toContain(secret);
      }

      expect(Object.keys(config.public).sort()).toStrictEqual(['apiUrl', 'appUrl', 'environment']);
    });
  });
});
