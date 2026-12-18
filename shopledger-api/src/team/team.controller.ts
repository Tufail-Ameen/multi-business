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
  CreateRoleDto,
  InviteUserDto,
  UpdateRoleDto,
  UpdateUserDto,
} from './team.dto.js';
import { TeamService } from './team.service.js';

@Controller()
@TenantRoute()
export class TeamController {
  constructor(private readonly team: TeamService) {}

  @Get('users')
  @RequirePermission('users.view')
  listUsers(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: Record<string, unknown>,
  ) {
    return this.team.listUsers(tenant, query);
  }

  @Post('users')
  @RequirePermission('users.invite')
  inviteUser(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Body() body: InviteUserDto,
  ) {
    return this.team.inviteUser(tenant, auth, body ?? {});
  }

  @Patch('users/:id')
  @RequirePermission('users.update')
  updateUser(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: UpdateUserDto,
  ) {
    return this.team.updateUser(tenant, auth, id, body ?? {});
  }

  @Delete('users/:id')
  @HttpCode(204)
  @RequirePermission('users.delete')
  removeUser(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
  ) {
    return this.team.removeUser(tenant, auth, id);
  }

  @Get('roles')
  @RequirePermission('roles.view')
  listRoles(@CurrentTenant() tenant: TenantContext) {
    return this.team.listRoles(tenant);
  }

  @Post('roles')
  @RequirePermission('roles.manage')
  createRole(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Body() body: CreateRoleDto,
  ) {
    return this.team.createRole(tenant, auth, body ?? {});
  }

  @Patch('roles/:id')
  @RequirePermission('roles.manage')
  updateRole(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: UpdateRoleDto,
  ) {
    return this.team.updateRole(tenant, auth, id, body ?? {});
  }

  @Delete('roles/:id')
  @HttpCode(204)
  @RequirePermission('roles.manage')
  deleteRole(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id') id: string,
  ) {
    return this.team.deleteRole(tenant, auth, id);
  }

  @Get('audit-logs')
  @RequirePermission('audit.view')
  auditLogs(
    @CurrentTenant() tenant: TenantContext,
    @Query() query: Record<string, unknown>,
  ) {
    return this.team.listAuditLogs(tenant, query);
  }
}
