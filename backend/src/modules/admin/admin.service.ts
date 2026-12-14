import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../config/prisma.service';
import { EnvService } from '../../config/env';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { generateAccountNumber } from '../../common/account-number';
import { hashPassword } from '../../common/security/crypto';
import { centsToNumber } from '../../common/money';

@Injectable()
export class AdminService implements OnModuleInit {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly envService: EnvService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  /** Cria o primeiro administrador a partir de ADMIN_EMAIL/ADMIN_PASSWORD (se ainda não existir). */
  async onModuleInit(): Promise<void> {
    const { adminEmail, adminPassword } = this.envService.env;
    if (!adminEmail || !adminPassword) return;
    const email = adminEmail.toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) return;
    await this.prisma.user.create({
      data: {
        name: 'Administrador',
        email,
        document: '00000000000', // administrador não é pessoa física cliente
        passwordHash: await hashPassword(adminPassword),
        role: 'ADMIN',
        wallet: { create: { kind: 'CUSTOMER', accountNumber: generateAccountNumber() } },
      },
    });
    this.logger.warn(`Administrador ${email} criado. Ative o 2FA e remova ADMIN_PASSWORD do ambiente.`);
  }

  async users(opts: { q?: string; limit: number; cursor?: string }) {
    const where: Prisma.UserWhereInput = opts.q
      ? { OR: [{ email: { contains: opts.q, mode: 'insensitive' } }, { name: { contains: opts.q, mode: 'insensitive' } }] }
      : {};
    const rows = await this.prisma.user.findMany({
      where,
      include: { wallet: { select: { accountNumber: true, balance: true, status: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, opts.limit);
    return {
      items: page.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        status: u.status,
        totpEnabled: u.totpEnabled,
        accountNumber: u.wallet?.accountNumber,
        balanceCents: u.wallet ? centsToNumber(u.wallet.balance) : 0,
        createdAt: u.createdAt,
      })),
      nextCursor: rows.length > opts.limit ? page[page.length - 1].id : null,
    };
  }

  /** Bloquear: impede login, derruba sessões e congela a carteira (não pode mais enviar dinheiro). */
  async setUserStatus(adminId: string, userId: string, status: 'ACTIVE' | 'BLOCKED', ip: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException();
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { status } }),
      this.prisma.wallet.updateMany({ where: { userId }, data: { status: status === 'BLOCKED' ? 'FROZEN' : 'ACTIVE' } }),
    ]);
    if (status === 'BLOCKED') await this.auth.revokeAllSessions(userId);
    await this.audit.log({ userId: adminId, action: `admin.user.${status.toLowerCase()}`, entity: 'User', entityId: userId, ip });
    return { id: userId, status };
  }

  /** Conciliação interna: o ledger precisa fechar em zero e bater com os saldos. */
  async reconciliation() {
    const [row] = await this.prisma.$queryRaw<
      Array<{ walletSum: bigint; mismatchedWallets: bigint; unbalancedTransactions: bigint; pendingPix: bigint; stalePendingPix: bigint; unmatchedPix: bigint }>
    >(Prisma.sql`
      SELECT
        (SELECT COALESCE(SUM(balance), 0) FROM "Wallet")::bigint AS "walletSum",
        (SELECT COUNT(*) FROM "Wallet" w
           LEFT JOIN (SELECT "walletId", SUM(CASE direction WHEN 'CREDIT' THEN amount ELSE -amount END) AS s
                      FROM "LedgerEntry" GROUP BY "walletId") e ON e."walletId" = w.id
          WHERE w.balance <> COALESCE(e.s, 0))::bigint AS "mismatchedWallets",
        (SELECT COUNT(*) FROM (SELECT 1 FROM "LedgerEntry" GROUP BY "transactionId"
                                HAVING SUM(CASE direction WHEN 'CREDIT' THEN amount ELSE -amount END) <> 0) x)::bigint AS "unbalancedTransactions",
        (SELECT COUNT(*) FROM "PixPayment" WHERE status = 'PENDING')::bigint AS "pendingPix",
        (SELECT COUNT(*) FROM "PixPayment" WHERE status = 'PENDING' AND "createdAt" < now() - interval '1 hour')::bigint AS "stalePendingPix",
        (SELECT COUNT(*) FROM "AuditLog" WHERE action = 'pix.unmatched')::bigint AS "unmatchedPix"
    `);
    const result = {
      ledgerSumCents: centsToNumber(row.walletSum),
      mismatchedWallets: Number(row.mismatchedWallets),
      unbalancedTransactions: Number(row.unbalancedTransactions),
      pendingPix: Number(row.pendingPix),
      stalePendingPix: Number(row.stalePendingPix),
      unmatchedPix: Number(row.unmatchedPix),
    };
    return {
      ...result,
      healthy: result.ledgerSumCents === 0 && result.mismatchedWallets === 0 && result.unbalancedTransactions === 0,
      checkedAt: new Date(),
    };
  }

  async auditLogs(opts: { action?: string; limit: number; cursor?: string }) {
    const rows = await this.prisma.auditLog.findMany({
      where: { action: opts.action },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, opts.limit);
    return { items: page, nextCursor: rows.length > opts.limit ? page[page.length - 1].id : null };
  }
}
