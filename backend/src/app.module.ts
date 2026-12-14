import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ConfigModule } from './config/config.module';
import { PspModule } from './psp/psp.module';
import { AccountsModule } from './modules/accounts/accounts.module';
import { AdminModule } from './modules/admin/admin.module';
import { ApiKeysModule } from './modules/api-keys/api-keys.module';
import { AuditModule } from './modules/audit/audit.service';
import { AuthModule } from './modules/auth/auth.module';
import { ChargesModule } from './modules/charges/charges.module';
import { HealthController } from './modules/health/health.controller';
import { LedgerModule } from './modules/ledger/ledger.module';
import { PixModule } from './modules/pix/pix.module';
import { SandboxModule } from './modules/sandbox/sandbox.module';
import { TransfersModule } from './modules/transfers/transfers.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';

/**
 * Monólito modular: cada pasta em src/modules é um contexto delimitado (DDD) com fronteira clara.
 * Se algum módulo precisar escalar sozinho (ex.: webhooks), ele já está isolado para virar serviço.
 */
@Module({
  imports: [
    ConfigModule,
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    AuditModule,
    PspModule,
    WebhooksModule,
    ApiKeysModule,
    AuthModule,
    LedgerModule,
    AccountsModule,
    TransfersModule,
    PixModule,
    ChargesModule,
    AdminModule,
    SandboxModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
