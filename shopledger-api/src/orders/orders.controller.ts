import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentAuth } from '../common/decorators/current-auth.decorator.js';
import { CurrentTenant } from '../common/decorators/current-tenant.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { RequirePermission } from '../common/decorators/require-permission.decorator.js';
import { TenantRoute } from '../common/decorators/tenant-route.decorator.js';
import type { AuthContext, TenantContext } from '../common/types/auth.types.js';
import type {
  ConvertOrderDto,
  CreateOrderDto,
  PublicStoreOrderDto,
  StoreLinkDto,
  UpdateOrderDto,
} from './orders.dto.js';
import { OrdersService } from './orders.service.js';

@Controller()
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Public()
  @Get('public/store/:token')
  publicStore(
    @Param('token') token: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.orders.publicStore(token, query);
  }

  @Public()
  @Post('public/store/:token/orders')
  publicPlaceOrder(
    @Param('token') token: string,
    @Body() body: PublicStoreOrderDto,
  ) {
    return this.orders.publicPlaceOrder(token, body ?? {});
  }

  @Get('store-link')
  @TenantRoute()
  @RequirePermission('rate_lists.send')
  getStoreLink(@CurrentTenant() tenant: TenantContext) {
    return this.orders.getStoreLink(tenant);
  }

  @Post('store-link')
  @HttpCode(200)
  @TenantRoute()
  @RequirePermission('rate_lists.send')
  postStoreLink(
    @CurrentTenant() tenant: TenantContext,
    @Body() body: StoreLinkDto,
  ) {
    return this.orders.postStoreLink(tenant, body ?? {});
  }

  @Get('orders')
  @TenantRoute()
  @RequirePermission('orders.view')
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: Record<string, unknown>,
  ) {
    return this.orders.list(tenant, query);
  }

  @Post('orders')
  @TenantRoute()
  @RequirePermission('orders.create')
  create(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Body() body: CreateOrderDto,
  ) {
    return this.orders.create(tenant, auth, body ?? {});
  }

  @Get('orders/:id')
  @TenantRoute()
  @RequirePermission('orders.view')
  get(@CurrentTenant() tenant: TenantContext, @Param('id') id: string) {
    return this.orders.get(tenant, id);
  }

  @Patch('orders/:id')
  @TenantRoute()
  @RequirePermission('orders.update')
  update(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: UpdateOrderDto,
  ) {
    return this.orders.update(tenant, auth, id, body ?? {});
  }

  @Post('orders/:id/convert')
  @TenantRoute()
  @RequirePermission('orders.convert')
  convert(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: ConvertOrderDto,
  ) {
    return this.orders.convert(tenant, auth, id, body ?? {});
  }
}
