import { Controller, Get } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  MongooseHealthIndicator,
} from '@nestjs/terminus';
import { Public } from '../common/decorators/public.decorator.js';

@Controller()
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly mongoose: MongooseHealthIndicator,
  ) {}

  /** Liveness — process is up (no dependency checks). */
  @Public()
  @Get('health')
  live() {
    return {
      status: 'ok',
      service: 'shopledger-api',
      timestamp: new Date().toISOString(),
    };
  }

  /** Readiness — MongoDB must respond. */
  @Public()
  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([
      () => this.mongoose.pingCheck('mongodb', { timeout: 1000 }),
    ]);
  }
}
