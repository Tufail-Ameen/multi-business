import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { PermissionGuard } from '../common/guards/permission.guard.js';
import { PlatformAdminGuard } from '../common/guards/platform-admin.guard.js';
import { TenantGuard } from '../common/guards/tenant.guard.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { IdentityService } from './identity.service.js';

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    IdentityService,
    JwtAuthGuard,
    TenantGuard,
    PermissionGuard,
    PlatformAdminGuard,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: TenantGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
  ],
  exports: [
    AuthService,
    IdentityService,
    JwtAuthGuard,
    TenantGuard,
    PermissionGuard,
    PlatformAdminGuard,
  ],
})
export class AuthModule {}
