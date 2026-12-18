import {
  Body,
  Controller,
  Delete,
  Get,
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
  CreateInvoiceDto,
  InvoiceStatusDto,
  UpdateInvoiceDto,
} from './invoices.dto.js';
import { InvoicesService } from './invoices.service.js';

@Controller('invoices')
@TenantRoute()
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  @RequirePermission('invoices.view')
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: Record<string, unknown>,
  ) {
    return this.invoices.list(tenant, query);
  }

  @Post()
  @RequirePermission('invoices.create')
  create(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Body() body: CreateInvoiceDto,
  ) {
    return this.invoices.create(tenant, auth, body ?? {});
  }

  @Get(':id')
  @RequirePermission('invoices.view')
  get(@CurrentTenant() tenant: TenantContext, @Param('id') id: string) {
    return this.invoices.get(tenant, id);
  }

  @Patch(':id/status')
  @RequirePermission('invoices.change_status')
  changeStatus(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: InvoiceStatusDto,
  ) {
    return this.invoices.changeStatus(tenant, auth, id, body ?? {});
  }

  @Patch(':id')
  @RequirePermission('invoices.update')
  update(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: UpdateInvoiceDto,
  ) {
    return this.invoices.update(tenant, auth, id, body ?? {});
  }

  @Delete(':id')
  @RequirePermission('invoices.delete')
  remove(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
  ) {
    return this.invoices.remove(tenant, auth, id);
  }
}
