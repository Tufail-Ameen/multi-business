import { describe, expect, it } from 'vitest';
import { hashToken, signJwt, verifyJwt } from './jwt.js';
import { TokenError } from '../errors/app-error.js';

describe('jwt', () => {
  const secret = 'test-access-secret-at-least-16';

  it('signs and verifies an access token', () => {
    const token = signJwt(
      {
        userId: 'u1',
        isPlatformAdmin: false,
        activeBusinessId: 'b1',
        type: 'access',
      },
      secret,
      60,
    );
    const payload = verifyJwt(token, secret, 'access');
    expect(payload.userId).toBe('u1');
    expect(payload.activeBusinessId).toBe('b1');
    expect(payload.type).toBe('access');
  });

  it('rejects wrong type', () => {
    const token = signJwt({ type: 'access', userId: 'u1' }, secret, 60);
    expect(() => verifyJwt(token, secret, 'refresh')).toThrow(TokenError);
  });

  it('hashes tokens stably', () => {
    expect(hashToken('abc')).toBe(hashToken('abc'));
    expect(hashToken('abc')).not.toBe(hashToken('abd'));
  });
});
