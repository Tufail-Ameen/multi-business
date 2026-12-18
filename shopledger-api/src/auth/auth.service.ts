import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { hashToken, issueTokens, verifyJwt } from '../common/auth/jwt.js';
import { hashPassword, verifyPassword } from '../common/auth/password.js';
import { AppError } from '../common/errors/app-error.js';
import { PLATFORM_MANAGE_BUSINESSES } from '../common/permissions/permissions.js';
import type { AuthContext, BusinessDoc, UserDoc } from '../common/types/auth.types.js';
import {
  ensureBusinessSettings,
  seedSystemRolesForBusiness,
} from '../database/business-seed.js';
import { createUniqueSlug, newId } from '../database/ids.js';
import { getDb } from '../database/mongo.js';
import { IdentityService } from './identity.service.js';

@Injectable()
export class AuthService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly config: ConfigService,
    private readonly identity: IdentityService,
  ) {}

  private tokenSecrets() {
    return {
      accessSecret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      refreshSecret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
      accessExpiresIn: this.config.getOrThrow<number>('JWT_ACCESS_EXPIRES_SECONDS'),
      refreshExpiresIn: this.config.getOrThrow<number>(
        'JWT_REFRESH_EXPIRES_SECONDS',
      ),
    };
  }

  async register(body: Record<string, unknown>) {
    const session = await this.connection.startSession();
    const db = getDb(this.connection);
    const secrets = this.tokenSecrets();

    try {
      const firstName = body.firstName;
      const lastName = body.lastName;
      const businessName = body.businessName;
      const password = body.password;
      const email = this.identity.normalizeEmail(body.email);

      const missingFields: string[] = (
        ['firstName', 'lastName', 'businessName', 'password'] as const
      ).filter(
        (field) => typeof body[field] !== 'string' || !String(body[field]).trim(),
      );
      if (!email) missingFields.push('email');

      if (missingFields.length) {
        throw new AppError(400, 'VALIDATION_ERROR', 'All fields are required', {
          missingFields,
        });
      }
      if (!this.identity.validateEmail(email)) {
        throw new AppError(
          400,
          'INVALID_EMAIL',
          'A valid email address is required',
        );
      }
      if (typeof password !== 'string' || password.length < 8) {
        throw new AppError(
          400,
          'WEAK_PASSWORD',
          'Password must be at least 8 characters long',
        );
      }

      let user!: UserDoc;
      let business!: BusinessDoc;
      let tokens!: { accessToken: string; refreshToken: string };

      await session.withTransaction(async () => {
        const existingUser = await db
          .collection('users')
          .findOne({ email }, { session });
        if (existingUser) {
          throw new AppError(
            409,
            'EMAIL_ALREADY_REGISTERED',
            'Email is already registered',
          );
        }

        user = {
          id: newId(),
          firstName: String(firstName).trim(),
          lastName: String(lastName).trim(),
          email,
          passwordHash: await hashPassword(password),
          isPlatformAdmin: false,
          status: 'active',
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        business = {
          id: newId(),
          name: String(businessName).trim(),
          slug: await createUniqueSlug(db, String(businessName), { session }),
          status: 'active',
          ownerUserId: user.id,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        await db.collection('users').insertOne(user, { session });
        await db.collection('businesses').insertOne(business, { session });
        const rolesBySlug = await seedSystemRolesForBusiness(db, business.id, {
          session,
        });
        const role = rolesBySlug.business_owner;
        const membership = {
          id: newId(),
          userId: user.id,
          businessId: business.id,
          roleId: role.id,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        await db
          .collection('business_memberships')
          .insertOne(membership, { session });
        await ensureBusinessSettings(db, business.id, { session });
        tokens = await issueTokens({
          db,
          user,
          activeBusinessId: business.id,
          ...secrets,
          session,
        });
      });

      const responseUser = await this.identity.buildUserResponse(
        user,
        business.id,
      );
      return { data: { user: responseUser, tokens } };
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: number }).code === 11000
      ) {
        throw new AppError(
          409,
          'DUPLICATE_VALUE',
          'Email or business slug is already in use',
        );
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async login(body: Record<string, unknown>) {
    const db = getDb(this.connection);
    const secrets = this.tokenSecrets();
    const email = this.identity.normalizeEmail(body.email);
    const password = body.password;

    if (!email || typeof password !== 'string' || !password) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Email and password are required',
      );
    }

    const user = (await db.collection('users').findOne({ email })) as UserDoc | null;
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw new AppError(
        401,
        'INVALID_CREDENTIALS',
        'Invalid email or password',
      );
    }
    if (user.status !== 'active') {
      throw new AppError(403, 'USER_SUSPENDED', 'User account is suspended');
    }

    let activeBusinessId: string | null = null;
    if (!user.isPlatformAdmin) {
      const context = await this.identity.getActiveOwnerContext(user.id);
      if (!context) {
        throw new AppError(
          403,
          'BUSINESS_SUSPENDED',
          'No active business is available for this user',
        );
      }
      activeBusinessId = context.business.id;
    } else {
      const platformRole = await this.identity.getPlatformRole(user);
      if (
        !platformRole ||
        !platformRole.permissions.includes(PLATFORM_MANAGE_BUSINESSES)
      ) {
        throw new AppError(
          403,
          'PLATFORM_ACCESS_DENIED',
          'Platform administrator permission is missing',
        );
      }
    }

    const tokens = await issueTokens({
      db,
      user,
      activeBusinessId,
      ...secrets,
    });
    const responseUser = await this.identity.buildUserResponse(
      user,
      activeBusinessId,
    );
    return { data: { user: responseUser, tokens } };
  }

  async me(auth: AuthContext) {
    const db = getDb(this.connection);
    if (auth.activeBusinessId) {
      const business = (await db.collection('businesses').findOne({
        id: auth.activeBusinessId,
      })) as BusinessDoc | null;
      if (!business || business.status !== 'active') {
        throw new AppError(
          403,
          'BUSINESS_SUSPENDED',
          'Active business is unavailable',
        );
      }
    }

    const user = await this.identity.buildUserResponse(
      auth.user,
      auth.activeBusinessId,
    );
    return { data: { user } };
  }

  async refresh(body: Record<string, unknown>) {
    const session = await this.connection.startSession();
    const db = getDb(this.connection);
    const secrets = this.tokenSecrets();

    try {
      const refreshToken = body.refreshToken;
      if (!refreshToken || typeof refreshToken !== 'string') {
        throw new AppError(
          400,
          'REFRESH_TOKEN_REQUIRED',
          'refreshToken is required',
        );
      }

      const payload = verifyJwt(
        refreshToken,
        secrets.refreshSecret,
        'refresh',
      );
      let user!: UserDoc;
      let tokens!: { accessToken: string; refreshToken: string };

      await session.withTransaction(async () => {
        const storedToken = await db.collection('refresh_tokens').findOne(
          {
            id: payload.jti,
            userId: payload.userId,
            tokenHash: hashToken(refreshToken),
            revokedAt: null,
            expiresAt: { $gt: new Date() },
          },
          { session },
        );
        if (!storedToken) {
          throw new AppError(
            401,
            'INVALID_REFRESH_TOKEN',
            'Refresh token is invalid or has been revoked',
          );
        }

        const found = (await db
          .collection('users')
          .findOne({ id: payload.userId }, { session })) as UserDoc | null;
        if (!found || found.status !== 'active') {
          throw new AppError(
            403,
            'USER_SUSPENDED',
            'User account is unavailable',
          );
        }
        user = found;

        if (payload.activeBusinessId) {
          const business = await db.collection('businesses').findOne(
            { id: payload.activeBusinessId, status: 'active' },
            { session },
          );
          if (!business) {
            throw new AppError(
              403,
              'BUSINESS_SUSPENDED',
              'Active business is unavailable',
            );
          }
          if (
            !user.isPlatformAdmin &&
            !(await db.collection('business_memberships').findOne(
              { userId: user.id, businessId: business.id },
              { session },
            ))
          ) {
            throw new AppError(
              403,
              'BUSINESS_ACCESS_DENIED',
              'Business membership is required',
            );
          }
        }

        await db.collection('refresh_tokens').updateOne(
          { id: storedToken.id, revokedAt: null },
          { $set: { revokedAt: new Date() } },
          { session },
        );
        tokens = await issueTokens({
          db,
          user,
          activeBusinessId: payload.activeBusinessId,
          ...secrets,
          session,
        });
      });

      const responseUser = await this.identity.buildUserResponse(
        user,
        payload.activeBusinessId,
      );
      return { data: { user: responseUser, tokens } };
    } finally {
      await session.endSession();
    }
  }

  async logout(auth: AuthContext, body: Record<string, unknown>) {
    const db = getDb(this.connection);
    const secrets = this.tokenSecrets();
    const refreshToken = body.refreshToken;

    if (refreshToken && typeof refreshToken === 'string') {
      const payload = verifyJwt(
        refreshToken,
        secrets.refreshSecret,
        'refresh',
      );
      if (payload.userId !== auth.user.id) {
        throw new AppError(
          403,
          'TOKEN_OWNER_MISMATCH',
          'Refresh token belongs to another user',
        );
      }
      await db.collection('refresh_tokens').updateOne(
        {
          id: payload.jti,
          userId: auth.user.id,
          tokenHash: hashToken(refreshToken),
        },
        { $set: { revokedAt: new Date() } },
      );
    } else {
      await db.collection('refresh_tokens').updateMany(
        { userId: auth.user.id, revokedAt: null },
        { $set: { revokedAt: new Date() } },
      );
    }

    return { data: { message: 'Logged out successfully' } };
  }

  async switchBusiness(auth: AuthContext, body: Record<string, unknown>) {
    const db = getDb(this.connection);
    const secrets = this.tokenSecrets();
    const businessId = body.businessId;
    if (typeof businessId !== 'string' || !businessId) {
      throw new AppError(400, 'BUSINESS_ID_REQUIRED', 'businessId is required');
    }

    const business = (await db.collection('businesses').findOne({
      id: businessId,
    })) as BusinessDoc | null;
    if (!business) {
      throw new AppError(404, 'BUSINESS_NOT_FOUND', 'Business not found');
    }
    if (business.status !== 'active') {
      throw new AppError(403, 'BUSINESS_SUSPENDED', 'Business is suspended');
    }
    if (
      !auth.user.isPlatformAdmin &&
      !(await this.identity.getMembershipContext(auth.user.id, businessId))
    ) {
      throw new AppError(
        403,
        'BUSINESS_ACCESS_DENIED',
        'You do not have access to this business',
      );
    }
    if (auth.user.isPlatformAdmin) {
      const platformRole = await this.identity.getPlatformRole(auth.user);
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
    }

    const tokens = await issueTokens({
      db,
      user: auth.user,
      activeBusinessId: businessId,
      ...secrets,
    });
    const user = await this.identity.buildUserResponse(auth.user, businessId);
    return { data: { user, tokens } };
  }
}
