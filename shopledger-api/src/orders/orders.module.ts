import { Module } from '@nestjs/common';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { RateListsModule } from '../rate-lists/rate-lists.module.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';

@Module({
  imports: [InvoicesModule, RateListsModule],
  controllers: [OrdersController],
  providers: [OrdersService],
})
export class OrdersModule {}
