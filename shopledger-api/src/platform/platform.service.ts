import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession } from 'mongodb';
import type { Connection } from 'mongoose';
import { IdentityService } from '../auth/identity.service.js';
import { hashPassword } from '../common/auth/password.js';
import { AppError } from '../common/errors/app-error.js';
import type { BusinessDoc } from '../common/types/auth.types.js';
import {
  paginateFind,
  parseListPagination,
} from '../common/utils/pagination.js';
import {
  ensureBusinessSettings,
  seedSystemRolesForBusiness,
} from '../database/business-seed.js';
import { createUniqueSlug, newId } from '../database/ids.js';
import { getDb } from '../database/mongo.js';
import type { CreateBusinessDto, UpdateBusinessDto } from './platform.dto.js';

@Injectable()
export class PlatformService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly identity: IdentityService,
  ) {}

  async listBusinesses(query: Record<string, unknown>) {
    const db = getDb(this.connection);
    const paging = parseListPagination(query);
    const { rows, pagination } = await paginateFind(
      db.collection('businesses'),
      {},
      { ...paging, sort: { createdAt: -1 } },
    );
    return {
      data: {
        businesses: rows.map((business) =>
          this.identity.publicBusiness(business as unknown as BusinessDoc, null),
        ),
        pagination,
      },
    };
  }

  async createBusiness(body: CreateBusinessDto) {
    const db = getDb(this.connection);
    const session = await this.connection.startSession();
    try {
      if (typeof body.name !== 'string' || !body.name.trim()) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Business name is required',
        );
      }

      let business!: BusinessDoc;
      await session.withTransaction(async () => {
        const mongoSession = session as unknown as ClientSession;
        let owner: Record<string, any> | null = null;
        if (body.ownerUserId) {
          owner = await db.collection('users').findOne(
            {
              id: body.ownerUserId,
              isPlatformAdmin: false,
              status: 'active',
            },
            { session: mongoSession },
          );
          if (!owner) {
            throw new AppError(
              400,
              'INVALID_OWNER',
              'Active non-platform owner user was not found',
            );
          }
        } else if (body.ownerEmail) {
          const ownerEmail = this.identity.normalizeEmail(body.ownerEmail);
          const ownerFirstName =
            typeof body.ownerFirstName === 'string'
              ? body.ownerFirstName.trim()
              : '';
          const ownerLastName =
            typeof body.ownerLastName === 'string'
              ? body.ownerLastName.trim()
              : '';
          const ownerPassword = body.ownerPassword;

          if (
            !this.identity.validateEmail(ownerEmail) ||
            !ownerFirstName ||
            !ownerLastName
          ) {
            throw new AppError(
              400,
              'VALIDATION_ERROR',
              'ownerEmail, ownerFirstName, and ownerLastName are required',
            );
          }
          if (typeof ownerPassword !== 'string' || ownerPassword.length < 8) {
            throw new AppError(
              400,
              'WEAK_PASSWORD',
              'Owner password must be at least 8 characters long',
            );
          }

          owner = await db
            .collection('users')
            .findOne({ email: ownerEmail }, { session: mongoSession });
          if (owner?.isPlatformAdmin) {
            throw new AppError(
              400,
              'INVALID_OWNER',
              'Platform administrators cannot own a business',
            );
          }
          if (!owner) {
            owner = {
              id: newId(),
              firstName: ownerFirstName,
              lastName: ownerLastName,
              email: ownerEmail,
              passwordHash: await hashPassword(ownerPassword),
              isPlatformAdmin: false,
              status: 'active',
              createdAt: new Date(),
              updatedAt: new Date(),
            };
            await db
              .collection('users')
              .insertOne(owner, { session: mongoSession });
          }
        }

        business = {
          id: newId(),
          name: String(body.name).trim(),
          slug: await createUniqueSlug(db, String(body.name), {
            session: mongoSession,
          }),
          status: 'active',
          ownerUserId: owner ? owner.id : undefined,
          createdAt: new Date(),
          updatedAt: new Date(),
        };

        await db
          .collection('businesses')
          .insertOne(business, { session: mongoSession });
        const rolesBySlug = await seedSystemRolesForBusiness(db, business.id, {
          session: mongoSession,
        });
        await ensureBusinessSettings(db, business.id, { session: mongoSession });
        if (owner) {
          const existingMembership = await db
            .collection('business_memberships')
            .findOne(
              { userId: owner.id, businessId: business.id },
              { session: mongoSession },
            );
          if (!existingMembership) {
            await db.collection('business_memberships').insertOne(
              {
                id: newId(),
                userId: owner.id,
                businessId: business.id,
                roleId: rolesBySlug.business_owner.id,
                createdAt: new Date(),
                updatedAt: new Date(),
              },
              { session: mongoSession },
            );
          }
        }
      });

      return { data: { business: this.identity.publicBusiness(business) } };
    } finally {
      await session.endSession();
    }
  }

  async updateBusiness(id: string, body: UpdateBusinessDto) {
    const db = getDb(this.connection);
    const session = await this.connection.startSession();
    try {
      const allowedStatuses = ['active', 'suspended'];
      if (
        body.status !== undefined &&
        !allowedStatuses.includes(String(body.status))
      ) {
        throw new AppError(
          400,
          'INVALID_STATUS',
          `status must be one of: ${allowedStatuses.join(', ')}`,
        );
      }

      let business!: Record<string, any>;
      await session.withTransaction(async () => {
        const mongoSession = session as unknown as ClientSession;
        const existing = await db
          .collection('businesses')
          .findOne({ id }, { session: mongoSession });
        if (!existing) {
          throw new AppError(404, 'BUSINESS_NOT_FOUND', 'Business not found');
        }

        const changes: Record<string, unknown> = { updatedAt: new Date() };
        if (typeof body.name === 'string' && body.name.trim()) {
          changes.name = body.name.trim();
          changes.slug = await createUniqueSlug(db, String(changes.name), {
            session: mongoSession,
            excludeId: existing.id,
          });
        }
        if (body.status !== undefined) changes.status = body.status;

        if (body.ownerUserId !== undefined) {
          const owner = await db.collection('users').findOne(
            {
              id: body.ownerUserId,
              isPlatformAdmin: false,
              status: 'active',
            },
            { session: mongoSession },
          );
          if (!owner) {
            throw new AppError(
              400,
              'INVALID_OWNER',
              'Active non-platform owner user was not found',
            );
          }
          const role = await db.collection('roles').findOne(
            { businessId: existing.id, slug: 'business_owner' },
            { session: mongoSession },
          );
          await db.collection('business_memberships').updateOne(
            { userId: owner.id, businessId: existing.id },
            {
              $setOnInsert: {
                id: newId(),
                userId: owner.id,
                businessId: existing.id,
                roleId: role!.id,
                createdAt: new Date(),
              },
              $set: { roleId: role!.id, updatedAt: new Date() },
            },
            { upsert: true, session: mongoSession },
          );
          changes.ownerUserId = owner.id;
        }

        await db
          .collection('businesses')
          .updateOne(
            { id: existing.id },
            { $set: changes },
            { session: mongoSession },
          );
        business = { ...existing, ...changes };
      });

      return {
        data: {
          business: this.identity.publicBusiness(business as BusinessDoc),
        },
      };
    } finally {
      await session.endSession();
    }
  }
}
