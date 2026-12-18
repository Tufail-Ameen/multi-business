import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentAuth } from '../common/decorators/current-auth.decorator.js';
import { CurrentTenant } from '../common/decorators/current-tenant.decorator.js';
import { RequirePermission } from '../common/decorators/require-permission.decorator.js';
import { TenantRoute } from '../common/decorators/tenant-route.decorator.js';
import type { AuthContext, TenantContext } from '../common/types/auth.types.js';
import type {
  CreateCategoryDto,
  ReorderCategoriesDto,
  UpdateCategoryDto,
} from './catalog.dto.js';
import { CatalogService } from './catalog.service.js';

@Controller('categories')
@TenantRoute()
export class CategoriesController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  @RequirePermission('categories.view')
  list(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Query() query: Record<string, unknown>,
  ) {
    return this.catalog.listCategories(tenant, auth, query);
  }

  @Post()
  @RequirePermission('categories.create')
  create(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Body() body: CreateCategoryDto,
  ) {
    return this.catalog.createCategory(tenant, auth, body ?? {});
  }

  @Post('reorder')
  @HttpCode(200)
  @RequirePermission('categories.update')
  reorder(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Body() body: ReorderCategoriesDto,
  ) {
    return this.catalog.reorderCategories(tenant, auth, body ?? {});
  }

  @Get(':id')
  @RequirePermission('categories.view')
  get(@CurrentTenant() tenant: TenantContext, @Param('id') id: string) {
    return this.catalog.getCategory(tenant, id);
  }

  @Patch(':id')
  @RequirePermission('categories.update')
  update(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: UpdateCategoryDto,
  ) {
    return this.catalog.updateCategory(tenant, auth, id, body ?? {});
  }

  @Delete(':id')
  @RequirePermission('categories.delete')
  remove(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
  ) {
    return this.catalog.deleteCategory(tenant, auth, id);
  }
}
