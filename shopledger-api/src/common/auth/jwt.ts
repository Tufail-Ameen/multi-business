import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import type { ClientSession, Db } from 'mongodb';
import { TokenError } from '../errors/app-error.js';

export type JwtPayload = {
  userId: string;
  isPlatformAdmin: boolean;
  activeBusinessId: string | null;
  type: 'access' | 'refresh';
  jti?: string;
  iat: number;
  exp: number;
};

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export function signJwt(
  payload: Record<string, unknown>,
  secret: string,
  expiresInSeconds: number,
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const encodedPayload = encode({
    ...payload,
    iat: now,
    exp: now + expiresInSeconds,
  });
  const signature = createHmac('sha256', secret)
    .update(`${header}.${encodedPayload}`)
    .digest('base64url');

  return `${header}.${encodedPayload}.${signature}`;
}

export function verifyJwt(
  token: string,
  secret: string,
  expectedType: 'access' | 'refresh',
): JwtPayload {
  if (typeof token !== 'string') {
    throw new TokenError('INVALID_TOKEN', 'Authentication token is invalid');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new TokenError('INVALID_TOKEN', 'Authentication token is invalid');
  }

  const [header, payload, signature] = parts;
  const expectedSignature = createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest();
  const providedSignature = Buffer.from(signature, 'base64url');

  if (
    expectedSignature.length !== providedSignature.length ||
    !timingSafeEqual(expectedSignature, providedSignature)
  ) {
    throw new TokenError('INVALID_TOKEN', 'Authentication token is invalid');
  }

  let decodedHeader: { alg?: string; typ?: string };
  let decodedPayload: JwtPayload;
  try {
    decodedHeader = JSON.parse(Buffer.from(header, 'base64url').toString()) as {
      alg?: string;
      typ?: string;
    };
    decodedPayload = JSON.parse(
      Buffer.from(payload, 'base64url').toString(),
    ) as JwtPayload;
  } catch {
    throw new TokenError('INVALID_TOKEN', 'Authentication token is invalid');
  }

  if (decodedHeader.alg !== 'HS256' || decodedHeader.typ !== 'JWT') {
    throw new TokenError('INVALID_TOKEN', 'Authentication token is invalid');
  }

  const expired =
    !Number.isInteger(decodedPayload.exp) ||
    decodedPayload.exp <= Math.floor(Date.now() / 1000);

  if (decodedPayload.type !== expectedType || expired) {
    throw new TokenError(
      expired ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
      expired
        ? 'Authentication token has expired'
        : 'Authentication token is invalid',
    );
  }

  return decodedPayload;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export type IssueTokensParams = {
  db: Db;
  user: { id: string; isPlatformAdmin?: boolean };
  activeBusinessId: string | null;
  accessSecret: string;
  refreshSecret: string;
  accessExpiresIn: number;
  refreshExpiresIn: number;
  session?: ClientSession;
};

export async function issueTokens({
  db,
  user,
  activeBusinessId,
  accessSecret,
  refreshSecret,
  accessExpiresIn,
  refreshExpiresIn,
  session,
}: IssueTokensParams): Promise<{ accessToken: string; refreshToken: string }> {
  const basePayload = {
    userId: user.id,
    isPlatformAdmin: user.isPlatformAdmin === true,
    activeBusinessId: activeBusinessId || null,
  };
  const accessToken = signJwt(
    { ...basePayload, type: 'access' },
    accessSecret,
    accessExpiresIn,
  );
  const jti = randomUUID();
  const refreshToken = signJwt(
    { ...basePayload, type: 'refresh', jti },
    refreshSecret,
    refreshExpiresIn,
  );

  await db.collection('refresh_tokens').insertOne(
    {
      id: jti,
      userId: user.id,
      activeBusinessId: activeBusinessId || null,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + refreshExpiresIn * 1000),
      revokedAt: null,
      createdAt: new Date(),
    },
    session ? { session } : undefined,
  );

  return { accessToken, refreshToken };
}
