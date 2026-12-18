import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentAuth } from '../common/decorators/current-auth.decorator.js';
import { CurrentTenant } from '../common/decorators/current-tenant.decorator.js';
import { RequirePermission } from '../common/decorators/require-permission.decorator.js';
import { TenantRoute } from '../common/decorators/tenant-route.decorator.js';
import type { AuthContext, TenantContext } from '../common/types/auth.types.js';
import type {
  CheckStockDto,
  InventoryAdjustDto,
  InventoryOpeningStockDto,
} from './catalog.dto.js';
import { CatalogService } from './catalog.service.js';

@Controller('inventory')
@TenantRoute()
export class InventoryController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('movements')
  @RequirePermission('inventory.view')
  movements(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: Record<string, unknown>,
  ) {
    return this.catalog.listMovements(tenant, query);
  }

  @Get('low-stock')
  @RequirePermission('inventory.view')
  lowStock(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: Record<string, unknown>,
  ) {
    return this.catalog.listLowStock(tenant, query);
  }

  @Get('stock/:productId')
  @RequirePermission('inventory.view')
  stock(
    @CurrentTenant() tenant: TenantContext,
    @Param('productId') productId: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.catalog.getStock(tenant, productId, query);
  }

  @Post('check-stock')
  @HttpCode(200)
  @RequirePermission('inventory.view')
  check(
    @CurrentTenant() tenant: TenantContext,
    @Body() body: CheckStockDto,
  ) {
    return this.catalog.checkStock(tenant, body ?? {});
  }

  @Post('adjust')
  @RequirePermission('inventory.adjust')
  adjust(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Body() body: InventoryAdjustDto,
  ) {
    return this.catalog.adjustStock(tenant, auth, body ?? {});
  }

  @Post('opening-stock')
  @RequirePermission('inventory.adjust')
  opening(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Body() body: InventoryOpeningStockDto,
  ) {
    return this.catalog.openingStock(tenant, auth, body ?? {});
  }
}
