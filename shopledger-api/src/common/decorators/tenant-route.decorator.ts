import { SetMetadata } from '@nestjs/common';
import { TENANT_ROUTE_KEY } from './tenant-route.metadata.js';

export { TENANT_ROUTE_KEY };

/** Mark a route as tenant-scoped so the global TenantGuard resolves X-Business-Id. */
export function TenantRoute() {
  return SetMetadata(TENANT_ROUTE_KEY, true);
}
