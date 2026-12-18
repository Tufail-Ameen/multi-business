import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { TenantContext } from '../types/auth.types.js';

export const CurrentTenant = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): TenantContext => {
    const req = ctx
      .switchToHttp()
      .getRequest<Request & { tenant: TenantContext }>();
    return req.tenant;
  },
);
