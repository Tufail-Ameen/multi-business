import { Module } from '@nestjs/common';
import { CatalogService } from './catalog.service.js';
import { CategoriesController } from './categories.controller.js';
import { InventoryController } from './inventory.controller.js';
import { ProductImageService } from './product-image.service.js';
import { ProductsController } from './products.controller.js';
import { StockService } from './stock.service.js';
import { UploadsController } from './uploads.controller.js';

@Module({
  controllers: [
    CategoriesController,
    ProductsController,
    InventoryController,
    UploadsController,
  ],
  providers: [CatalogService, StockService, ProductImageService],
  exports: [StockService, ProductImageService, CatalogService],
})
export class CatalogModule {}
