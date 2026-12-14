import { Body, Controller, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../config/prisma.service';
import { EnvService } from '../../config/env';
import { AuthUser, CurrentUser } from '../../common/http/decorators';
import { toCents } from '../../common/money';
import { PixInService } from '../pix/pix-in.service';

class TopUpDto {
  @IsInt() @Min(1) @Max(10_000_000) amountCents!: number;
}

/** Atalhos de teste: só existem com PSP_PROVIDER=sandbox. Em qualquer outro caso respondem 404. */
@ApiTags('sandbox')
@ApiBearerAuth()
@Controller('sandbox')
export class SandboxController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly envService: EnvService,
    private readonly pixIn: PixInService,
  ) {}

  private ensureSandbox(): void {
    if (this.envService.env.pspProvider !== 'sandbox') throw new NotFoundException();
  }

  /** Simula um Pix recebido na própria conta (dinheiro de mentira). */
  @HttpCode(200)
  @Post('topup')
  async topup(@CurrentUser() user: AuthUser, @Body() dto: TopUpDto) {
    this.ensureSandbox();
    const wallet = await this.prisma.wallet.findUniqueOrThrow({ where: { userId: user.id } });
    const res = await this.pixIn.credit({
      walletId: wallet.id,
      userId: user.id,
      amountCents: toCents(dto.amountCents),
      endToEndId: `ESANDBOX${randomUUID().replace(/-/g, '').slice(0, 24)}`,
      payerName: 'Pagador Sandbox',
      payerDocumentMasked: '***.111.222-**',
    });
    return { transactionId: res.transactionId };
  }

  /** Simula o pagamento de uma cobrança sua. */
  @HttpCode(200)
  @Post('charges/:id/simulate-payment')
  async simulatePayment(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    this.ensureSandbox();
    const charge = await this.prisma.charge.findFirst({ where: { id, userId: user.id } });
    if (!charge) throw new NotFoundException();
    const res = await this.pixIn.credit({
      walletId: charge.walletId,
      userId: user.id,
      amountCents: charge.amount,
      endToEndId: `ESANDBOX${randomUUID().replace(/-/g, '').slice(0, 24)}`,
      payerName: 'Pagador Sandbox',
      payerDocumentMasked: '***.111.222-**',
      charge,
    });
    return { transactionId: res.transactionId };
  }
}
