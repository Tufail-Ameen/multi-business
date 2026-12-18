/** Business-scoped permission catalog — mirrors Express `shared/permissions.js`. */

export const PLATFORM_MANAGE_BUSINESSES = 'platform.manage_businesses';

export const OWNER_PERMISSIONS = ['*'] as const;

export const BUSINESS_PERMISSIONS = [
  'dashboard.view',
  'clients.view',
  'clients.create',
  'clients.update',
  'clients.delete',
  'products.view',
  'products.create',
  'products.update',
  'products.delete',
  'categories.view',
  'categories.create',
  'categories.update',
  'categories.delete',
  'inventory.view',
  'inventory.adjust',
  'suppliers.view',
  'suppliers.create',
  'suppliers.update',
  'suppliers.delete',
  'purchases.view',
  'purchases.create',
  'purchases.update',
  'purchases.delete',
  'purchases.confirm',
  'supplier_payments.view',
  'supplier_payments.create',
  'supplier_ledger.view',
  'invoices.view',
  'invoices.create',
  'invoices.update',
  'invoices.delete',
  'invoices.change_status',
  'invoices.print',
  'rate_lists.view',
  'rate_lists.create',
  'rate_lists.update',
  'rate_lists.delete',
  'rate_lists.send',
  'users.view',
  'users.invite',
  'users.update',
  'users.delete',
  'roles.view',
  'roles.manage',
  'business.manage_team',
  'business.settings',
  'audit.view',
  'orders.view',
  'orders.create',
  'orders.update',
  'orders.convert',
  'reports.view',
] as const;

export type BusinessPermission = (typeof BUSINESS_PERMISSIONS)[number];

const BUSINESS_PERMISSION_SET = new Set<string>(BUSINESS_PERMISSIONS);

export type SystemRoleTemplate = {
  slug: string;
  name: string;
  description: string;
  permissions: string[];
  isSystem: true;
};

export const SYSTEM_ROLE_TEMPLATES: SystemRoleTemplate[] = [
  {
    slug: 'business_owner',
    name: 'Business Owner',
    description: 'Full access within this business (not platform admin)',
    permissions: [...OWNER_PERMISSIONS],
    isSystem: true,
  },
  {
    slug: 'invoice_operator',
    name: 'Invoice Operator',
    description: 'Create and manage invoices and clients',
    permissions: [
      'dashboard.view',
      'clients.view',
      'clients.create',
      'clients.update',
      'products.view',
      'categories.view',
      'inventory.view',
      'invoices.view',
      'invoices.create',
      'invoices.update',
      'invoices.print',
      'rate_lists.view',
      'rate_lists.create',
      'rate_lists.update',
      'rate_lists.delete',
      'rate_lists.send',
      'orders.view',
      'orders.update',
      'orders.convert',
    ],
    isSystem: true,
  },
  {
    slug: 'inventory_manager',
    name: 'Inventory Manager',
    description: 'Products, stock, vendors, and purchases',
    permissions: [
      'dashboard.view',
      'products.view',
      'products.create',
      'products.update',
      'products.delete',
      'categories.view',
      'categories.create',
      'categories.update',
      'categories.delete',
      'inventory.view',
      'inventory.adjust',
      'suppliers.view',
      'suppliers.create',
      'suppliers.update',
      'suppliers.delete',
      'purchases.view',
      'purchases.create',
      'purchases.update',
      'purchases.delete',
      'purchases.confirm',
      'supplier_payments.view',
      'supplier_payments.create',
      'supplier_ledger.view',
    ],
    isSystem: true,
  },
  {
    slug: 'order_booker',
    name: 'Order Booker',
    description: 'Customers, rate lists, and orders',
    permissions: [
      'dashboard.view',
      'clients.view',
      'clients.create',
      'clients.update',
      'products.view',
      'orders.view',
      'orders.create',
      'orders.update',
      'rate_lists.view',
      'rate_lists.create',
      'rate_lists.update',
      'rate_lists.delete',
      'rate_lists.send',
    ],
    isSystem: true,
  },
  {
    slug: 'manager',
    name: 'Manager',
    description: 'Broad read access across operations',
    permissions: [
      'dashboard.view',
      'products.view',
      'categories.view',
      'inventory.view',
      'clients.view',
      'invoices.view',
      'rate_lists.view',
      'suppliers.view',
      'purchases.view',
      'supplier_payments.view',
      'supplier_ledger.view',
      'orders.view',
      'reports.view',
    ],
    isSystem: true,
  },
];

export function hasBusinessPermission(
  grantedPermissions: unknown,
  requiredPermission: string,
): boolean {
  if (!requiredPermission) return true;
  if (!Array.isArray(grantedPermissions) || !grantedPermissions.length) {
    return false;
  }
  if (requiredPermission === PLATFORM_MANAGE_BUSINESSES) {
    return grantedPermissions.includes(PLATFORM_MANAGE_BUSINESSES);
  }
  if (grantedPermissions.includes('*')) return true;
  return grantedPermissions.includes(requiredPermission);
}

export function slugifyRoleName(name: unknown): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

export function sanitizeBusinessPermissions(
  permissions: unknown,
  { allowWildcard = false }: { allowWildcard?: boolean } = {},
): string[] {
  if (!Array.isArray(permissions)) return [];
  const cleaned: string[] = [];
  for (const permission of permissions) {
    if (typeof permission !== 'string') continue;
    if (permission === '*') {
      if (allowWildcard) cleaned.push('*');
      continue;
    }
    if (permission === PLATFORM_MANAGE_BUSINESSES) continue;
    if (BUSINESS_PERMISSION_SET.has(permission)) cleaned.push(permission);
  }
  return [...new Set(cleaned)];
}
