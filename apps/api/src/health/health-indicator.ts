import { connect } from 'node:net';

/** Outcome of one dependency check. */
export interface IndicatorResult {
  readonly name: string;
  readonly status: 'up' | 'down';
  readonly durationMs: number;
  /** Present only when `down`. Must never contain credentials — see `describe`. */
  readonly error?: string;
}

/** A named dependency check. */
export interface HealthIndicator {
  readonly name: string;
  readonly check: () => Promise<IndicatorResult>;
}

/**
 * =============================================================================
 * Health indicators
 * =============================================================================
 * SCOPE, STATED HONESTLY
 *   These are TCP reachability checks. They prove the host is resolvable and the
 *   port is accepting connections — which is exactly what catches a wrong host,
 *   a wrong port, a firewall rule, or a dead container.
 *
 *   They do NOT prove credentials are valid or that a schema exists. Doing so
 *   requires a protocol-level client, and Phase 1 has neither a database client
 *   nor a Redis client yet. Adding `pg` and `ioredis` now purely for a health
 *   check would be a dependency the ORM decision in Phase 3 might replace.
 *
 *   Phase 3 replaces the Postgres indicator with `SELECT 1`; Phase 5 replaces
 *   the Redis indicator with `PING`. The registry shape does not change.
 *
 * WHY NOT SKIP READINESS UNTIL THEN
 *   Because a `/ready` that always returns OK is worse than none: it tells the
 *   orchestrator to send traffic to an instance that cannot serve it.
 * =============================================================================
 */

/** How long a dependency has to answer before it is considered down. */
const DEFAULT_TIMEOUT_MS = 2_000;

/**
 * Extracts host and port from a connection URL without exposing credentials.
 *
 * Returns the parsed parts only — never the URL itself, because a connection
 * string contains a password and this value ends up in logs and error messages.
 */
export function parseEndpoint(
  url: string,
  defaultPort: number,
): { readonly host: string; readonly port: number } | null {
  try {
    const parsed = new URL(url);
    const port = parsed.port === '' ? defaultPort : Number(parsed.port);
    if (parsed.hostname === '' || !Number.isInteger(port)) return null;
    return { host: parsed.hostname, port };
  } catch {
    // A malformed URL is a configuration problem, but it must not throw from a
    // health check — the check reports `down` and the reason instead.
    return null;
  }
}

/**
 * Builds an indicator that checks a TCP endpoint is accepting connections.
 *
 * @param name indicator name, surfaced in the readiness response
 * @param url connection URL (its credentials are never read or logged)
 * @param defaultPort port to assume when the URL omits one
 * @param timeoutMs how long to wait before declaring the dependency down
 */
export function createTcpIndicator(
  name: string,
  url: string,
  defaultPort: number,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): HealthIndicator {
  return {
    name,
    check: async (): Promise<IndicatorResult> => {
      const startedAt = process.hrtime.bigint();
      const elapsed = (): number => Number(process.hrtime.bigint() - startedAt) / 1_000_000;

      const endpoint = parseEndpoint(url, defaultPort);
      if (endpoint === null) {
        return {
          name,
          status: 'down',
          durationMs: elapsed(),
          error: 'connection URL is malformed',
        };
      }

      return new Promise<IndicatorResult>((resolve) => {
        const socket = connect({ host: endpoint.host, port: endpoint.port });

        // Exactly one resolution, whichever event fires first. Without this
        // guard a socket that errors after timing out would resolve twice.
        let settled = false;
        const settle = (result: IndicatorResult): void => {
          if (settled) return;
          settled = true;
          socket.destroy();
          resolve(result);
        };

        socket.setTimeout(timeoutMs);

        socket.once('connect', () => {
          settle({ name, status: 'up', durationMs: elapsed() });
        });

        socket.once('timeout', () => {
          settle({
            name,
            status: 'down',
            durationMs: elapsed(),
            error: `did not respond within ${String(timeoutMs)}ms`,
          });
        });

        socket.once('error', (error: NodeJS.ErrnoException) => {
          // The error CODE only (ECONNREFUSED, ENOTFOUND). The full message can
          // include the resolved address, which we do not need to expose.
          settle({
            name,
            status: 'down',
            durationMs: elapsed(),
            error: error.code ?? 'connection failed',
          });
        });
      });
    },
  };
}
