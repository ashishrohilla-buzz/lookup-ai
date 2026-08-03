import { Module } from '@nestjs/common';

import { HealthController } from './health.controller';

/**
 * Health and readiness endpoints.
 *
 * The first module with a controller. It is infrastructure, not a feature: it
 * has no domain, no use case and no persistence, which is why it does not follow
 * the four-layer structure the feature modules will.
 */
@Module({
  controllers: [HealthController],
})
export class HealthModule {}
