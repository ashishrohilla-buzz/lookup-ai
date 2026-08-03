import { type DynamicModule, Global, Module } from '@nestjs/common';

import { type AppConfig } from '@lookup-ai/config';
import { createLogger, type Logger } from '@lookup-ai/logger';

import { CONFIG, LOGGER } from './tokens';

/**
 * =============================================================================
 * Observability module
 * =============================================================================
 * Provides the two things every other module needs: validated configuration and
 * a logger.
 *
 * `@Global` is used sparingly and deliberately. These two providers are genuinely
 * cross-cutting — requiring every feature module to import them would be
 * ceremony that teaches people to copy imports without thinking. Nothing else
 * should be global.
 *
 * Configuration is passed IN rather than loaded here, because it is loaded once
 * at the process boundary in main.ts, before Nest starts. A module that loaded
 * its own config would read the environment a second time and could disagree
 * with the bootstrap.
 * =============================================================================
 */
@Global()
@Module({})
export class ObservabilityModule {
  /**
   * @param config the already-validated configuration from the bootstrap
   * @param buildVersion the deploy identifier, attached to every log record
   */
  public static forRoot(config: AppConfig, buildVersion: string): DynamicModule {
    const logger: Logger = createLogger(
      {
        level: config.server.observability.logLevel,
        serviceName: config.server.observability.serviceName,
        // Pretty output locally; JSON everywhere else. Never pretty in
        // production: it is slow and breaks log ingestion.
        pretty: config.server.environment === 'development',
      },
      {
        service: 'api',
        environment: config.server.environment,
        version: buildVersion,
      },
    );

    return {
      module: ObservabilityModule,
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: LOGGER, useValue: logger },
      ],
      exports: [CONFIG, LOGGER],
    };
  }
}
