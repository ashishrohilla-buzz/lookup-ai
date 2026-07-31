import { Module } from '@nestjs/common';

/**
 * =============================================================================
 * Root application module
 * =============================================================================
 * INTENTIONALLY EMPTY.
 *
 * Phase 0 delivers a bootable Nest application with ZERO controllers, providers
 * and routes — the API responds 404 to everything, which is the correct
 * behaviour for a foundation with no business logic.
 *
 * HOW THIS GROWS (Clean Architecture)
 *   The root module composes *feature* modules; it never contains business
 *   logic itself. Each feature module owns four layers, with dependencies only
 *   ever pointing inwards:
 *
 *     domain/          entities, value objects, domain events   (no imports at all)
 *       ^
 *     application/     use cases, ports (interfaces)            (imports domain)
 *       ^
 *     infrastructure/  adapters: DB repositories, HTTP clients  (implements ports)
 *       ^
 *     presentation/    controllers, DTOs, guards                (calls use cases)
 *
 *   Concretely, `@Module({ imports: [...] })` below will list things like
 *   `ConfigModule`, `DatabaseModule`, `AuthModule` (Phase 2), `ProjectsModule`
 *   (Phase 3) and `IntegrationsModule` (Phase 6+). Connector implementations
 *   (WordPress, GitHub, Jira, GA4, GSC, Clarity, Semrush, calendars, AI
 *   providers) are infrastructure adapters behind application-layer ports, so
 *   adding a vendor never changes a use case.
 * =============================================================================
 */
@Module({
  imports: [],
  controllers: [],
  providers: [],
})
export class AppModule {}
