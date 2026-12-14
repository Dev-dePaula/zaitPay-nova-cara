import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsOptional, IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';
import type { Request, Response } from 'express';
import { AuthUser, Client, ClientInfo, CurrentUser, Public } from '../../common/http/decorators';
import { EnvService } from '../../config/env';
import { AuthService, Session } from './auth.service';

const REFRESH_COOKIE = 'zp_rt';

class RegisterDto {
  @IsString() @Length(3, 120) name!: string;
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @Length(11, 14) document!: string;
  @IsOptional() @IsString() @MaxLength(20) phone?: string;
  @IsOptional() @IsString() @MaxLength(21) handle?: string;

  @IsString()
  @MinLength(10)
  @MaxLength(128)
  @Matches(/[A-Za-z]/, { message: 'A senha deve ter letras' })
  @Matches(/\d/, { message: 'A senha deve ter números' })
  password!: string;
}

class LoginDto {
  @IsEmail() email!: string;
  @IsString() @MaxLength(128) password!: string;
  @IsOptional() @IsString() @Length(6, 6) totpCode?: string;
}

class CodeDto {
  @IsString() @Length(6, 6) code!: string;
}

class DisableTotpDto extends CodeDto {
  @IsString() @MaxLength(128) password!: string;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly envService: EnvService,
  ) {}

  private setCookie(res: Response, session: Session): void {
    const { env } = this.envService;
    res.cookie(REFRESH_COOKIE, session.refreshToken, {
      httpOnly: true,
      secure: env.cookieSecure,
      sameSite: 'strict',
      path: '/auth',
      maxAge: env.refreshTtlDays * 86_400_000,
    });
  }

  private body(session: Session) {
    return { accessToken: session.accessToken, expiresIn: session.expiresIn, user: session.user };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  register(@Body() dto: RegisterDto, @Client() client: ClientInfo) {
    return this.auth.register(dto, client);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('login')
  async login(@Body() dto: LoginDto, @Client() client: ClientInfo, @Res({ passthrough: true }) res: Response) {
    const session = await this.auth.login(dto.email, dto.password, dto.totpCode, client);
    this.setCookie(res, session);
    return this.body(session);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(200)
  @Post('refresh')
  async refresh(@Req() req: Request, @Client() client: ClientInfo, @Res({ passthrough: true }) res: Response) {
    const session = await this.auth.refresh(req.cookies?.[REFRESH_COOKIE], client);
    this.setCookie(res, session);
    return this.body(session);
  }

  @Public()
  @HttpCode(204)
  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, { path: '/auth' });
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  @ApiBearerAuth()
  @Post('2fa/setup')
  setup2fa(@CurrentUser() user: AuthUser) {
    return this.auth.setupTotp(user.id);
  }

  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(204)
  @Post('2fa/enable')
  async enable2fa(@CurrentUser() user: AuthUser, @Body() dto: CodeDto, @Client() client: ClientInfo) {
    await this.auth.enableTotp(user.id, dto.code, client);
  }

  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(204)
  @Post('2fa/disable')
  async disable2fa(@CurrentUser() user: AuthUser, @Body() dto: DisableTotpDto, @Client() client: ClientInfo) {
    await this.auth.disableTotp(user.id, dto.password, dto.code, client);
  }
}
