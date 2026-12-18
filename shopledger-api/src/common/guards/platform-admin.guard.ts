import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { PLATFORM_MANAGE_BUSINESSES } from '../permissions/permissions.js';
import { AppError } from '../errors/app-error.js';
import type { AuthContext } from '../types/auth.types.js';
import { IdentityService } from '../../auth/identity.service.js';

@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(private readonly identity: IdentityService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<Request & { auth: AuthContext }>();

    if (!req.auth?.user?.isPlatformAdmin) {
      throw new AppError(
        403,
        'PLATFORM_ACCESS_DENIED',
        'Platform administrator access is required',
      );
    }

    const role = await this.identity.getPlatformRole(req.auth.user);
    if (
      !role ||
      !Array.isArray(role.permissions) ||
      !role.permissions.includes(PLATFORM_MANAGE_BUSINESSES)
    ) {
      throw new AppError(
        403,
        'PLATFORM_ACCESS_DENIED',
        'Explicit platform.manage_businesses permission is required',
      );
    }

    req.auth.platformRole = role;
    return true;
  }
}
