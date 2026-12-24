import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { SESSION_COOKIE_NAME } from '../common/guards/session-auth.guard';
import { AuthService } from './auth.service';
import { ChangePasswordDto, LoginDto } from './dto/auth.dto';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly config: ConfigService,
  ) {}

  private cookieOptions(expiresAt: Date) {
    const isProd = this.config.get('NODE_ENV') === 'production';
    const secure = String(this.config.get('COOKIE_SECURE') || isProd) === 'true';
    const domain = this.config.get<string>('COOKIE_DOMAIN') || undefined;
    const sameSite = (this.config.get<string>('COOKIE_SAME_SITE') || 'lax') as
      | 'lax'
      | 'strict'
      | 'none';

    return {
      httpOnly: true,
      secure,
      sameSite,
      domain: domain || undefined,
      path: '/',
      expires: expiresAt,
    };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const ip = req.ip || req.socket.remoteAddress;
    const ua = req.headers['user-agent'];
    const result = await this.authService.login(dto, ip, ua);
    res.cookie(SESSION_COOKIE_NAME, result.rawToken, this.cookieOptions(result.expiresAt));
    return { user: result.user };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.logout(user, req.ip);
    res.clearCookie(SESSION_COOKIE_NAME, this.cookieOptions(new Date(0)));
    return { success: true };
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return { user };
  }

  @Post('change-password')
  @HttpCode(200)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.changePassword(user, dto, req.ip);
    res.cookie(SESSION_COOKIE_NAME, result.rawToken, this.cookieOptions(result.expiresAt));
    return { success: true };
  }

  @Get('login-history')
  loginHistory(@CurrentUser() user: AuthUser) {
    return this.authService.getLoginHistory(user);
  }
}
