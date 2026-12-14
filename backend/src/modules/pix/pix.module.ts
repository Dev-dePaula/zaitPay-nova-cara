import { Module } from '@nestjs/common';
import { LedgerModule } from '../ledger/ledger.module';
import { TransfersModule } from '../transfers/transfers.module';
import { PixInService } from './pix-in.service';
import { PixController, PspWebhookController } from './pix.controller';
import { PixService } from './pix.service';

@Module({
  imports: [LedgerModule, TransfersModule],
  controllers: [PixController, PspWebhookController],
  providers: [PixService, PixInService],
  exports: [PixService, PixInService],
})
export class PixModule {}
