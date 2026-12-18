import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentAuth } from '../common/decorators/current-auth.decorator.js';
import { CurrentTenant } from '../common/decorators/current-tenant.decorator.js';
import { RequirePermission } from '../common/decorators/require-permission.decorator.js';
import { TenantRoute } from '../common/decorators/tenant-route.decorator.js';
import type { AuthContext, TenantContext } from '../common/types/auth.types.js';
import type {
  CreateProductDto,
  CreateVariantDto,
  ProductImageDto,
  UpdateProductDto,
  UpdateVariantDto,
} from './catalog.dto.js';
import { CatalogService } from './catalog.service.js';

@Controller('products')
@TenantRoute()
export class ProductsController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @RequirePermission('products.view')
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: Record<string, unknown>,
  ) {
    return this.catalog.listProducts(tenant, query);
  }

  @Get('low-stock')
  @RequirePermission('inventory.view')
  lowStock(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: Record<string, unknown>,
  ) {
    return this.catalog.listLowStock(tenant, query);
  }

  @Post()
  @RequirePermission('products.create')
  create(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Body() body: CreateProductDto,
  ) {
    return this.catalog.createProduct(tenant, auth, body ?? {});
  }

  @Get(':id')
  @RequirePermission('products.view')
  get(@CurrentTenant() tenant: TenantContext, @Param('id') id: string) {
    return this.catalog.getProduct(tenant, id);
  }

  @Put(':id')
  @RequirePermission('products.update')
  replace(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: UpdateProductDto,
  ) {
    return this.catalog.updateProduct(tenant, auth, id, body ?? {});
  }

  @Patch(':id')
  @RequirePermission('products.update')
  update(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: UpdateProductDto,
  ) {
    return this.catalog.updateProduct(tenant, auth, id, body ?? {});
  }

  @Post(':id/image')
  @HttpCode(200)
  @RequirePermission('products.update')
  image(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: ProductImageDto,
  ) {
    return this.catalog.setProductImage(tenant, auth, id, body ?? {});
  }

  @Delete(':id')
  @RequirePermission('products.delete')
  remove(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
  ) {
    return this.catalog.archiveProduct(tenant, auth, id);
  }

  @Get(':id/variants')
  @RequirePermission('products.view')
  variants(@CurrentTenant() tenant: TenantContext, @Param('id') id: string) {
    return this.catalog.listVariants(tenant, id);
  }

  @Post(':id/variants')
  @RequirePermission('products.create')
  createVariant(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: CreateVariantDto,
  ) {
    return this.catalog.createVariant(tenant, auth, id, body ?? {});
  }

  @Patch(':productId/variants/:variantId')
  @RequirePermission('products.update')
  updateVariant(
    @CurrentTenant() tenant: TenantContext,
    @Param('productId') productId: string,
    @Param('variantId') variantId: string,
    @Body() body: UpdateVariantDto,
  ) {
    return this.catalog.updateVariant(
      tenant,
      productId,
      variantId,
      body ?? {},
    );
  }
}
