import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { InjectConnection } from '@nestjs/mongoose';
import type { Request } from 'express';
import type { Connection } from 'mongoose';
import { verifyJwt } from '../auth/jwt.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { AppError } from '../errors/app-error.js';
import type { AuthContext, UserDoc } from '../types/auth.types.js';
import { getDb } from '../../database/mongo.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<Request & { auth?: AuthContext }>();
    const authorization = req.headers.authorization;
    if (!authorization || !authorization.startsWith('Bearer ')) {
      throw new AppError(
        401,
        'AUTHENTICATION_REQUIRED',
        'A valid Bearer access token is required',
      );
    }

    const payload = verifyJwt(
      authorization.slice(7),
      this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      'access',
    );

    const db = getDb(this.connection);
    const user = (await db.collection('users').findOne({
      id: payload.userId,
    })) as UserDoc | null;

    if (!user) {
      throw new AppError(401, 'INVALID_TOKEN', 'Authentication token is invalid');
    }
    if (user.status !== 'active') {
      throw new AppError(403, 'USER_SUSPENDED', 'User account is suspended');
    }
    if (user.isPlatformAdmin !== (payload.isPlatformAdmin === true)) {
      throw new AppError(401, 'INVALID_TOKEN', 'Authentication token is invalid');
    }

    req.auth = {
      user,
      activeBusinessId: payload.activeBusinessId || null,
      token: payload,
    };
    return true;
  }
}
