import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUrl, Max, MaxLength, Min } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser, Client, ClientInfo, CurrentUser } from '../../common/http/decorators';
import { WebhooksService, WEBHOOK_EVENTS } from './webhooks.service';

class CreateEndpointDto {
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(500)
  url!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(WEBHOOK_EVENTS.length)
  @IsString({ each: true })
  events!: string[];
}

class SetActiveDto {
  @IsBoolean()
  active!: boolean;
}

@ApiTags('webhooks')
@ApiBearerAuth()
@Controller('webhook-endpoints')
export class WebhooksController {
  constructor(
    private readonly webhooks: WebhooksService,
    private readonly audit: AuditService,
  ) {}

  @Get('events')
  events() {
    return { events: WEBHOOK_EVENTS };
  }

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.webhooks.list(user.id);
  }

  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateEndpointDto, @Client() c: ClientInfo) {
    const created = await this.webhooks.create(user.id, dto.url, dto.events);
    await this.audit.log({ userId: user.id, action: 'webhook.endpoint.create', entity: 'WebhookEndpoint', entityId: created.id, ip: c.ip, userAgent: c.userAgent });
    return created;
  }

  @Patch(':id')
  setActive(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetActiveDto) {
    return this.webhooks.setActive(user.id, id, dto.active);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Client() c: ClientInfo) {
    await this.webhooks.remove(user.id, id);
    await this.audit.log({ userId: user.id, action: 'webhook.endpoint.delete', entity: 'WebhookEndpoint', entityId: id, ip: c.ip, userAgent: c.userAgent });
  }

  @Post(':id/test')
  test(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.sendTest(user.id, id);
  }

  @Get(':id/deliveries')
  deliveries(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.deliveries(user.id, id);
  }
}

class DeliveriesQueryDto {
  @IsOptional() @IsIn(['PENDING', 'DELIVERED', 'FAILED']) status?: 'PENDING' | 'DELIVERED' | 'FAILED';
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

/** "Extrato de webhooks": todas as entregas do usuário, com reenvio de falhas. */
@ApiTags('webhooks')
@ApiBearerAuth()
@Controller('webhook-deliveries')
export class WebhookDeliveriesController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: DeliveriesQueryDto) {
    return this.webhooks.allDeliveries(user.id, { status: q.status, q: q.q, limit: q.limit ?? 100 });
  }

  @HttpCode(200)
  @Post(':id/retry')
  retry(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.webhooks.retry(user.id, id);
  }
}
