import { Controller, Get, Inject, Res } from '@nestjs/common';
import { type Response } from 'express';

import { type AppConfig } from '@lookup-ai/config';

import { CONFIG } from '../observability/tokens';

import { createTcpIndicator, type HealthIndicator, type IndicatorResult } from './health-indicator';

/** Readiness response shape. */
interface ReadinessResponse {
  readonly status: 'ready' | 'not_ready';
  readonly checks: readonly IndicatorResult[];
}

/**
 * =============================================================================
 * Health endpoints
 * =============================================================================
 * THE LIVENESS / READINESS DISTINCTION IS THE POINT.
 *
 *   `/health` — is the process alive? **No dependency checks.**
 *   `/ready`  — can this instance serve traffic? Dependencies included.
 *
 * WHY `/health` MUST NOT CHECK DEPENDENCIES
 *   Liveness failure means "restart me". If `/health` failed when the database
 *   blipped, the orchestrator would restart every healthy instance
 *   simultaneously — converting a brief database issue into a full outage, and
 *   removing the very capacity needed to recover. This is a well-known
 *   self-inflicted incident and the reason the two endpoints exist separately.
 *
 * BOTH ARE UNAUTHENTICATED, AND BOTH REVEAL NOTHING
 *   No version numbers, no dependency hostnames, no connection strings. An
 *   unauthenticated endpoint that leaks infrastructure detail is reconnaissance
 *   for an attacker.
 * =============================================================================
 */
@Controller()
export class HealthController {
  private readonly indicators: readonly HealthIndicator[];

  public constructor(@Inject(CONFIG) config: AppConfig) {
    // Built once: the connection URLs never change during the process lifetime,
    // and re-parsing them per request would be wasted work on a hot endpoint.
    this.indicators = [
      createTcpIndicator('postgres', config.server.database.url, 5432),
      createTcpIndicator('redis', config.server.redis.url, 6379),
    ];
  }

  /**
   * Liveness. Answers only "is this process running and able to respond?".
   *
   * Deliberately trivial and always 200 while the event loop is responsive — if
   * the process is wedged, it will not answer at all, which is the signal.
   */
  @Get('health')
  public health(): { readonly status: 'ok' } {
    return { status: 'ok' };
  }

  /**
   * Readiness. Checks every dependency and reports per-check detail.
   *
   * Returns **503** when anything is down, so a load balancer removes this
   * instance from rotation rather than sending it traffic it cannot serve.
   */
  @Get('ready')
  public async ready(@Res() response: Response): Promise<void> {
    // Concurrent, not sequential: readiness is polled frequently and the checks
    // are independent, so serialising them would multiply the latency.
    const checks = await Promise.all(this.indicators.map(async (indicator) => indicator.check()));

    const ready = checks.every((check) => check.status === 'up');
    const body: ReadinessResponse = {
      status: ready ? 'ready' : 'not_ready',
      checks,
    };

    response.status(ready ? 200 : 503).json(body);
  }
}
