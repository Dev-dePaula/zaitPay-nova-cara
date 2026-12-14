import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../config/prisma.service';
import { LedgerService, PostResult } from '../ledger/ledger.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { isValidAccountNumber } from '../../common/account-number';
import { maskDocument, onlyDigits } from '../../common/br';
import { centsToNumber, toCents } from '../../common/money';
import { sha256Hex } from '../../common/security/crypto';
import type { ClientInfo } from '../../common/http/decorators';

export interface Recipient {
  userId: string;
  walletId: string;
  name: string;
  documentMasked: string;
  accountNumber: string;
  handle?: string;
}

@Injectable()
export class TransfersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly webhooks: WebhooksService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  static scopedKey(channel: 'TRANSFER' | 'PIX', userId: string, key: string): string {
    return `${channel.toLowerCase()}:${userId}:${key}`;
  }

  /** Localiza destinatário interno por @apelido, nº da conta (12345678-9), e-mail ou CPF. */
  async resolveRecipient(input: string): Promise<Recipient> {
    const value = input.trim();
    let where: Prisma.UserWhereInput;
    if (value.startsWith('@')) where = { handle: value.slice(1).toLowerCase() };
    else if (isValidAccountNumber(value)) where = { wallet: { accountNumber: value } };
    else if (value.includes('@')) where = { email: value.toLowerCase() };
    else if (onlyDigits(value).length === 11) where = { document: onlyDigits(value) };
    else throw new BadRequestException('Informe @apelido, número da conta, e-mail ou CPF válidos');

    const user = await this.prisma.user.findFirst({ where: { ...where, status: 'ACTIVE' }, include: { wallet: true } });
    if (!user?.wallet) throw new NotFoundException('Destinatário não encontrado');
    return {
      userId: user.id,
      walletId: user.wallet.id,
      name: user.name,
      documentMasked: maskDocument(user.document),
      accountNumber: user.wallet.accountNumber,
      handle: user.handle ?? undefined,
    };
  }

  /** Transferência entre contas ZaitPay (instantânea, sem PSP). Também usada pelo Pix "on-us". */
  async transferInternal(input: {
    fromUserId: string;
    toWalletId: string;
    amountCents: bigint;
    description?: string;
    channel: 'TRANSFER' | 'PIX';
    idempotencyKey: string;
  }): Promise<PostResult> {
    const [from, to] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: input.fromUserId }, include: { wallet: true } }),
      this.prisma.wallet.findUniqueOrThrow({ where: { id: input.toWalletId }, include: { user: true } }),
    ]);
    if (!from.wallet || !to.user) throw new NotFoundException('Conta não encontrada');
    if (from.wallet.id === to.id) throw new BadRequestException('Origem e destino são a mesma conta');
    if (to.user.status !== 'ACTIVE') throw new NotFoundException('Destinatário não encontrado');

    const requestHash = sha256Hex(`${from.wallet.id}|${to.id}|${input.amountCents}|${input.description ?? ''}|${input.channel}`);
    const payload = (dir: 'sent' | 'received', counterpart: string) =>
      ({ amountCents: centsToNumber(input.amountCents), counterpart, description: input.description ?? null, channel: input.channel, direction: dir }) as Prisma.InputJsonObject;

    return this.ledger.execute(
      {
        type: 'TRANSFER',
        legs: [
          { walletId: from.wallet.id, direction: 'DEBIT', amount: input.amountCents },
          { walletId: to.id, direction: 'CREDIT', amount: input.amountCents },
        ],
        description: input.description,
        metadata: {
          channel: input.channel,
          parties: {
            [from.wallet.id]: { name: to.user.name, document: maskDocument(to.user.document) },
            [to.id]: { name: from.name, document: maskDocument(from.document) },
          },
        },
        idempotencyKey: TransfersService.scopedKey(input.channel, input.fromUserId, input.idempotencyKey),
        requestHash,
        enforceDailyLimitForWalletId: from.wallet.id,
      },
      async (tx, result) => {
        await this.webhooks.emitTx(tx, from.id, 'transfer.sent', { transactionId: result.transactionId, ...payload('sent', to.user!.name) });
        await this.webhooks.emitTx(tx, to.user!.id, 'transfer.received', { transactionId: result.transactionId, ...payload('received', from.name) });
      },
    );
  }

  /** Fluxo completo de "Transferir": step-up 2FA, resolução do destinatário e lançamento. */
  async transfer(
    userId: string,
    dto: { recipient: string; amountCents: number; description?: string; totpCode?: string },
    idempotencyKey: string,
    client: ClientInfo,
  ) {
    const amount = this.parseAmount(dto.amountCents);
    const recipient = await this.resolveRecipient(dto.recipient);
    // Reenvio com a mesma Idempotency-Key não exige novo código 2FA (o código anterior já foi consumido).
    const already = await this.ledger.findByIdempotencyKey(TransfersService.scopedKey('TRANSFER', userId, idempotencyKey));
    if (!already) await this.auth.assertStepUp(userId, dto.totpCode);
    const result = await this.transferInternal({
      fromUserId: userId,
      toWalletId: recipient.walletId,
      amountCents: amount,
      description: dto.description,
      channel: 'TRANSFER',
      idempotencyKey,
    });
    if (!result.replayed) {
      await this.audit.log({ userId, action: 'transfer.create', entity: 'LedgerTransaction', entityId: result.transactionId, ip: client.ip, userAgent: client.userAgent, metadata: { amountCents: dto.amountCents, to: recipient.accountNumber } });
    }
    return { transactionId: result.transactionId, replayed: result.replayed, recipient: { name: recipient.name, documentMasked: recipient.documentMasked } };
  }

  parseAmount(n: number): bigint {
    try {
      return toCents(n);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }
}
