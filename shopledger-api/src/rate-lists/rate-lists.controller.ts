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
import { Public } from '../common/decorators/public.decorator.js';
import { RequirePermission } from '../common/decorators/require-permission.decorator.js';
import { TenantRoute } from '../common/decorators/tenant-route.decorator.js';
import type { AuthContext, TenantContext } from '../common/types/auth.types.js';
import type {
  BulkOutreachDto,
  CreateRateListDto,
  DuplicateRateListDto,
  SendRateListDto,
  UpdateRateListDto,
} from './rate-lists.dto.js';
import { RateListsService } from './rate-lists.service.js';

@Controller()
export class RateListsController {
  constructor(private readonly rateLists: RateListsService) {}

  @Get('rate-lists')
  @TenantRoute()
  @RequirePermission('rate_lists.view')
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: Record<string, unknown>,
  ) {
    return this.rateLists.list(tenant, query);
  }

  @Post('rate-lists/bulk-outreach')
  @HttpCode(200)
  @TenantRoute()
  @RequirePermission('rate_lists.send')
  bulk(
    @CurrentTenant() tenant: TenantContext,
    @Body() body: BulkOutreachDto,
  ) {
    return this.rateLists.bulkOutreach(tenant, body ?? {});
  }

  @Get('clients/:clientId/rate-lists')
  @TenantRoute()
  @RequirePermission('rate_lists.view')
  forClient(
    @CurrentTenant() tenant: TenantContext,
    @Param('clientId') clientId: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.rateLists.listForClient(tenant, clientId, query);
  }

  @Post('rate-lists')
  @TenantRoute()
  @RequirePermission('rate_lists.create')
  create(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Body() body: CreateRateListDto,
  ) {
    return this.rateLists.create(tenant, auth, body ?? {});
  }

  @Get('rate-lists/:id')
  @TenantRoute()
  @RequirePermission('rate_lists.view')
  get(@CurrentTenant() tenant: TenantContext, @Param('id') id: string) {
    return this.rateLists.get(tenant, id);
  }

  @Patch('rate-lists/:id')
  @TenantRoute()
  @RequirePermission('rate_lists.update')
  update(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: UpdateRateListDto,
  ) {
    return this.rateLists.update(tenant, auth, id, body ?? {});
  }

  @Delete('rate-lists/:id')
  @TenantRoute()
  @RequirePermission('rate_lists.delete')
  remove(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
  ) {
    return this.rateLists.remove(tenant, auth, id);
  }

  @Post('rate-lists/:id/send')
  @HttpCode(200)
  @TenantRoute()
  @RequirePermission('rate_lists.send')
  send(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: SendRateListDto,
  ) {
    return this.rateLists.send(tenant, auth, id, body ?? {});
  }

  @Post('rate-lists/:id/duplicate')
  @TenantRoute()
  @RequirePermission('rate_lists.create')
  duplicate(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: DuplicateRateListDto,
  ) {
    return this.rateLists.duplicate(tenant, auth, id, body ?? {});
  }

  @Public()
  @Get('public/rate-lists/:token')
  publicGet(@Param('token') token: string) {
    return this.rateLists.publicGet(token);
  }
}
