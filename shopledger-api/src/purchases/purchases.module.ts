import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { LedgerService } from './ledger.service.js';
import { PriceService } from './price.service.js';
import { PurchasesController } from './purchases.controller.js';
import { PurchasesService } from './purchases.service.js';

@Module({
  imports: [CatalogModule],
  controllers: [PurchasesController],
  providers: [PurchasesService, LedgerService, PriceService],
})
export class PurchasesModule {}
