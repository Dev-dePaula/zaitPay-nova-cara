import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../config/prisma.service';
import { EnvService } from '../../config/env';
import { decrypt, encrypt, hmacSha256Hex, randomToken } from '../../common/security/crypto';
import { assertSafeWebhookUrl, UnsafeUrlError } from '../../common/ssrf';

export const WEBHOOK_EVENTS = [
  'pix.received',
  'pix.sent',
  'pix.failed',
  'charge.paid',
  'charge.expired',
  'transfer.received',
  'transfer.sent',
  'webhook.test',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

const MAX_ATTEMPTS = 7;
/** Backoff entre tentativas (segundos): 1min, 5min, 30min, 2h, 6h, 24h. */
const BACKOFF_SECONDS = [60, 300, 1800, 7200, 21600, 86400];
const MAX_ENDPOINTS_PER_USER = 10;

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly envService: EnvService,
  ) {}

  private get env() {
    return this.envService.env;
  }

  /** Enfileira (outbox) dentro da mesma transação do fato gerador: nunca perde evento. */
  async emitTx(tx: Prisma.TransactionClient, userId: string, event: WebhookEvent, data: Prisma.InputJsonObject): Promise<void> {
    const endpoints = await tx.webhookEndpoint.findMany({
      where: { userId, active: true, events: { has: event } },
      select: { id: true },
    });
    if (endpoints.length === 0) return;
    await tx.webhookDelivery.createMany({
      data: endpoints.map((e) => ({
        endpointId: e.id,
        event,
        payload: { event, data, createdAt: new Date().toISOString() } as Prisma.InputJsonObject,
      })),
    });
  }

  async create(userId: string, url: string, events: string[]) {
    const invalid = events.filter((e) => !(WEBHOOK_EVENTS as readonly string[]).includes(e));
    if (invalid.length) throw new BadRequestException(`Eventos inválidos: ${invalid.join(', ')}`);
    if ((await this.prisma.webhookEndpoint.count({ where: { userId } })) >= MAX_ENDPOINTS_PER_USER) {
      throw new BadRequestException(`Limite de ${MAX_ENDPOINTS_PER_USER} endpoints`);
    }
    try {
      await assertSafeWebhookUrl(url, { production: this.env.isProduction, allowPrivate: this.env.webhookAllowPrivate });
    } catch (e) {
      if (e instanceof UnsafeUrlError) throw new BadRequestException(e.message);
      throw e;
    }
    const secret = `whsec_${randomToken(32)}`;
    const created = await this.prisma.webhookEndpoint.create({
      data: { userId, url, events, secretEnc: encrypt(secret, this.env.encryptionKey) },
    });
    // O segredo só é exibido nesta resposta.
    return { id: created.id, url, events, active: true, secret, createdAt: created.createdAt };
  }

  async list(userId: string) {
    const rows = await this.prisma.webhookEndpoint.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
    return rows.map(({ secretEnc: _s, ...rest }) => rest);
  }

  async setActive(userId: string, id: string, active: boolean) {
    const res = await this.prisma.webhookEndpoint.updateMany({ where: { id, userId }, data: { active } });
    if (res.count === 0) throw new NotFoundException();
    return { id, active };
  }

  async remove(userId: string, id: string): Promise<void> {
    const res = await this.prisma.webhookEndpoint.deleteMany({ where: { id, userId } });
    if (res.count === 0) throw new NotFoundException();
  }

  async sendTest(userId: string, id: string) {
    const endpoint = await this.prisma.webhookEndpoint.findFirst({ where: { id, userId } });
    if (!endpoint) throw new NotFoundException();
    const d = await this.prisma.webhookDelivery.create({
      data: {
        endpointId: id,
        event: 'webhook.test',
        payload: { event: 'webhook.test', data: { message: 'Teste de webhook ZaitPay' }, createdAt: new Date().toISOString() },
      },
    });
    return { deliveryId: d.id };
  }

  async deliveries(userId: string, endpointId: string) {
    const owner = await this.prisma.webhookEndpoint.findFirst({ where: { id: endpointId, userId }, select: { id: true } });
    if (!owner) throw new NotFoundException();
    return this.prisma.webhookDelivery.findMany({
      where: { endpointId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        event: true,
        status: true,
        attempts: true,
        lastStatusCode: true,
        lastError: true,
        createdAt: true,
        deliveredAt: true,
        nextAttemptAt: true,
      },
    });
  }

  /** Extrato de envios de todos os endpoints do usuário, com contadores por status. */
  async allDeliveries(userId: string, opts: { status?: 'PENDING' | 'DELIVERED' | 'FAILED'; q?: string; limit: number }) {
    const base: Prisma.WebhookDeliveryWhereInput = { endpoint: { userId } };
    const [groups, rows] = await Promise.all([
      this.prisma.webhookDelivery.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      this.prisma.webhookDelivery.findMany({
        where: {
          ...base,
          status: opts.status,
          ...(opts.q ? { OR: [{ event: { contains: opts.q, mode: 'insensitive' } }, { endpoint: { url: { contains: opts.q, mode: 'insensitive' } } }] } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: opts.limit,
        include: { endpoint: { select: { url: true } } },
      }),
    ]);
    const count = (st: string) => groups.find((g) => g.status === st)?._count._all ?? 0;
    return {
      counts: { delivered: count('DELIVERED'), pending: count('PENDING'), failed: count('FAILED') },
      items: rows.map((d) => ({
        id: d.id,
        event: d.event,
        url: d.endpoint.url,
        status: d.status,
        attempts: d.attempts,
        lastStatusCode: d.lastStatusCode,
        lastError: d.lastError,
        createdAt: d.createdAt,
        deliveredAt: d.deliveredAt,
      })),
    };
  }

  /** Reenvia uma entrega que falhou (reinicia o ciclo de tentativas). */
  async retry(userId: string, deliveryId: string): Promise<{ id: string; status: 'PENDING' }> {
    const res = await this.prisma.webhookDelivery.updateMany({
      where: { id: deliveryId, status: 'FAILED', endpoint: { userId } },
      data: { status: 'PENDING', attempts: 0, nextAttemptAt: new Date(), lastError: null },
    });
    if (res.count === 0) throw new NotFoundException('Entrega não encontrada ou não está com falha');
    return { id: deliveryId, status: 'PENDING' };
  }

  /** Worker: reivindica um lote com SKIP LOCKED (seguro com várias instâncias) e entrega. */
  @Interval(5000)
  async processQueue(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const claimed = await this.prisma.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`UPDATE "WebhookDelivery" SET "nextAttemptAt" = now() + interval '60 seconds'
                   WHERE id IN (SELECT id FROM "WebhookDelivery"
                                WHERE status = 'PENDING' AND "nextAttemptAt" <= now()
                                ORDER BY "nextAttemptAt" LIMIT 20 FOR UPDATE SKIP LOCKED)
                   RETURNING id`,
      );
      await Promise.all(claimed.map((c) => this.deliver(c.id)));
    } catch (e) {
      this.logger.error(`Fila de webhooks: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  private async deliver(id: string): Promise<void> {
    const delivery = await this.prisma.webhookDelivery.findUnique({ where: { id }, include: { endpoint: true } });
    if (!delivery || delivery.status !== 'PENDING') return;
    const { endpoint } = delivery;
    const attempts = delivery.attempts + 1;

    const fail = async (error: string, statusCode?: number, final = false) => {
      const exhausted = final || attempts >= MAX_ATTEMPTS;
      await this.prisma.webhookDelivery.update({
        where: { id },
        data: {
          attempts,
          lastError: error.slice(0, 300),
          lastStatusCode: statusCode,
          status: exhausted ? 'FAILED' : 'PENDING',
          nextAttemptAt: new Date(Date.now() + 1000 * BACKOFF_SECONDS[Math.min(attempts - 1, BACKOFF_SECONDS.length - 1)]),
        },
      });
    };

    if (!endpoint.active) return fail('endpoint_disabled', undefined, true);

    try {
      const url = await assertSafeWebhookUrl(endpoint.url, {
        production: this.env.isProduction,
        allowPrivate: this.env.webhookAllowPrivate,
      });
      const body = JSON.stringify({ id: delivery.id, ...(delivery.payload as object) });
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const secret = decrypt(endpoint.secretEnc, this.env.encryptionKey);
      const signature = hmacSha256Hex(secret, `${timestamp}.${body}`);

      const res = await fetch(url, {
        method: 'POST',
        redirect: 'manual', // não seguir redirecionamentos (SSRF)
        signal: AbortSignal.timeout(5000),
        headers: {
          'content-type': 'application/json',
          'user-agent': 'ZaitPay-Webhooks/1.0',
          'x-zaitpay-event': delivery.event,
          'x-zaitpay-delivery': delivery.id,
          'x-zaitpay-timestamp': timestamp,
          'x-zaitpay-signature': `v1=${signature}`,
        },
        body,
      });
      if (res.status >= 200 && res.status < 300) {
        await this.prisma.webhookDelivery.update({
          where: { id },
          data: { status: 'DELIVERED', attempts, lastStatusCode: res.status, lastError: null, deliveredAt: new Date() },
        });
      } else {
        await fail(`HTTP ${res.status}`, res.status);
      }
    } catch (e) {
      const unsafe = e instanceof UnsafeUrlError;
      await fail(unsafe ? `url_insegura: ${e.message}` : (e as Error).message, undefined, unsafe);
    }
  }
}
