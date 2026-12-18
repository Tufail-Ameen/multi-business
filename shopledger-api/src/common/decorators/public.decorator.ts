import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/** Skip JWT auth (login, register, refresh, health). */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
