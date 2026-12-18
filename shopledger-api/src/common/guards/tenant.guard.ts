import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectConnection } from '@nestjs/mongoose';
import type { Request } from 'express';
import type { Connection } from 'mongoose';
import { PLATFORM_MANAGE_BUSINESSES } from '../permissions/permissions.js';
import { AppError } from '../errors/app-error.js';
import type {
  AuthContext,
  BusinessDoc,
  TenantContext,
} from '../types/auth.types.js';
import { getDb } from '../../database/mongo.js';
import { IdentityService } from '../../auth/identity.service.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { TENANT_ROUTE_KEY } from '../decorators/tenant-route.metadata.js';

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectConnection() private readonly connection: Connection,
    private readonly identity: IdentityService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const isTenantRoute = this.reflector.getAllAndOverride<boolean>(
      TENANT_ROUTE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!isTenantRoute) return true;

    const req = context
      .switchToHttp()
      .getRequest<Request & { auth: AuthContext; tenant?: TenantContext }>();

    if (!req.auth?.user) {
      throw new AppError(
        401,
        'AUTHENTICATION_REQUIRED',
        'A valid Bearer access token is required',
      );
    }

    const headerBusinessId = req.headers['x-business-id'];
    const requestedBusinessId =
      (typeof headerBusinessId === 'string' ? headerBusinessId : undefined) ||
      req.auth.activeBusinessId;

    if (!requestedBusinessId) {
      throw new AppError(
        400,
        'BUSINESS_CONTEXT_REQUIRED',
        'X-Business-Id is required',
      );
    }
    if (requestedBusinessId !== req.auth.activeBusinessId) {
      throw new AppError(
        403,
        'BUSINESS_ACCESS_DENIED',
        'Switch to this business before accessing its data',
      );
    }

    const db = getDb(this.connection);
    const business = (await db.collection('businesses').findOne({
      id: requestedBusinessId,
    })) as BusinessDoc | null;

    if (!business) {
      throw new AppError(404, 'BUSINESS_NOT_FOUND', 'Business not found');
    }
    if (business.status !== 'active') {
      throw new AppError(403, 'BUSINESS_SUSPENDED', 'Business is suspended');
    }

    let role = null;
    if (req.auth.user.isPlatformAdmin) {
      const platformRole = await this.identity.getPlatformRole(req.auth.user);
      if (
        !platformRole ||
        !platformRole.permissions.includes(PLATFORM_MANAGE_BUSINESSES)
      ) {
        throw new AppError(
          403,
          'PLATFORM_ACCESS_DENIED',
          'Explicit platform.manage_businesses permission is required',
        );
      }
    } else {
      const membershipContext = await this.identity.getMembershipContext(
        req.auth.user.id,
        requestedBusinessId,
      );
      if (!membershipContext) {
        throw new AppError(
          403,
          'BUSINESS_ACCESS_DENIED',
          'You do not have access to this business',
        );
      }
      role = membershipContext.role;
    }

    req.tenant = { business, businessId: business.id, role };
    return true;
  }
}
