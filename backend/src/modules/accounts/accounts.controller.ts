import { BadRequestException, Controller, Get, Header, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';
import { AuthUser, CurrentUser, Scopes } from '../../common/http/decorators';
import { Period, PERIODS } from '../../common/period';
import { AccountsService } from './accounts.service';

class StatementDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsUUID() cursor?: string;
  @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  @IsOptional() @Type(() => Date) @IsDate() to?: Date;
  @IsOptional() @IsIn(['DEBIT', 'CREDIT']) direction?: 'DEBIT' | 'CREDIT';
}

class SummaryDto {
  @IsOptional() @IsString() period?: string;
  @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  @IsOptional() @Type(() => Date) @IsDate() to?: Date;
}

class CsvDto {
  @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  @IsOptional() @Type(() => Date) @IsDate() to?: Date;
}

@ApiTags('accounts')
@ApiBearerAuth()
@Controller('accounts/me')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Scopes('balance:read')
  @Get()
  me(@CurrentUser() user: AuthUser) {
    return this.accounts.me(user.id);
  }

  /** Resumo por período pré-definido (?period=) ou por intervalo (?from=&to=). */
  @Get('summary')
  summary(@CurrentUser() user: AuthUser, @Query() q: SummaryDto) {
    if (q.from && q.to) {
      if (q.from >= q.to) throw new BadRequestException('from deve ser anterior a to');
      return this.accounts.summary(user.id, { from: q.from, to: q.to });
    }
    const period = q.period ?? 'month';
    if (!PERIODS.includes(period as Period)) throw new BadRequestException(`period deve ser um de: ${PERIODS.join(', ')}`);
    return this.accounts.summary(user.id, period as Period);
  }

  @Scopes('statement:read')
  @Get('statement')
  statement(@CurrentUser() user: AuthUser, @Query() q: StatementDto) {
    return this.accounts.statement(user.id, { limit: q.limit ?? 30, cursor: q.cursor, from: q.from, to: q.to, direction: q.direction });
  }

  @Get('statement.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="extrato-zaitpay.csv"')
  statementCsv(@CurrentUser() user: AuthUser, @Query() q: CsvDto) {
    return this.accounts.statementCsv(user.id, q.from, q.to);
  }
}
