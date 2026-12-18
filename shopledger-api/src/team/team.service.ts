import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { IdentityService } from '../auth/identity.service.js';
import { hashPassword } from '../common/auth/password.js';
import { AppError } from '../common/errors/app-error.js';
import {
  sanitizeBusinessPermissions,
  slugifyRoleName,
} from '../common/permissions/permissions.js';
import type { AuthContext, TenantContext } from '../common/types/auth.types.js';
import { actorDisplayName, writeAuditLog } from '../common/utils/audit.js';
import {
  paginateArray,
  paginateFind,
  parseListPagination,
} from '../common/utils/pagination.js';
import { newId } from '../database/ids.js';
import { getDb } from '../database/mongo.js';
import type {
  CreateRoleDto,
  InviteUserDto,
  UpdateRoleDto,
  UpdateUserDto,
} from './team.dto.js';

function publicRole(role: Record<string, any>) {
  return {
    id: role.id,
    businessId: role.businessId,
    name: role.name,
    slug: role.slug,
    description: role.description || '',
    isSystem: role.isSystem === true,
    permissions: Array.isArray(role.permissions) ? role.permissions : [],
  };
}

function publicMember(
  user: Record<string, any>,
  role: Record<string, any> | null,
  membership: Record<string, any> | null,
) {
  return {
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    fullName: `${user.firstName || ''} ${user.lastName || ''}`.trim(),
    email: user.email,
    status: user.status,
    role: role ? { id: role.id, name: role.name, slug: role.slug } : null,
    membershipId: membership?.id || null,
    createdAt: membership?.createdAt || user.createdAt,
  };
}

