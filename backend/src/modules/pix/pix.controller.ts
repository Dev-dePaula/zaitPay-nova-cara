import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import type { Request } from 'express';
import { AuthUser, Client, ClientInfo, CurrentUser, IdempotencyKey, Public } from '../../common/http/decorators';
import { PSP, PspPort } from '../../psp/psp.port';
import { PixInService } from './pix-in.service';
import { PixService } from './pix.service';

class CreateKeyDto {
  @IsIn(['CPF', 'EMAIL', 'PHONE', 'EVP']) type!: 'CPF' | 'EMAIL' | 'PHONE' | 'EVP';
}

class ResolveKeyDto {
  @IsString() @MaxLength(100) key!: string;
}

class SendPixDto extends ResolveKeyDto {
  @IsInt() @Min(1) @Max(1_000_000_000) amountCents!: number;
  @IsOptional() @IsString() @MaxLength(140) description?: string;
  @IsOptional() @IsString() @Length(6, 6) totpCode?: string;
}

@ApiTags('pix')
@ApiBearerAuth()
@Controller('pix')
export class PixController {
  constructor(private readonly pix: PixService) {}

  @Get('keys')
  keys(@CurrentUser() user: AuthUser) {
    return this.pix.listKeys(user.id);
  }

  @Post('keys')
  createKey(@CurrentUser() user: AuthUser, @Body() dto: CreateKeyDto, @Client() c: ClientInfo) {
    return this.pix.createKey(user.id, dto.type, c);
  }

  @Delete('keys/:id')
  @HttpCode(204)
  deleteKey(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Client() c: ClientInfo) {
    return this.pix.deleteKey(user.id, id, c);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('resolve')
  resolve(@Body() dto: ResolveKeyDto) {
    return this.pix.resolve(dto.key);
  }

  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('send')
  send(@CurrentUser() user: AuthUser, @Body() dto: SendPixDto, @IdempotencyKey() key: string, @Client() c: ClientInfo) {
    return this.pix.send(user.id, dto, key, c);
  }

  @Get('payments')
  payments(@CurrentUser() user: AuthUser) {
    return this.pix.listPayments(user.id);
  }
}

/** Entrada de eventos do PSP. Autenticada por assinatura (HMAC), não por usuário. */
@ApiTags('psp')
@Controller('psp/webhooks')
export class PspWebhookController {
  constructor(
    private readonly pixIn: PixInService,
    @Inject(PSP) private readonly psp: PspPort,
  ) {}

  @Public()
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @HttpCode(200)
  @Post(':provider')
  async receive(
    @Param('provider') provider: string,
    @Req() req: Request & { rawBody?: Buffer },
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    if (provider !== this.psp.name) throw new NotFoundException();
    if (!req.rawBody || !this.psp.verifyWebhook(req.rawBody, headers)) throw new UnauthorizedException();
    const events = this.psp.parseWebhook(req.body);
    for (const ev of events) await this.pixIn.handle(provider, ev); // erro => 500 => o PSP reenvia
    return { received: events.length };
  }
}
