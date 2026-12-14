import { ForbiddenException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { LedgerTransaction, Prisma, TxStatus, TxType } from '@prisma/client';
import { PrismaService } from '../../config/prisma.service';
import { EnvService } from '../../config/env';
import { IdempotencyConflictError, InsufficientFundsError, LimitExceededError } from '../../common/http/errors';
import {
  assertBalancedLegs,
  Leg,
  reverseLegs,
  signedDelta,
  sortLegsForLocking,
} from './ledger.rules';

export interface PostInput {
  type: TxType;
  /** PENDING = saldo já movimentado, aguardando confirmação externa (ex.: Pix enviado ao PSP). */
  status?: TxStatus;
  legs: Leg[];
  description?: string;
  /** Convenção: metadata.parties[walletId] = contraparte vista por aquela carteira. */
  metadata?: Prisma.InputJsonObject;
  /** Já escopada ao usuário/operação pelo chamador. */
  idempotencyKey?: string;
  /** Hash dos parâmetros da requisição, para detectar reuso da chave com dados diferentes. */
  requestHash?: string;
  /** Se informado, impõe o limite diário de saídas à carteira (checado dentro da transação, com a carteira travada). */
  enforceDailyLimitForWalletId?: string;
}

export interface PostResult {
  transactionId: string;
  replayed: boolean;
  balances: Record<string, bigint>;
}

type Hook = (tx: Prisma.TransactionClient, result: PostResult) => Promise<void>;

function isCheckViolation(e: unknown): boolean {
  const err = e as { code?: string; meta?: { code?: string }; message?: string };
  return (
    String(err?.message ?? '').includes('wallet_customer_balance_nonneg') ||
    (err?.code === 'P2010' && String(err.meta?.code) === '23514' && String(err?.message).includes('wallet_customer'))
  );
}

function isIdempotencyUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; meta?: { target?: unknown } };
  return err?.code === 'P2002' && String(err.meta?.target ?? '').includes('idempotencyKey');
}

/**
 * Núcleo contábil. Toda movimentação de dinheiro passa por aqui:
 *  - partida dobrada (débitos = créditos), validada na aplicação e no banco (trigger deferido);
 *  - saldo de clientes nunca negativo (CHECK no banco);
 *  - lançamentos imutáveis (append-only);
 *  - idempotência por chave única;
 *  - carteiras travadas em ordem determinística (sem deadlock).
 */
