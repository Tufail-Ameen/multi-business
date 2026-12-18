import { Module } from '@nestjs/common';
import { RateListsController } from './rate-lists.controller.js';
import { RateListsService } from './rate-lists.service.js';

@Module({
  controllers: [RateListsController],
  providers: [RateListsService],
  exports: [RateListsService],
})
export class RateListsModule {}
