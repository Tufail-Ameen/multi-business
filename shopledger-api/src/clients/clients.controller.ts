import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentTenant } from '../common/decorators/current-tenant.decorator.js';
import { RequirePermission } from '../common/decorators/require-permission.decorator.js';
import { TenantRoute } from '../common/decorators/tenant-route.decorator.js';
import type { TenantContext } from '../common/types/auth.types.js';
import type {
  CreateClientDto,
  ListClientsQueryDto,
  UpdateClientDto,
} from './clients.dto.js';
import { ClientsService } from './clients.service.js';

@Controller('clients')
@TenantRoute()
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  @RequirePermission('clients.view')
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: ListClientsQueryDto,
  ) {
    return this.clients.list(tenant, query);
  }

  @Get(':id')
  @RequirePermission('clients.view')
  get(@CurrentTenant() tenant: TenantContext, @Param('id') id: string) {
    return this.clients.get(tenant, id);
  }

  @Post()
  @RequirePermission('clients.create')
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body() body: CreateClientDto,
  ) {
    return this.clients.create(tenant, body ?? {});
  }

  @Put(':id')
  @RequirePermission('clients.update')
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id') id: string,
    @Body() body: UpdateClientDto,
  ) {
    return this.clients.update(tenant, id, body ?? {});
  }

  @Delete(':id')
  @RequirePermission('clients.delete')
  remove(@CurrentTenant() tenant: TenantContext, @Param('id') id: string) {
    return this.clients.remove(tenant, id);
  }
}
