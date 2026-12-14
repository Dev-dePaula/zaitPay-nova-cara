import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Charge, ChargeStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../config/prisma.service';
import { PSP, PspPort } from '../../psp/psp.port';
import { WebhooksService } from '../webhooks/webhooks.service';
import { AuditService } from '../audit/audit.service';
import { centsToNumber, toCents } from '../../common/money';
import { randomAlnum } from '../../common/security/crypto';
import type { ClientInfo } from '../../common/http/decorators';

export interface CreateChargeInput {
  amountCents: number;
  description?: string;
  expiresInMinutes?: number;
  externalRef?: string;
}

@Injectable()
export class ChargesService {
  private readonly logger = new Logger(ChargesService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PSP) private readonly psp: PspPort,
    private readonly webhooks: WebhooksService,
    private readonly audit: AuditService,
  ) {}

  view(c: Charge) {
    return {
      id: c.id,
      amountCents: centsToNumber(c.amount),
      description: c.description,
      status: c.status,
      txid: c.txid,
      brcode: c.brcode,
      expiresAt: c.expiresAt,
      paidAt: c.paidAt,
      payerName: c.payerName,
      payerDocument: c.payerDocument,
      externalRef: c.externalRef,
      createdAt: c.createdAt,
    };
  }

  async create(userId: string, input: CreateChargeInput, client: ClientInfo) {
    let amount: bigint;
    try {
      amount = toCents(input.amountCents);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    // Idempotência para integradores: mesma externalRef devolve a cobrança já criada.
    if (input.externalRef) {
      const existing = await this.prisma.charge.findUnique({ where: { userId_externalRef: { userId, externalRef: input.externalRef } } });
      if (existing) {
        if (existing.amount !== amount) throw new ConflictException('externalRef já usada com outro valor');
        return this.view(existing);
      }
    }

    const wallet = await this.prisma.wallet.findUniqueOrThrow({ where: { userId } });
    const minutes = input.expiresInMinutes ?? 60;
    const expiresAt = new Date(Date.now() + minutes * 60_000);

    for (let attempt = 0; attempt < 3; attempt++) {
      const txid = randomAlnum(25);
      const { brcode } = await this.psp.createCharge({ txid, amountCents: amount, expiresInSeconds: minutes * 60, description: input.description });
      try {
        const charge = await this.prisma.charge.create({
          data: { userId, walletId: wallet.id, amount, description: input.description, txid, brcode, expiresAt, externalRef: input.externalRef },
        });
        await this.audit.log({ userId, action: 'charge.create', entity: 'Charge', entityId: charge.id, ip: client.ip, userAgent: client.userAgent, metadata: { amountCents: input.amountCents } });
        return this.view(charge);
      } catch (e) {
        const err = e as { code?: string; meta?: { target?: unknown } };
        if (err.code !== 'P2002') throw e;
        if (String(err.meta?.target ?? '').includes('externalRef')) {
          const existing = await this.prisma.charge.findUniqueOrThrow({ where: { userId_externalRef: { userId, externalRef: input.externalRef! } } });
          return this.view(existing);
        }
        // colisão de txid: tenta de novo
      }
    }
    throw new ConflictException('Não foi possível gerar a cobrança, tente novamente');
  }

  async list(userId: string, opts: { status?: ChargeStatus; limit: number; cursor?: string }) {
    const rows = await this.prisma.charge.findMany({
      where: { userId, status: opts.status },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, opts.limit);
    return { items: page.map((c) => this.view(c)), nextCursor: rows.length > opts.limit ? page[page.length - 1].id : null };
  }

  async get(userId: string, id: string) {
    const c = await this.prisma.charge.findFirst({ where: { id, userId } });
    if (!c) throw new NotFoundException();
    return this.view(c);
  }

  async cancel(userId: string, id: string, client: ClientInfo) {
    const res = await this.prisma.charge.updateMany({ where: { id, userId, status: 'PENDING' }, data: { status: 'CANCELED' } });
    if (res.count === 0) {
      const exists = await this.prisma.charge.findFirst({ where: { id, userId }, select: { status: true } });
      if (!exists) throw new NotFoundException();
      throw new ConflictException(`Cobrança ${exists.status} não pode ser cancelada`);
    }
    await this.audit.log({ userId, action: 'charge.cancel', entity: 'Charge', entityId: id, ip: client.ip, userAgent: client.userAgent });
    return this.get(userId, id);
  }

  /** Expira cobranças vencidas e avisa por webhook. */
  @Interval(60_000)
  async expireOverdue(): Promise<void> {
    try {
      const overdue = await this.prisma.charge.findMany({ where: { status: 'PENDING', expiresAt: { lt: new Date() } }, take: 200 });
      for (const c of overdue) {
        await this.prisma.$transaction(async (tx) => {
          const upd = await tx.charge.updateMany({ where: { id: c.id, status: 'PENDING' }, data: { status: 'EXPIRED' } });
          if (upd.count === 1) {
            await this.webhooks.emitTx(tx, c.userId, 'charge.expired', { chargeId: c.id, txid: c.txid, externalRef: c.externalRef } as Prisma.InputJsonObject);
          }
        });
      }
    } catch (e) {
      this.logger.error(`Expiração de cobranças: ${(e as Error).message}`);
    }
  }
}
