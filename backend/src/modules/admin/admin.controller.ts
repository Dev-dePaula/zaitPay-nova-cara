import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { AuthUser, Client, ClientInfo, CurrentUser, Roles } from '../../common/http/decorators';
import { AdminService } from './admin.service';

class PageDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsUUID() cursor?: string;
}

class UsersQueryDto extends PageDto {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}

class AuditQueryDto extends PageDto {
  @IsOptional() @IsString() @MaxLength(60) action?: string;
}

class StatusDto {
  @IsIn(['ACTIVE', 'BLOCKED']) status!: 'ACTIVE' | 'BLOCKED';
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('users')
  users(@Query() q: UsersQueryDto) {
    return this.admin.users({ q: q.q, limit: q.limit ?? 30, cursor: q.cursor });
  }

  @Patch('users/:id/status')
  setStatus(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto, @Client() c: ClientInfo) {
    return this.admin.setUserStatus(me.id, id, dto.status, c.ip);
  }

  @Get('reconciliation')
  reconciliation() {
    return this.admin.reconciliation();
  }

  @Get('audit-logs')
  audit(@Query() q: AuditQueryDto) {
    return this.admin.auditLogs({ action: q.action, limit: q.limit ?? 50, cursor: q.cursor });
  }
}
