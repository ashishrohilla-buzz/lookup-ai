import {
  type DynamicModule,
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common';

import { type AppConfig } from '@lookup-ai/config';

import { HealthModule } from './health/health.module';
import { CorrelationMiddleware } from './observability/correlation.middleware';
import { ObservabilityModule } from './observability/observability.module';

/**
 * =============================================================================
 * Root application module
 * =============================================================================
 * Composes feature modules; contains no business logic itself.
 *
 * PHASE 1 CONTENTS
 *   * ObservabilityModule — validated configuration and the logger (global)
 *   * HealthModule        — /health and /ready
 *   * CorrelationMiddleware — request id on every route
 *
 *   There are still no business endpoints. `/health` and `/ready` are
 *   infrastructure, not features.
 *
 * HOW THIS GROWS (Clean Architecture)
 *   Each feature module owns four layers, with dependencies pointing only
 *   inwards:
 *
 *     domain/          entities, value objects, domain events   (imports nothing)
 *       ^
 *     application/     use cases, ports (interfaces)            (imports domain)
 *       ^
 *     infrastructure/  adapters: repositories, HTTP clients     (implements ports)
 *       ^
 *     presentation/    controllers, DTOs, guards                (calls use cases)
 *
 *   Phase 2 adds AuthModule; Phase 3 DatabaseModule and ProjectsModule; Phase 6+
 *   IntegrationsModule with one adapter per connector. Connector implementations
 *   are infrastructure behind application ports, so adding a vendor never changes
 *   a use case.
 * =============================================================================
 */
@Module({})
export class AppModule implements NestModule {
  /**
   * Builds the root module around already-validated configuration.
   *
   * Configuration is passed in from the bootstrap rather than loaded here: it is
   * read once at the process boundary, so a module that loaded it again could
   * disagree with what the bootstrap validated.
   *
   * @param config validated configuration
   * @param buildVersion deploy identifier, attached to every log record
   */
  public static forRoot(config: AppConfig, buildVersion: string): DynamicModule {
    return {
      module: AppModule,
      imports: [ObservabilityModule.forRoot(config, buildVersion), HealthModule],
    };
  }

  /**
   * Applies correlation to every route.
   *
   * Registered as middleware rather than an interceptor because middleware runs
   * before guards — so a request rejected during authentication still has a
   * request id, which is the id the customer quotes to support.
   */
  public configure(consumer: MiddlewareConsumer): void {
    // Express 5 requires a named wildcard; the bare '*' pattern from Express 4
    // throws a path-to-regexp parse error at startup.
    consumer.apply(CorrelationMiddleware).forRoutes('{*path}');
  }
}
