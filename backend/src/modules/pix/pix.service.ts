import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Prisma, PixPayment } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../config/prisma.service';
import { EnvService } from '../../config/env';
import { PSP, PspPaymentResult, PspPort } from '../../psp/psp.port';
import { LedgerService } from '../ledger/ledger.service';
import { TransfersService } from '../transfers/transfers.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { maskDocument } from '../../common/br';
import { centsToNumber } from '../../common/money';
import { sha256Hex } from '../../common/security/crypto';
import type { ClientInfo } from '../../common/http/decorators';
import { classifyPixKey, generateEndToEndId, PixKeyKind } from './pix-key';

const MAX_KEYS_PER_USER = 5;

@Injectable()
export class PixService {
  private readonly logger = new Logger(PixService.name);
  private reconciling = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly envService: EnvService,
    @Inject(PSP) private readonly psp: PspPort,
    private readonly ledger: LedgerService,
    private readonly transfers: TransfersService,
    private readonly webhooks: WebhooksService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  // ---------- Chaves ----------

  listKeys(userId: string) {
    return this.prisma.pixKey.findMany({ where: { userId }, orderBy: { createdAt: 'asc' }, select: { id: true, type: true, value: true, createdAt: true } });
  }

  async createKey(userId: string, type: PixKeyKind, client: ClientInfo) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { wallet: true } });
    if (!user.wallet) throw new NotFoundException();
    if ((await this.prisma.pixKey.count({ where: { userId } })) >= MAX_KEYS_PER_USER) {
      throw new BadRequestException(`Limite de ${MAX_KEYS_PER_USER} chaves por conta`);
    }

    // Só é possível registrar dados da própria conta. (Telefone/e-mail passam a exigir verificação por código na Fase 2.)
    let value: string;
    switch (type) {
      case 'CPF':
        value = user.document;
        break;
      case 'EMAIL':
        value = user.email;
        break;
      case 'PHONE':
        if (!user.phone) throw new BadRequestException('Cadastre um telefone na conta primeiro');
        value = user.phone;
        break;
      case 'EVP':
        value = randomUUID();
        break;
    }

    let created;
    try {
      created = await this.prisma.pixKey.create({ data: { userId, walletId: user.wallet.id, type, value } });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException('Esta chave já está registrada');
      throw e;
    }
    try {
      await this.psp.registerPixKey({ key: value, type, accountNumber: user.wallet.accountNumber, holderName: user.name, holderDocument: user.document });
    } catch (e) {
      await this.prisma.pixKey.delete({ where: { id: created.id } });
      this.logger.error(`PSP recusou registro de chave: ${(e as Error).message}`);
      throw new BadGatewayException('Não foi possível registrar a chave no parceiro');
    }
    await this.audit.log({ userId, action: 'pix.key.create', entity: 'PixKey', entityId: created.id, ip: client.ip, userAgent: client.userAgent, metadata: { type } });
    return { id: created.id, type, value, createdAt: created.createdAt };
  }

  async deleteKey(userId: string, id: string, client: ClientInfo): Promise<void> {
    const key = await this.prisma.pixKey.findFirst({ where: { id, userId } });
    if (!key) throw new NotFoundException();
    try {
      await this.psp.removePixKey(key.value);
    } catch (e) {
      this.logger.error(`PSP falhou ao remover chave: ${(e as Error).message}`);
      throw new BadGatewayException('Não foi possível remover a chave no parceiro');
    }
    await this.prisma.pixKey.delete({ where: { id } });
    await this.audit.log({ userId, action: 'pix.key.delete', entity: 'PixKey', entityId: id, ip: client.ip, userAgent: client.userAgent });
  }

  /** Consulta destino (nome e CPF mascarado) para o usuário conferir antes de pagar. */
  async resolve(rawKey: string) {
    const parsed = classifyPixKey(rawKey);
    if (!parsed) throw new BadRequestException('Chave Pix inválida');
    const local = await this.prisma.pixKey.findUnique({ where: { value: parsed.value }, include: { user: true } });
    if (local) {
      return { key: parsed.value, type: parsed.type, name: local.user.name, documentMasked: maskDocument(local.user.document), institution: 'ZaitPay' };
    }
    const owner = await this.psp.resolveKey(parsed.value);
    if (!owner) throw new NotFoundException('Chave Pix não encontrada');
    return { key: parsed.value, type: parsed.type, ...owner };
  }

  // ---------- Envio ----------

  async send(
    userId: string,
    dto: { key: string; amountCents: number; description?: string; totpCode?: string },
    idemKey: string,
    client: ClientInfo,
  ) {
    const amount = this.transfers.parseAmount(dto.amountCents);
    const parsed = classifyPixKey(dto.key);
    if (!parsed) throw new BadRequestException('Chave Pix inválida');

    const wallet = await this.prisma.wallet.findUniqueOrThrow({ where: { userId } });
    if (wallet.status !== 'ACTIVE') throw new ForbiddenException('Conta bloqueada');

    // ---- Destino é cliente ZaitPay: liquidação interna instantânea ----
    const local = await this.prisma.pixKey.findUnique({ where: { value: parsed.value } });
    if (local) {
      const internalKey = TransfersService.scopedKey('PIX', userId, idemKey);
      if (!(await this.ledger.findByIdempotencyKey(internalKey))) await this.auth.assertStepUp(userId, dto.totpCode);
      const result = await this.transfers.transferInternal({
        fromUserId: userId,
        toWalletId: local.walletId,
        amountCents: amount,
        description: dto.description,
        channel: 'PIX',
        idempotencyKey: idemKey,
      });
      if (!result.replayed) {
        await this.audit.log({ userId, action: 'pix.send.internal', entity: 'LedgerTransaction', entityId: result.transactionId, ip: client.ip, userAgent: client.userAgent, metadata: { amountCents: dto.amountCents } });
      }
      return { kind: 'INTERNAL' as const, transactionId: result.transactionId, status: 'COMPLETED' as const, replayed: result.replayed };
    }

    // ---- Destino externo: reserva o saldo, envia ao PSP e concilia ----
    const scoped = `pixout:${userId}:${idemKey}`;
    const existing = await this.ledger.findByIdempotencyKey(scoped);
    if (existing) {
      const payment = await this.prisma.pixPayment.findFirst({ where: { ledgerTxId: existing.id } });
      if (!payment) throw new ConflictException('Operação em processamento');
      return this.paymentView(payment, true);
    }

    const owner = await this.psp.resolveKey(parsed.value);
    if (!owner) throw new NotFoundException('Chave Pix não encontrada');
    await this.auth.assertStepUp(userId, dto.totpCode);

    const endToEndId = generateEndToEndId(this.envService.env.pspIspb);
    const settlement = await this.ledger.getSettlementWalletId();
    const result = await this.ledger.execute(
      {
        type: 'PIX_OUT',
        status: 'PENDING', // saldo já reservado; vira POSTED quando o PSP confirmar
        legs: [
          { walletId: wallet.id, direction: 'DEBIT', amount },
          { walletId: settlement, direction: 'CREDIT', amount },
        ],
        description: dto.description,
        metadata: { channel: 'PIX', endToEndId, parties: { [wallet.id]: { name: owner.name, document: owner.documentMasked } } },
        idempotencyKey: scoped,
        requestHash: sha256Hex(`${wallet.id}|${parsed.value}|${amount}|${dto.description ?? ''}`),
        enforceDailyLimitForWalletId: wallet.id,
      },
      async (tx, r) => {
        await tx.pixPayment.create({
          data: {
            userId,
            endToEndId,
            keyValue: parsed.value,
            recipientName: owner.name,
            recipientDocument: owner.documentMasked,
            amount,
            description: dto.description,
            status: 'PENDING',
            ledgerTxId: r.transactionId,
            nextCheckAt: new Date(Date.now() + 30_000),
          },
        });
      },
    );

    const payment = await this.prisma.pixPayment.findFirstOrThrow({ where: { ledgerTxId: result.transactionId } });
    if (result.replayed) return this.paymentView(payment, true);
    await this.audit.log({ userId, action: 'pix.send.external', entity: 'PixPayment', entityId: payment.id, ip: client.ip, userAgent: client.userAgent, metadata: { amountCents: dto.amountCents, endToEndId } });

    let outcome: PspPaymentResult;
    try {
      outcome = await this.psp.sendPix({ endToEndId, key: parsed.value, amountCents: amount, description: dto.description });
    } catch (e) {
      // Timeout/erro de rede: resultado DESCONHECIDO. Nunca estornar aqui; a conciliação consulta o PSP.
      this.logger.warn(`sendPix sem resposta (${endToEndId}): ${(e as Error).message}`);
      outcome = { status: 'PENDING' };
    }
    try {
      await this.applyOutcome(endToEndId, outcome);
    } catch (e) {
      // O Pix segue PENDING e a conciliação (a cada 30s) tenta novamente; o usuário vê "aguardando".
      this.logger.error(`Falha ao aplicar resultado do Pix ${endToEndId}: ${(e as Error).message}`);
    }
    return this.paymentView(await this.prisma.pixPayment.findUniqueOrThrow({ where: { id: payment.id } }), false);
  }

  /** Aplica o resultado do PSP de forma idempotente (chamado pelo envio, pelo webhook e pela conciliação). */
  async applyOutcome(endToEndId: string, outcome: PspPaymentResult): Promise<void> {
    const payment = await this.prisma.pixPayment.findUnique({ where: { endToEndId } });
    if (!payment || payment.status !== 'PENDING') return;

    if (outcome.status === 'COMPLETED') {
      await this.prisma.$transaction(async (tx) => {
        const upd = await tx.pixPayment.updateMany({ where: { id: payment.id, status: 'PENDING' }, data: { status: 'COMPLETED', nextCheckAt: null } });
        if (upd.count !== 1) return;
        await tx.ledgerTransaction.update({ where: { id: payment.ledgerTxId }, data: { status: 'POSTED' } });
        await this.webhooks.emitTx(tx, payment.userId, 'pix.sent', this.eventData(payment));
      });
    } else if (outcome.status === 'FAILED') {
      await this.ledger.reverse(payment.ledgerTxId, `Pix ${endToEndId} recusado`, async (tx, rev) => {
        const upd = await tx.pixPayment.updateMany({
          where: { id: payment.id, status: 'PENDING' },
          data: { status: 'FAILED', failureReason: outcome.reason ?? 'RECUSADO', reversalTxId: rev.transactionId, nextCheckAt: null },
        });
        if (upd.count !== 1) throw new Error('Pix já resolvido por outro processo'); // desfaz o estorno
        await this.webhooks.emitTx(tx, payment.userId, 'pix.failed', { ...this.eventData(payment), reason: outcome.reason ?? 'RECUSADO' });
      });
    } else {
      await this.prisma.pixPayment.updateMany({ where: { id: payment.id, status: 'PENDING' }, data: { nextCheckAt: new Date(Date.now() + 60_000) } });
    }
  }

  /** Conciliação: consulta no PSP os Pix que ficaram sem resposta. */
  @Interval(30_000)
  async reconcilePending(): Promise<void> {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const claimed = await this.prisma.$queryRaw<Array<{ endToEndId: string }>>(
        Prisma.sql`UPDATE "PixPayment" SET "nextCheckAt" = now() + interval '60 seconds'
                   WHERE id IN (SELECT id FROM "PixPayment" WHERE status = 'PENDING' AND "nextCheckAt" <= now()
                                ORDER BY "nextCheckAt" LIMIT 20 FOR UPDATE SKIP LOCKED)
                   RETURNING "endToEndId"`,
      );
      for (const { endToEndId } of claimed) {
        try {
          await this.applyOutcome(endToEndId, await this.psp.getPixPayment(endToEndId));
        } catch (e) {
          this.logger.error(`Conciliação ${endToEndId}: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      this.logger.error(`Conciliação Pix: ${(e as Error).message}`);
    } finally {
      this.reconciling = false;
    }
  }

  async listPayments(userId: string) {
    const rows = await this.prisma.pixPayment.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50 });
    return rows.map((p) => this.paymentView(p, false));
  }

  private eventData(p: PixPayment): Prisma.InputJsonObject {
    return {
      paymentId: p.id,
      endToEndId: p.endToEndId,
      amountCents: centsToNumber(p.amount),
      key: p.keyValue,
      recipientName: p.recipientName,
    };
  }

  private paymentView(p: PixPayment, replayed: boolean) {
    return {
      kind: 'EXTERNAL' as const,
      id: p.id,
      endToEndId: p.endToEndId,
      status: p.status,
      amountCents: centsToNumber(p.amount),
      key: p.keyValue,
      recipientName: p.recipientName,
      recipientDocument: p.recipientDocument,
      description: p.description,
      failureReason: p.failureReason,
      createdAt: p.createdAt,
      replayed,
    };
  }
}