@Injectable()
export class TeamService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly identity: IdentityService,
  ) {}

  private async countOwners(businessId: string) {
    const db = getDb(this.connection);
    const ownerRole = await db.collection('roles').findOne({
      businessId,
      slug: 'business_owner',
    });
    if (!ownerRole) return 0;
    return db.collection('business_memberships').countDocuments({
      businessId,
      roleId: ownerRole.id,
    });
  }

  private async loadMember(businessId: string, userId: string) {
    const db = getDb(this.connection);
    const membership = await db.collection('business_memberships').findOne({
      businessId,
      userId,
    });
    if (!membership) return null;
    const [user, role] = await Promise.all([
      db.collection('users').findOne({ id: userId }),
      db.collection('roles').findOne({
        id: membership.roleId,
        businessId,
      }),
    ]);
    if (!user || !role) return null;
    return { membership, user, role };
  }

  async listUsers(tenant: TenantContext, query: Record<string, unknown>) {
    const db = getDb(this.connection);
    const memberships = await db
      .collection('business_memberships')
      .find({ businessId: tenant.businessId })
      .toArray();

    const users = [];
    for (const membership of memberships) {
      const user = await db.collection('users').findOne({
        id: membership.userId,
      });
      const role = await db.collection('roles').findOne({
        id: membership.roleId,
        businessId: tenant.businessId,
      });
      if (!user || !role) continue;

      const q = String(query.q || '')
        .trim()
        .toLowerCase();
      if (q) {
        const hay =
          `${user.firstName} ${user.lastName} ${user.email}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      users.push(publicMember(user, role, membership));
    }

    const paging = parseListPagination(query);
    const { rows, pagination } = paginateArray(users, paging);
    return { data: { users: rows, pagination } };
  }

  async inviteUser(
    tenant: TenantContext,
    auth: AuthContext,
    body: InviteUserDto,
  ) {
    const db = getDb(this.connection);
    const firstName =
      typeof body.firstName === 'string' ? body.firstName.trim() : '';
    const lastName =
      typeof body.lastName === 'string' ? body.lastName.trim() : '';
    const email = this.identity.normalizeEmail(body.email);
    const password = body.password;
    const roleId = body.roleId;

    if (!firstName || !lastName || !email || !roleId) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'firstName, lastName, email, and roleId are required',
      );
    }
    if (!this.identity.validateEmail(email)) {
      throw new AppError(400, 'INVALID_EMAIL', 'A valid email is required');
    }
    if (typeof password !== 'string' || password.length < 8) {
      throw new AppError(
        400,
        'WEAK_PASSWORD',
        'Password must be at least 8 characters long',
      );
    }

    const role = await db.collection('roles').findOne({
      id: roleId,
      businessId: tenant.businessId,
    });
    if (!role) {
      throw new AppError(404, 'ROLE_NOT_FOUND', 'Role not found');
    }

    let user: Record<string, any> | null = await db
      .collection('users')
      .findOne({ email });
    if (user?.isPlatformAdmin) {
      throw new AppError(
        400,
        'INVALID_USER',
        'Platform administrators cannot be invited into a business',
      );
    }

    if (user) {
      const existingMembership = await db
        .collection('business_memberships')
        .findOne({
          userId: user.id,
          businessId: tenant.businessId,
        });
      if (existingMembership) {
        throw new AppError(
          409,
          'ALREADY_MEMBER',
          'User is already a member of this business',
        );
      }
    } else {
      user = {
        id: newId(),
        firstName,
        lastName,
        email,
        passwordHash: await hashPassword(password),
        isPlatformAdmin: false,
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await db.collection('users').insertOne(user);
    }

    const membership = {
      id: newId(),
      userId: user.id,
      businessId: tenant.businessId,
      roleId: role.id,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await db.collection('business_memberships').insertOne(membership);

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'users.invite',
      entity: 'user',
      entityId: user.id,
      newValues: { email: user.email, roleId: role.id, roleSlug: role.slug },
    });

    return { data: { user: publicMember(user, role, membership) } };
  }

  async updateUser(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: UpdateUserDto,
  ) {
    const db = getDb(this.connection);
    const member = await this.loadMember(tenant.businessId, id);
    if (!member) {
      throw new AppError(
        404,
        'USER_NOT_FOUND',
        'User not found in this business',
      );
    }

    const { user, role, membership } = member;
    const changes: Record<string, unknown> = {};
    const membershipChanges: Record<string, unknown> = {};
    const oldValues = {
      firstName: user.firstName,
      lastName: user.lastName,
      status: user.status,
      roleId: role.id,
    };

    if (typeof body.firstName === 'string' && body.firstName.trim()) {
      changes.firstName = body.firstName.trim();
    }
    if (typeof body.lastName === 'string' && body.lastName.trim()) {
      changes.lastName = body.lastName.trim();
    }
    if (body.status !== undefined) {
      if (!['active', 'suspended'].includes(String(body.status))) {
        throw new AppError(
          400,
          'INVALID_STATUS',
          'status must be active or suspended',
        );
      }
      if (user.id === auth.user.id && body.status === 'suspended') {
        throw new AppError(
          400,
          'CANNOT_SUSPEND_SELF',
          'You cannot suspend your own account',
        );
      }
      changes.status = body.status;
    }
    if (typeof body.password === 'string' && body.password) {
      if (body.password.length < 8) {
        throw new AppError(
          400,
          'WEAK_PASSWORD',
          'Password must be at least 8 characters long',
        );
      }
      changes.passwordHash = await hashPassword(body.password);
    }

    let nextRole: Record<string, any> = role;
    if (body.roleId !== undefined) {
      const foundRole = await db.collection('roles').findOne({
        id: body.roleId,
        businessId: tenant.businessId,
      });
      nextRole = foundRole as Record<string, any>;
      if (!nextRole) {
        throw new AppError(404, 'ROLE_NOT_FOUND', 'Role not found');
      }

      if (role.slug === 'business_owner' && nextRole.slug !== 'business_owner') {
        const owners = await this.countOwners(tenant.businessId);
        if (owners <= 1) {
          throw new AppError(
            409,
            'LAST_OWNER',
            'Cannot demote the last business owner',
          );
        }
      }
      membershipChanges.roleId = nextRole.id;
    }

    if (Object.keys(changes).length) {
      changes.updatedAt = new Date();
      await db.collection('users').updateOne({ id: user.id }, { $set: changes });
    }
    if (Object.keys(membershipChanges).length) {
      membershipChanges.updatedAt = new Date();
      await db
        .collection('business_memberships')
        .updateOne({ id: membership.id }, { $set: membershipChanges });
    }

    const updatedUser = { ...user, ...changes };
    const updatedMembership = { ...membership, ...membershipChanges };

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'users.update',
      entity: 'user',
      entityId: user.id,
      oldValues,
      newValues: {
        firstName: updatedUser.firstName,
        lastName: updatedUser.lastName,
        status: updatedUser.status,
        roleId: nextRole.id,
      },
    });

    return {
      data: {
        user: publicMember(updatedUser, nextRole, updatedMembership),
      },
    };
  }

  async removeUser(tenant: TenantContext, auth: AuthContext, id: string) {
    const db = getDb(this.connection);
    if (id === auth.user.id) {
      throw new AppError(
        400,
        'CANNOT_REMOVE_SELF',
        'You cannot remove yourself from the business',
      );
    }

    const member = await this.loadMember(tenant.businessId, id);
    if (!member) {
      throw new AppError(
        404,
        'USER_NOT_FOUND',
        'User not found in this business',
      );
    }

    if (member.role.slug === 'business_owner') {
      const owners = await this.countOwners(tenant.businessId);
      if (owners <= 1) {
        throw new AppError(
          409,
          'LAST_OWNER',
          'Cannot remove the last business owner',
        );
      }
    }

    await db.collection('business_memberships').deleteOne({
      id: member.membership.id,
    });

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'users.remove',
      entity: 'user',
      entityId: member.user.id,
      oldValues: {
        email: member.user.email,
        roleSlug: member.role.slug,
      },
    });
  }

  async listRoles(tenant: TenantContext) {
    const db = getDb(this.connection);
    const roles = await db
      .collection('roles')
      .find({ businessId: tenant.businessId })
      .sort({ isSystem: -1, name: 1 })
      .toArray();
    return { data: { roles: roles.map(publicRole) } };
  }

  async createRole(
    tenant: TenantContext,
    auth: AuthContext,
    body: CreateRoleDto,
  ) {
    const db = getDb(this.connection);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Role name is required');
    }

    const baseSlug = slugifyRoleName(name) || `role_${Date.now()}`;
    let slug = baseSlug;
    let suffix = 1;
    while (
      await db.collection('roles').findOne({
        businessId: tenant.businessId,
        slug,
      })
    ) {
      suffix += 1;
      slug = `${baseSlug}_${suffix}`;
    }

    const permissions = sanitizeBusinessPermissions(body.permissions, {
      allowWildcard: false,
    });

    const role = {
      id: newId(),
      businessId: tenant.businessId,
      name,
      slug,
      description:
        typeof body.description === 'string' ? body.description.trim() : '',
      permissions,
      isSystem: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await db.collection('roles').insertOne(role);

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'roles.create',
      entity: 'role',
      entityId: role.id,
      newValues: { name: role.name, permissions: role.permissions },
    });

    return { data: { role: publicRole(role) } };
  }

  async updateRole(
    tenant: TenantContext,
    auth: AuthContext,
    id: string,
    body: UpdateRoleDto,
  ) {
    const db = getDb(this.connection);
    const role = await db.collection('roles').findOne({
      id,
      businessId: tenant.businessId,
    });
    if (!role) {
      throw new AppError(404, 'ROLE_NOT_FOUND', 'Role not found');
    }

    const changes: Record<string, unknown> = { updatedAt: new Date() };
    const oldValues = {
      name: role.name,
      description: role.description || '',
      permissions: role.permissions,
    };

    if (typeof body.name === 'string' && body.name.trim()) {
      if (role.isSystem && role.slug === 'business_owner') {
        throw new AppError(
          409,
          'SYSTEM_ROLE_LOCKED',
          'Business Owner role name cannot be changed',
        );
      }
      changes.name = body.name.trim();
    }
    if (typeof body.description === 'string') {
      changes.description = body.description.trim();
    }
    if (body.permissions !== undefined) {
      if (role.slug === 'business_owner') {
        throw new AppError(
          409,
          'SYSTEM_ROLE_LOCKED',
          'Business Owner permissions cannot be changed',
        );
      }
      changes.permissions = sanitizeBusinessPermissions(body.permissions, {
        allowWildcard: false,
      });
    }

    await db.collection('roles').updateOne({ id: role.id }, { $set: changes });
    const updated = { ...role, ...changes };

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'roles.update',
      entity: 'role',
      entityId: role.id,
      oldValues,
      newValues: {
        name: updated.name,
        description: updated.description || '',
        permissions: updated.permissions,
      },
    });

    return { data: { role: publicRole(updated) } };
  }

  async deleteRole(tenant: TenantContext, auth: AuthContext, id: string) {
    const db = getDb(this.connection);
    const role = await db.collection('roles').findOne({
      id,
      businessId: tenant.businessId,
    });
    if (!role) {
      throw new AppError(404, 'ROLE_NOT_FOUND', 'Role not found');
    }
    if (role.isSystem) {
      throw new AppError(
        409,
        'SYSTEM_ROLE_LOCKED',
        'System roles cannot be deleted',
      );
    }

    const inUse = await db.collection('business_memberships').countDocuments({
      businessId: tenant.businessId,
      roleId: role.id,
    });
    if (inUse > 0) {
      throw new AppError(
        409,
        'ROLE_IN_USE',
        'Role is assigned to one or more users',
      );
    }

    await db.collection('roles').deleteOne({ id: role.id });

    await writeAuditLog(db, {
      businessId: tenant.businessId,
      actorId: auth.user.id,
      actorName: actorDisplayName(auth.user),
      action: 'roles.delete',
      entity: 'role',
      entityId: role.id,
      oldValues: { name: role.name, slug: role.slug },
    });
  }

  async listAuditLogs(tenant: TenantContext, query: Record<string, unknown>) {
    const db = getDb(this.connection);
    const paging = parseListPagination(query, {
      defaultLimit: 100,
      maxLimit: 200,
    });
    const { rows, pagination } = await paginateFind(
      db.collection('audit_logs'),
      { businessId: tenant.businessId },
      { ...paging, sort: { createdAt: -1 } },
    );
    return { data: { logs: rows, pagination } };
  }
}
