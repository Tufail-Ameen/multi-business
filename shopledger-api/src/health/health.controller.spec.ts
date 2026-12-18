import { Test, TestingModule } from '@nestjs/testing';
import { HealthCheckService, MongooseHealthIndicator } from '@nestjs/terminus';
import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  let controller: HealthController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: HealthCheckService,
          useValue: { check: vi.fn(async (indicators) => {
            for (const indicator of indicators) {
              await indicator();
            }
            return { status: 'ok', info: { mongodb: { status: 'up' } } };
          }) },
        },
        {
          provide: MongooseHealthIndicator,
          useValue: {
            pingCheck: vi.fn(async () => ({ mongodb: { status: 'up' } })),
          },
        },
      ],
    }).compile();

    controller = module.get(HealthController);
  });

  it('live returns ok', () => {
    const result = controller.live();
    expect(result.status).toBe('ok');
    expect(result.service).toBe('shopledger-api');
  });

  it('ready pings mongodb', async () => {
    const result = await controller.ready();
    expect(result.status).toBe('ok');
  });
});
