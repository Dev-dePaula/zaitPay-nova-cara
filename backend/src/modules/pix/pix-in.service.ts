import { Inject, Injectable, Logger } from '@nestjs/common';
import { Charge, Prisma } from '@prisma/client';
import { PrismaService } from '../../config/prisma.service';
import { LedgerService, PostResult } from '../ledger/ledger.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { AuditService } from '../audit/audit.service';
import { NormalizedPspEvent, PSP, PspPort } from '../../psp/psp.port';
import { centsToNumber, toCents } from '../../common/money';
import { PixService } from './pix.service';

export interface CreditInput {
  walletId: string;
  userId: string;
  amountCents: bigint;
  endToEndId: string;
  payerName?: string;
  payerDocumentMasked?: string;
  charge?: Charge | null;
  key?: string;
}

/** Processa o que o PSP nos informa: Pix recebidos, confirmações e falhas de Pix enviados. */
@Injectable()
export class PixInService {
  private readonly logger = new Logger(PixInService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly webhooks: WebhooksService,
    private readonly audit: AuditService,
    private readonly pix: PixService,
    @Inject(PSP) private readonly psp: PspPort,
  ) {}

  /** Entrada com deduplicação por (provider, eventId). Se o processamento falhar, o evento é liberado para o PSP reenviar. */
  async handle(provider: string, ev: NormalizedPspEvent): Promise<'processed' | 'duplicate'> {
    try {
      await this.prisma.pspEvent.create({ data: { provider, eventId: ev.eventId, type: ev.type, payload: ev as unknown as Prisma.InputJsonObject } });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') return 'duplicate';
      throw e;
    }
    try {
      await this.process(ev);
      await this.prisma.pspEvent.update({ where: { provider_eventId: { provider, eventId: ev.eventId } }, data: { processedAt: new Date() } });
      return 'processed';
    } catch (e) {
      await this.prisma.pspEvent.delete({ where: { provider_eventId: { provider, eventId: ev.eventId } } }).catch(() => undefined);
      throw e;
    }
  }

  private async process(ev: NormalizedPspEvent): Promise<void> {
    switch (ev.type) {
      case 'pix.sent.completed':
        return this.pix.applyOutcome(ev.data.endToEndId, { status: 'COMPLETED' });
      case 'pix.sent.failed':
        return this.pix.applyOutcome(ev.data.endToEndId, { status: 'FAILED', reason: ev.data.reason });
      case 'pix.received':
        return this.processReceived(ev);
    }
  }

  private async processReceived(ev: Extract<NormalizedPspEvent, { type: 'pix.received' }>): Promise<void> {
    const amountCents = toCents(ev.data.amountCents);
    const charge = ev.data.txid ? await this.prisma.charge.findUnique({ where: { txid: ev.data.txid } }) : null;

    let target: { walletId: string; userId: string } | null = null;
    if (charge) target = { walletId: charge.walletId, userId: charge.userId };
    else if (ev.data.key) {
      const key = await this.prisma.pixKey.findUnique({ where: { value: ev.data.key } });
      if (key) target = { walletId: key.walletId, userId: key.userId };
    }

    if (!target) {
      // O dinheiro chegou ao PSP mas não sabemos de quem é: exige tratamento manual (aparece na conciliação do admin).
      this.logger.error(`Pix recebido sem destinatário identificado: ${ev.data.endToEndId}`);
      await this.audit.log({ action: 'pix.unmatched', entity: 'PspEvent', entityId: ev.eventId, metadata: { endToEndId: ev.data.endToEndId, amountCents: ev.data.amountCents, txid: ev.data.txid ?? null, key: ev.data.key ?? null } });
      return;
    }
    await this.credit({
      ...target,
      amountCents,
      endToEndId: ev.data.endToEndId,
      payerName: ev.data.payerName,
      payerDocumentMasked: ev.data.payerDocumentMasked,
      charge,
      key: ev.data.key,
    });
  }

  /** Credita a carteira (PSP -> cliente). Idempotente por endToEndId. */
  async credit(input: CreditInput): Promise<PostResult> {
    const settlement = await this.ledger.getSettlementWalletId();
    const eligible = !!input.charge && ['PENDING', 'EXPIRED'].includes(input.charge.status) && input.charge.amount === input.amountCents;
    const payer = { name: input.payerName ?? null, document: input.payerDocumentMasked ?? null };

    return this.ledger.execute(
      {
        type: eligible ? 'CHARGE_PAYMENT' : 'PIX_IN',
        legs: [
          { walletId: settlement, direction: 'DEBIT', amount: input.amountCents },
          { walletId: input.walletId, direction: 'CREDIT', amount: input.amountCents },
        ],
        description: input.charge?.description ?? 'Pix recebido',
        metadata: {
          channel: 'PIX',
          endToEndId: input.endToEndId,
          ...(input.charge ? { chargeId: input.charge.id, ...(eligible ? {} : { note: 'valor ou status divergente da cobrança' }) } : {}),
          parties: { [input.walletId]: payer },
        },
        idempotencyKey: `pixin:${input.endToEndId}`,
      },
      async (tx, r) => {
        const base = { transactionId: r.transactionId, endToEndId: input.endToEndId, amountCents: centsToNumber(input.amountCents), payerName: input.payerName ?? null };
        let paid = false;
        if (eligible && input.charge) {
          const upd = await tx.charge.updateMany({
            where: { id: input.charge.id, status: { in: ['PENDING', 'EXPIRED'] } },
            data: { status: 'PAID', paidAt: new Date(), paidEndToEndId: input.endToEndId, payerName: input.payerName, payerDocument: input.payerDocumentMasked, ledgerTxId: r.transactionId },
          });
          paid = upd.count === 1;
        }
        if (paid && input.charge) {
          await this.webhooks.emitTx(tx, input.userId, 'charge.paid', { ...base, chargeId: input.charge.id, txid: input.charge.txid, externalRef: input.charge.externalRef });
        } else {
          await this.webhooks.emitTx(tx, input.userId, 'pix.received', { ...base, key: input.key ?? null });
        }
      },
    );
  }
}
