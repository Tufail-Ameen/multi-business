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
  CreatePurchaseDto,
  CreateSupplierDto,
  CreateSupplierPaymentDto,
  UpdatePurchaseDto,
  UpdateSupplierDto,
} from './purchases.dto.js';
import { PurchasesService } from './purchases.service.js';

@Controller()
@TenantRoute()
export class PurchasesController {
  constructor(private readonly purchases: PurchasesService) {}

  @Get('suppliers')
  @RequirePermission('suppliers.view')
  listSuppliers(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: Record<string, unknown>,
  ) {
    return this.purchases.listSuppliers(tenant, query);
  }

  @Post('suppliers')
  @RequirePermission('suppliers.create')
  createSupplier(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Body() body: CreateSupplierDto,
  ) {
    return this.purchases.createSupplier(tenant, auth, body ?? {});
  }

  @Get('suppliers/:id')
  @RequirePermission('suppliers.view')
  getSupplier(@CurrentTenant() tenant: TenantContext, @Param('id') id: string) {
    return this.purchases.getSupplier(tenant, id);
  }

  @Patch('suppliers/:id')
  @RequirePermission('suppliers.update')
  updateSupplier(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: UpdateSupplierDto,
  ) {
    return this.purchases.updateSupplier(tenant, auth, id, body ?? {});
  }

  @Delete('suppliers/:id')
  @RequirePermission('suppliers.delete')
  deleteSupplier(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
  ) {
    return this.purchases.deleteSupplier(tenant, auth, id);
  }

  @Get('suppliers/:id/ledger')
  @RequirePermission('supplier_ledger.view')
  ledger(
    @CurrentTenant() tenant: TenantContext,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.purchases.getLedger(tenant, id, query);
  }

  @Get('suppliers/:id/payments')
  @RequirePermission('supplier_payments.view')
  listPayments(
    @CurrentTenant() tenant: TenantContext,
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.purchases.listPayments(tenant, id, query);
  }

  @Post('suppliers/:id/payments')
  @RequirePermission('supplier_payments.create')
  createPayment(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: CreateSupplierPaymentDto,
  ) {
    return this.purchases.createPayment(tenant, auth, id, body ?? {});
  }

  @Get('purchases')
  @RequirePermission('purchases.view')
  listPurchases(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: Record<string, unknown>,
  ) {
    return this.purchases.listPurchases(tenant, query);
  }

  @Get('reports/purchase-prices')
  @RequirePermission('purchases.view')
  priceReport(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: Record<string, unknown>,
  ) {
    return this.purchases.purchasePriceReport(tenant, query);
  }

  @Get('reports/purchase-price-hints')
  @RequirePermission('purchases.view')
  priceHints(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: Record<string, unknown>,
  ) {
    return this.purchases.purchasePriceHints(tenant, query);
  }

  @Get('reports/purchase-prices/:productId')
  @RequirePermission('purchases.view')
  priceDetail(
    @CurrentTenant() tenant: TenantContext,
    @Param('productId') productId: string,
  ) {
    return this.purchases.purchasePriceDetail(tenant, productId);
  }

  @Post('purchases')
  @RequirePermission('purchases.create')
  createPurchase(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Body() body: CreatePurchaseDto,
  ) {
    return this.purchases.createPurchase(tenant, auth, body ?? {});
  }

  @Get('purchases/:id')
  @RequirePermission('purchases.view')
  getPurchase(@CurrentTenant() tenant: TenantContext, @Param('id') id: string) {
    return this.purchases.getPurchase(tenant, id);
  }

  @Patch('purchases/:id')
  @RequirePermission('purchases.update')
  updatePurchase(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: UpdatePurchaseDto,
  ) {
    return this.purchases.updatePurchase(tenant, auth, id, body ?? {});
  }

  @Post('purchases/:id/confirm')
  @HttpCode(200)
  @RequirePermission('purchases.confirm')
  confirm(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
  ) {
    return this.purchases.confirmPurchase(tenant, auth, id);
  }

  @Post('purchases/:id/cancel')
  @HttpCode(200)
  @RequirePermission('purchases.update')
  cancel(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
  ) {
    return this.purchases.cancelPurchase(tenant, auth, id);
  }

  @Delete('purchases/:id')
  @RequirePermission('purchases.delete')
  deletePurchase(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
  ) {
    return this.purchases.deletePurchase(tenant, auth, id);
  }
}
