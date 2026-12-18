import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { CurrentAuth } from '../common/decorators/current-auth.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import type { AuthContext } from '../common/types/auth.types.js';
import { AuthService } from './auth.service.js';

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  register(@Body() body: Record<string, unknown>) {
    return this.auth.register(body);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  login(@Body() body: Record<string, unknown>) {
    return this.auth.login(body);
  }

  @Get('auth/me')
  me(@CurrentAuth() auth: AuthContext) {
    return this.auth.me(auth);
  }

  @Public()
  @Post('auth/refresh')
  @HttpCode(200)
  refresh(@Body() body: Record<string, unknown>) {
    return this.auth.refresh(body);
  }

  @Post('auth/logout')
  @HttpCode(200)
  logout(
    @CurrentAuth() auth: AuthContext,
    @Body() body: Record<string, unknown>,
  ) {
    return this.auth.logout(auth, body ?? {});
  }

  @Post('auth/switch-business')
  @HttpCode(200)
  switchBusiness(
    @CurrentAuth() auth: AuthContext,
    @Body() body: Record<string, unknown>,
  ) {
    return this.auth.switchBusiness(auth, body ?? {});
  }
}
