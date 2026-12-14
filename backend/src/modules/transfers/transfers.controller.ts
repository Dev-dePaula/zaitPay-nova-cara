import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsInt, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { AuthUser, Client, ClientInfo, CurrentUser, IdempotencyKey } from '../../common/http/decorators';
import { TransfersService } from './transfers.service';

class ResolveDto {
  @IsString() @MaxLength(254) recipient!: string;
}

class TransferDto extends ResolveDto {
  @IsInt() @Min(1) @Max(1_000_000_000) amountCents!: number;
  @IsOptional() @IsString() @MaxLength(140) description?: string;
  @IsOptional() @IsString() @Length(6, 6) totpCode?: string;
}

@ApiTags('transfers')
@ApiBearerAuth()
@Controller('transfers')
export class TransfersController {
  constructor(private readonly transfers: TransfersService) {}

  /** Mostra nome e CPF mascarado do destinatário para o usuário confirmar antes de enviar. */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('resolve')
  async resolve(@Body() dto: ResolveDto) {
    const r = await this.transfers.resolveRecipient(dto.recipient);
    return { name: r.name, documentMasked: r.documentMasked, accountNumber: r.accountNumber, handle: r.handle };
  }

  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: TransferDto, @IdempotencyKey() key: string, @Client() client: ClientInfo) {
    return this.transfers.transfer(user.id, dto, key, client);
  }
}
