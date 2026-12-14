import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../config/prisma.service';
import { EnvService } from '../../config/env';
import { centsToNumber } from '../../common/money';
import { Period, periodRange } from '../../common/period';

export interface StatementQuery {
  limit: number;
  cursor?: string;
  from?: Date;
  to?: Date;
  direction?: 'DEBIT' | 'CREDIT';
}

export interface StatementItem {
  id: string;
  transactionId: string;
  type: string;
  status: string;
  direction: 'DEBIT' | 'CREDIT';
  amountCents: number;
  balanceAfterCents: number;
  description: string | null;
  counterparty: { name?: string; document?: string } | null;
  createdAt: Date;
}

@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly envService: EnvService,
  ) {}

  async getWallet(userId: string) {
    const wallet = await this.prisma.wallet.findUnique({ where: { userId } });
    if (!wallet) throw new NotFoundException('Conta não encontrada');
    return wallet;
  }

  async me(userId: string) {
    const w = await this.getWallet(userId);
    const [row] = await this.prisma.$queryRaw<Array<{ total: bigint }>>(
      Prisma.sql`SELECT COALESCE(SUM(e.amount), 0)::bigint AS total
                 FROM "LedgerEntry" e JOIN "LedgerTransaction" t ON t.id = e."transactionId"
                 WHERE e."walletId" = ${w.id}::uuid AND e.direction = 'DEBIT'
                   AND t.type IN ('PIX_OUT', 'TRANSFER') AND t.status <> 'REVERSED'
                   AND (e."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo')::date
                       = (now() AT TIME ZONE 'America/Sao_Paulo')::date`,
    );
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { handle: true } });
    return {
      accountNumber: w.accountNumber,
      handle: user?.handle ?? null,
      balanceCents: centsToNumber(w.balance),
      currency: w.currency,
      status: w.status,
      dailyOutLimitCents: centsToNumber(this.envService.env.dailyOutLimitCents),
      usedTodayCents: centsToNumber(row?.total ?? 0n),
    };
  }

  /** Entradas/saídas do período. Operações estornadas e os estornos não entram na soma. */
  async summary(userId: string, period: Period | { from: Date; to: Date }) {
    const wallet = await this.getWallet(userId);
    const { from, to } = typeof period === 'string' ? periodRange(period) : period;
    const rows = await this.prisma.$queryRaw<Array<{ inflow: bigint; outflow: bigint; inflowCount: bigint }>>(
      Prisma.sql`SELECT COALESCE(SUM(e.amount) FILTER (WHERE e.direction = 'CREDIT'), 0)::bigint AS inflow,
                        COALESCE(SUM(e.amount) FILTER (WHERE e.direction = 'DEBIT'), 0)::bigint AS outflow,
                        COUNT(*) FILTER (WHERE e.direction = 'CREDIT')::bigint AS "inflowCount"
                 FROM "LedgerEntry" e JOIN "LedgerTransaction" t ON t.id = e."transactionId"
                 WHERE e."walletId" = ${wallet.id}::uuid AND e."createdAt" >= ${from} AND e."createdAt" < ${to}
                   AND t.status <> 'REVERSED' AND t.type <> 'REVERSAL'`,
    );
    const inflow = rows[0]?.inflow ?? 0n;
    const outflow = rows[0]?.outflow ?? 0n;
    return {
      period: typeof period === 'string' ? period : 'custom',
      from,
      to,
      inflowCents: centsToNumber(inflow),
      outflowCents: centsToNumber(outflow),
      resultCents: centsToNumber(inflow - outflow),
      inflowCount: Number(rows[0]?.inflowCount ?? 0n),
      /** Ticket médio por recebimento (centavos, arredondado para baixo). */
      averageInflowCents: rows[0] && rows[0].inflowCount > 0n ? centsToNumber(inflow / rows[0].inflowCount) : 0,
    };
  }

  async statement(userId: string, q: StatementQuery): Promise<{ items: StatementItem[]; nextCursor: string | null }> {
    const wallet = await this.getWallet(userId);
    const rows = await this.prisma.ledgerEntry.findMany({
      where: {
        walletId: wallet.id,
        direction: q.direction,
        createdAt: { gte: q.from, lt: q.to },
      },
      include: { transaction: { select: { id: true, type: true, status: true, description: true, metadata: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, q.limit);
    const items = page.map((e): StatementItem => {
      const parties = (e.transaction.metadata as { parties?: Record<string, { name?: string; document?: string }> } | null)?.parties;
      return {
        id: e.id,
        transactionId: e.transactionId,
        type: e.transaction.type,
        status: e.transaction.status,
        direction: e.direction,
        amountCents: centsToNumber(e.amount),
        balanceAfterCents: centsToNumber(e.balanceAfter),
        description: e.transaction.description,
        counterparty: parties?.[wallet.id] ?? null,
        createdAt: e.createdAt,
      };
    });
    return { items, nextCursor: rows.length > q.limit ? page[page.length - 1].id : null };
  }

  /** CSV do extrato (até 5.000 linhas). Células que começam com = + - @ são neutralizadas (CSV injection). */
  async statementCsv(userId: string, from?: Date, to?: Date): Promise<string> {
    const { items } = await this.statement(userId, { limit: 5000, from, to });
    const esc = (v: string): string => {
      const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines = ['data;tipo;status;direcao;valor;saldo;descricao;contraparte'];
    for (const i of items) {
      const sign = i.direction === 'DEBIT' ? -1 : 1;
      lines.push(
        [
          i.createdAt.toISOString(),
          i.type,
          i.status,
          i.direction,
          ((sign * i.amountCents) / 100).toFixed(2),
          (i.balanceAfterCents / 100).toFixed(2),
          esc(i.description ?? ''),
          esc(i.counterparty?.name ?? ''),
        ].join(';'),
      );
    }
    return lines.join('\n');
  }
}
