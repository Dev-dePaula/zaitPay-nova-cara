import { Injectable } from '@nestjs/common';
import { buildBrCode } from '../common/brcode';
import { hmacSha256Hex, safeEqual } from '../common/security/crypto';
import { EnvService } from '../config/env';
import { NormalizedPspEvent, PspKeyOwner, PspPaymentResult, PspPort } from './psp.port';

/**
 * PSP simulado para desenvolvimento e homologação. NÃO movimenta dinheiro real.
 * Regras determinísticas para testar fluxos (pelo valor em centavos):
 *   termina em 13 -> falha;  termina em 77 -> fica PENDING e conclui na consulta seguinte;  demais -> conclui.
 */
@Injectable()
export class SandboxPsp implements PspPort {
  readonly name = 'sandbox';
  private readonly pendingPolls = new Map<string, number>();
  private readonly sent = new Map<string, PspPaymentResult>();

  constructor(private readonly envService: EnvService) {}

  async createCharge(input: {
    txid: string;
    amountCents: bigint;
    expiresInSeconds: number;
    description?: string;
  }): Promise<{ brcode: string }> {
    const { env } = this.envService;
    return {
      brcode: buildBrCode({
        key: 'sandbox-00000000-0000-4000-8000-000000000000',
        amountCents: input.amountCents,
        merchantName: env.merchantName,
        merchantCity: env.merchantCity,
        txid: input.txid,
        description: input.description,
      }),
    };
  }

  async registerPixKey(): Promise<void> {
    /* sandbox: nada a registrar */
  }

  async removePixKey(): Promise<void> {
    /* sandbox: nada a remover */
  }

  async resolveKey(key: string): Promise<PspKeyOwner | null> {
    if (key === 'naoexiste@teste.com') return null;
    return { name: 'Recebedor Sandbox', documentMasked: '***.000.000-**', institution: 'Banco Sandbox' };
  }

  async sendPix(input: { endToEndId: string; amountCents: bigint }): Promise<PspPaymentResult> {
    const existing = this.sent.get(input.endToEndId);
    if (existing) return existing; // idempotente
    const tail = Number(input.amountCents % 100n);
    let result: PspPaymentResult;
    if (tail === 13) result = { status: 'FAILED', reason: 'REJEITADO_PELO_SANDBOX' };
    else if (tail === 77) {
      result = { status: 'PENDING' };
      this.pendingPolls.set(input.endToEndId, 0);
    } else result = { status: 'COMPLETED' };
    this.sent.set(input.endToEndId, result);
    return result;
  }

  async getPixPayment(endToEndId: string): Promise<PspPaymentResult> {
    const polls = this.pendingPolls.get(endToEndId);
    if (polls !== undefined) {
      this.pendingPolls.set(endToEndId, polls + 1);
      if (polls + 1 >= 1) {
        this.pendingPolls.delete(endToEndId);
        const done: PspPaymentResult = { status: 'COMPLETED' };
        this.sent.set(endToEndId, done);
        return done;
      }
    }
    return this.sent.get(endToEndId) ?? { status: 'FAILED', reason: 'NAO_ENCONTRADO' };
  }

  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): boolean {
    const given = headers['x-psp-signature'];
    const sig = Array.isArray(given) ? given[0] : given;
    if (!sig) return false;
    const expected = hmacSha256Hex(this.envService.env.pspWebhookSecret, rawBody.toString('utf8'));
    return safeEqual(sig, expected);
  }

  parseWebhook(body: unknown): NormalizedPspEvent[] {
    // O sandbox já usa o formato normalizado.
    const events = Array.isArray(body) ? body : [body];
    return events.filter(
      (e): e is NormalizedPspEvent =>
        !!e && typeof e === 'object' && typeof (e as { eventId?: unknown }).eventId === 'string' && typeof (e as { type?: unknown }).type === 'string',
    );
  }
}