@Injectable()
export class LedgerService implements OnModuleInit {
  private readonly logger = new Logger(LedgerService.name);
  private settlementWalletId?: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly envService: EnvService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.getSettlementWalletId();
  }

  /** Carteira de liquidação: espelha o dinheiro dos clientes mantido no PSP. Criada sob demanda. */
  async getSettlementWalletId(): Promise<string> {
    if (this.settlementWalletId) return this.settlementWalletId;
    let wallet = await this.prisma.wallet.findFirst({ where: { kind: 'SETTLEMENT' } });
    if (!wallet) {
      try {
        wallet = await this.prisma.wallet.create({ data: { kind: 'SETTLEMENT', accountNumber: 'SETTLEMENT' } });
        this.logger.log('Carteira de liquidação criada');
      } catch {
        wallet = await this.prisma.wallet.findFirstOrThrow({ where: { kind: 'SETTLEMENT' } });
      }
    }
    this.settlementWalletId = wallet.id;
    return wallet.id;
  }

  /** Consulta por chave de idempotência (para tratar reenvios antes de exigir novo 2FA). */
  findByIdempotencyKey(key: string): Promise<LedgerTransaction | null> {
    return this.prisma.ledgerTransaction.findUnique({ where: { idempotencyKey: key } });
  }

  async execute(input: PostInput, hook?: Hook): Promise<PostResult> {
    assertBalancedLegs(input.legs);
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          if (input.idempotencyKey) {
            const existing = await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
            if (existing) return this.replay(existing, input);
          }
          return this.post(tx, input, hook);
        },
        { timeout: 15_000, maxWait: 5_000 },
      );
    } catch (e) {
      if (input.idempotencyKey && isIdempotencyUniqueViolation(e)) {
        const existing = await this.prisma.ledgerTransaction.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (existing) return this.replay(existing, input);
      }
      if (isCheckViolation(e)) throw new InsufficientFundsError();
      throw e;
    }
  }

  private replay(existing: LedgerTransaction, input: PostInput): PostResult {
    if (input.requestHash && existing.requestHash && existing.requestHash !== input.requestHash) {
      throw new IdempotencyConflictError();
    }
    return { transactionId: existing.id, replayed: true, balances: {} };
  }

  private async post(tx: Prisma.TransactionClient, input: PostInput, hook?: Hook): Promise<PostResult> {
    const wallets = await tx.wallet.findMany({
      where: { id: { in: input.legs.map((l) => l.walletId) } },
      select: { id: true, status: true, kind: true },
    });
    if (wallets.length !== input.legs.length) throw new ForbiddenException('Carteira inexistente');
    for (const leg of input.legs) {
      const w = wallets.find((x) => x.id === leg.walletId)!;
      if (leg.direction === 'DEBIT' && w.status !== 'ACTIVE') throw new ForbiddenException('Conta bloqueada');
    }

    const created = await tx.ledgerTransaction.create({
      data: {
        type: input.type,
        status: input.status ?? 'POSTED',
        idempotencyKey: input.idempotencyKey,
        requestHash: input.requestHash,
        description: input.description,
        metadata: input.metadata,
      },
    });

    const balances: Record<string, bigint> = {};
    const entries: Prisma.LedgerEntryCreateManyInput[] = [];
    for (const leg of sortLegsForLocking(input.legs)) {
      const rows = await tx.$queryRaw<Array<{ balance: bigint }>>(
        Prisma.sql`UPDATE "Wallet" SET balance = balance + ${signedDelta(leg)}, version = version + 1
                   WHERE id = ${leg.walletId}::uuid RETURNING balance`,
      );
      if (rows.length !== 1) throw new ForbiddenException('Carteira inexistente');
      balances[leg.walletId] = rows[0].balance;
      entries.push({
        transactionId: created.id,
        walletId: leg.walletId,
        direction: leg.direction,
        amount: leg.amount,
        balanceAfter: rows[0].balance,
      });
    }
    await tx.ledgerEntry.createMany({ data: entries });

    if (input.enforceDailyLimitForWalletId) {
      await this.assertDailyLimit(tx, input.enforceDailyLimitForWalletId);
    }

    const result: PostResult = { transactionId: created.id, replayed: false, balances };
    if (hook) await hook(tx, result);
    return result;
  }

  /** Soma das saídas (Pix/transferências) do dia, em UTC-3, incluindo a transação corrente. */
  private async assertDailyLimit(tx: Prisma.TransactionClient, walletId: string): Promise<void> {
    const rows = await tx.$queryRaw<Array<{ total: bigint }>>(
      Prisma.sql`SELECT COALESCE(SUM(e.amount), 0)::bigint AS total
                 FROM "LedgerEntry" e JOIN "LedgerTransaction" t ON t.id = e."transactionId"
                 WHERE e."walletId" = ${walletId}::uuid AND e.direction = 'DEBIT'
                   AND t.type IN ('PIX_OUT', 'TRANSFER') AND t.status <> 'REVERSED'
                   AND (e."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo')::date
                       = (now() AT TIME ZONE 'America/Sao_Paulo')::date`,
    );
    if (rows[0].total > this.envService.env.dailyOutLimitCents) throw new LimitExceededError();
  }

  /** Estorna uma transação: lançamento inverso + marca a original como REVERSED. Idempotente. */
  async reverse(transactionId: string, reason: string, hook?: Hook): Promise<PostResult> {
    const original = await this.prisma.ledgerTransaction.findUniqueOrThrow({
      where: { id: transactionId },
      include: { entries: true },
    });
    const legs: Leg[] = original.entries.map((e) => ({ walletId: e.walletId, direction: e.direction, amount: e.amount }));
    return this.execute(
      {
        type: 'REVERSAL',
        legs: reverseLegs(legs),
        description: `Estorno: ${reason}`,
        metadata: { reversalOf: transactionId, reason },
        idempotencyKey: `reversal:${transactionId}`,
      },
      async (tx, result) => {
        await tx.ledgerTransaction.update({ where: { id: transactionId }, data: { status: 'REVERSED' } });
        if (hook) await hook(tx, result);
      },
    );
  }
}
