import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { REQUIRE_PERMISSION_KEY } from '../decorators/require-permission.decorator.js';
import {
  hasBusinessPermission,
  PLATFORM_MANAGE_BUSINESSES,
} from '../permissions/permissions.js';
import { AppError } from '../errors/app-error.js';
import type { AuthContext, TenantContext } from '../types/auth.types.js';

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const permission = this.reflector.getAllAndOverride<string | undefined>(
      REQUIRE_PERMISSION_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!permission) return true;

    const req = context.switchToHttp().getRequest<
      Request & { auth: AuthContext; tenant: TenantContext }
    >();

    if (permission === PLATFORM_MANAGE_BUSINESSES) {
      throw new AppError(
        403,
        'PLATFORM_ACCESS_DENIED',
        'Platform administrator access is required',
      );
    }

    // Platform admins may read tenant data after switch; writes still need membership role.
    if (req.auth.user.isPlatformAdmin && permission.endsWith('.view')) {
      return true;
    }

    if (!req.tenant) {
      throw new AppError(
        400,
        'BUSINESS_CONTEXT_REQUIRED',
        'X-Business-Id is required',
      );
    }

    const permissions = req.tenant.role ? req.tenant.role.permissions : [];
    if (!hasBusinessPermission(permissions, permission)) {
      throw new AppError(
        403,
        'PERMISSION_DENIED',
        `Permission '${permission}' is required`,
      );
    }
    return true;
  }
}
