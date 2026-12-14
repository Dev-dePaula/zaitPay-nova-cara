import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { AuthUser, Client, ClientInfo, CurrentUser, Scopes } from '../../common/http/decorators';
import { ChargesService } from './charges.service';

class CreateChargeDto {
  @IsInt() @Min(1) @Max(1_000_000_000) amountCents!: number;
  @IsOptional() @IsString() @MaxLength(140) description?: string;
  @IsOptional() @IsInt() @Min(1) @Max(10_080) expiresInMinutes?: number;
  @IsOptional() @IsString() @MaxLength(64) @Matches(/^[\w\-.:]+$/) externalRef?: string;
}

class ListChargesDto {
  @IsOptional() @IsIn(['PENDING', 'PAID', 'EXPIRED', 'CANCELED']) status?: 'PENDING' | 'PAID' | 'EXPIRED' | 'CANCELED';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsUUID() cursor?: string;
}

@ApiTags('charges')
@ApiBearerAuth()
@ApiSecurity('apiKey')
@Controller('charges')
export class ChargesController {
  constructor(private readonly charges: ChargesService) {}

  @Scopes('charges:write')
  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateChargeDto, @Client() c: ClientInfo) {
    return this.charges.create(user.id, dto, c);
  }

  @Scopes('charges:read')
  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListChargesDto) {
    return this.charges.list(user.id, { status: q.status, limit: q.limit ?? 30, cursor: q.cursor });
  }

  @Scopes('charges:read')
  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.charges.get(user.id, id);
  }

  @Scopes('charges:write')
  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Client() c: ClientInfo) {
    return this.charges.cancel(user.id, id, c);
  }
}
