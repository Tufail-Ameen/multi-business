import { applyDecorators, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../guards/jwt-auth.guard.js';
import { TenantGuard } from '../guards/tenant.guard.js';

/** Authenticate + resolve X-Business-Id (Express `tenantRoute`). */
export function TenantRoute() {
  return applyDecorators(UseGuards(JwtAuthGuard, TenantGuard));
}
