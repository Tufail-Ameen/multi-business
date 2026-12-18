import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { PLATFORM_MANAGE_BUSINESSES } from '../common/permissions/permissions.js';
import type {
  BusinessDoc,
  MembershipDoc,
  RoleDoc,
  UserDoc,
} from '../common/types/auth.types.js';
import { getDb } from '../database/mongo.js';

@Injectable()
export class IdentityService {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  normalizeEmail(value: unknown): string {
    return String(value || '')
      .trim()
      .toLowerCase();
  }

  validateEmail(email: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  }

  private publicBusiness(business: BusinessDoc, role: RoleDoc | null) {
    return {
      id: business.id,
      name: business.name,
      slug: business.slug,
      status: business.status,
      role: role
        ? {
            id: role.id,
            name: role.name,
            slug: role.slug,
          }
        : null,
    };
  }

  async getPlatformRole(user: UserDoc): Promise<RoleDoc | null> {
    if (!user.isPlatformAdmin) return null;
    const db = getDb(this.connection);

    if (user.platformRoleId) {
      const role = (await db.collection('roles').findOne({
        id: user.platformRoleId,
        businessId: null,
      })) as RoleDoc | null;
      if (role) return role;
    }

    return (await db.collection('roles').findOne({
      businessId: null,
      permissions: PLATFORM_MANAGE_BUSINESSES,
    })) as RoleDoc | null;
  }

  async getMembershipContext(userId: string, businessId: string) {
    const db = getDb(this.connection);
    const membership = (await db.collection('business_memberships').findOne({
      userId,
      businessId,
    })) as MembershipDoc | null;
    if (!membership) return null;

    const [business, role] = await Promise.all([
      db.collection('businesses').findOne({ id: businessId }) as Promise<BusinessDoc | null>,
      db.collection('roles').findOne({
        id: membership.roleId,
        businessId,
      }) as Promise<RoleDoc | null>,
    ]);

    if (!business || !role) return null;
    return { membership, business, role };
  }

  async getActiveOwnerContext(userId: string) {
    const db = getDb(this.connection);
    const memberships = (await db
      .collection('business_memberships')
      .find({ userId })
      .toArray()) as unknown as MembershipDoc[];

    for (const membership of memberships) {
      const context = await this.getMembershipContext(
        userId,
        membership.businessId,
      );
      if (context && context.business.status === 'active') return context;
    }

    return null;
  }

  async buildUserResponse(user: UserDoc, activeBusinessId: string | null) {
    const db = getDb(this.connection);

    if (user.isPlatformAdmin) {
      const role = await this.getPlatformRole(user);
      const business = activeBusinessId
        ? ((await db.collection('businesses').findOne({
            id: activeBusinessId,
          })) as BusinessDoc | null)
        : null;

      return {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        fullName: `${user.firstName} ${user.lastName}`.trim(),
        email: user.email,
        status: user.status,
        isPlatformAdmin: true,
        permissions: role ? role.permissions : [],
        role: role
          ? { id: role.id, name: role.name, slug: role.slug }
          : null,
        activeBusinessId: activeBusinessId || null,
        businesses: business ? [this.publicBusiness(business, role)] : [],
      };
    }

    const memberships = (await db
      .collection('business_memberships')
      .find({ userId: user.id })
      .toArray()) as unknown as MembershipDoc[];
    const businesses = [];
    let activeRole: RoleDoc | null = null;

    for (const membership of memberships) {
      const [business, role] = await Promise.all([
        db.collection('businesses').findOne({
          id: membership.businessId,
        }) as Promise<BusinessDoc | null>,
        db.collection('roles').findOne({
          id: membership.roleId,
          businessId: membership.businessId,
        }) as Promise<RoleDoc | null>,
      ]);
      if (!business || !role) continue;
      businesses.push(this.publicBusiness(business, role));
      if (business.id === activeBusinessId) activeRole = role;
    }

    return {
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      fullName: `${user.firstName} ${user.lastName}`.trim(),
      email: user.email,
      status: user.status,
      isPlatformAdmin: false,
      permissions: activeRole ? activeRole.permissions : [],
      role: activeRole
        ? {
            id: activeRole.id,
            name: activeRole.name,
            slug: activeRole.slug,
          }
        : null,
      activeBusinessId: activeBusinessId || null,
      businesses,
    };
  }
}
