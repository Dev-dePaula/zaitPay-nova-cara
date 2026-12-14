import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMinSize, IsArray, IsString, Length } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser, Client, ClientInfo, CurrentUser } from '../../common/http/decorators';
import { API_SCOPES, ApiKeysService } from './api-keys.service';

class CreateApiKeyDto {
  @IsString()
  @Length(3, 60)
  name!: string;

  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  scopes!: string[];
}

/** Gerenciar chaves exige login (JWT): chave de API não cria outras chaves. */
@ApiTags('api-keys')
@ApiBearerAuth()
@Controller('api-keys')
export class ApiKeysController {
  constructor(
    private readonly keys: ApiKeysService,
    private readonly audit: AuditService,
  ) {}

  @Get('scopes')
  scopes() {
    return { scopes: API_SCOPES };
  }

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.keys.list(user.id);
  }

  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateApiKeyDto, @Client() c: ClientInfo) {
    const created = await this.keys.create(user.id, dto.name, dto.scopes);
    await this.audit.log({ userId: user.id, action: 'apikey.create', entity: 'ApiKey', entityId: created.id, ip: c.ip, userAgent: c.userAgent, metadata: { scopes: dto.scopes } });
    return created;
  }

  @Delete(':id')
  @HttpCode(204)
  async revoke(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Client() c: ClientInfo) {
    await this.keys.revoke(user.id, id);
    await this.audit.log({ userId: user.id, action: 'apikey.revoke', entity: 'ApiKey', entityId: id, ip: c.ip, userAgent: c.userAgent });
  }
}
