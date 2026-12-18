import type { JwtPayload } from '../auth/jwt.js';

export type UserDoc = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  passwordHash: string;
  isPlatformAdmin?: boolean;
  platformRoleId?: string | null;
  status: string;
  createdAt?: Date;
  updatedAt?: Date;
};

export type BusinessDoc = {
  id: string;
  name: string;
  slug: string;
  status: string;
  ownerUserId?: string;
  createdAt?: Date;
  updatedAt?: Date;
};

export type RoleDoc = {
  id: string;
  businessId: string | null;
  name: string;
  slug: string;
  description?: string;
  permissions: string[];
  isSystem?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
};

export type MembershipDoc = {
  id: string;
  userId: string;
  businessId: string;
  roleId: string;
  createdAt?: Date;
  updatedAt?: Date;
};

export type AuthContext = {
  user: UserDoc;
  activeBusinessId: string | null;
  token: JwtPayload;
  platformRole?: RoleDoc | null;
};

export type TenantContext = {
  business: BusinessDoc;
  businessId: string;
  role: RoleDoc | null;
};
