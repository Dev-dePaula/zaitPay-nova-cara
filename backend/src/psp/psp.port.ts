/**
 * Porta (hexagonal) para o parceiro de pagamentos (PSP/IP autorizada pelo Banco Central).
 * Todo contato com Pix externo passa por aqui. Trocar de parceiro = novo adapter, sem tocar no domínio.
 */

export type PspPaymentStatus = 'COMPLETED' | 'PENDING' | 'FAILED';

export interface PspPaymentResult {
  status: PspPaymentStatus;
  reason?: string;
}

export interface PspKeyOwner {
  name: string;
  documentMasked: string;
  institution: string;
}

/** Eventos já normalizados pelo adapter (o domínio não conhece o formato do PSP). */
export type NormalizedPspEvent =
  | {
      eventId: string;
      type: 'pix.received';
      data: {
        endToEndId: string;
        amountCents: string;
        txid?: string;
        key?: string;
        payerName?: string;
        payerDocumentMasked?: string;
      };
    }
  | { eventId: string; type: 'pix.sent.completed'; data: { endToEndId: string } }
  | { eventId: string; type: 'pix.sent.failed'; data: { endToEndId: string; reason?: string } };

export interface PspPort {
  readonly name: string;

  createCharge(input: {
    txid: string;
    amountCents: bigint;
    expiresInSeconds: number;
    description?: string;
  }): Promise<{ brcode: string }>;

  registerPixKey(input: {
    key: string;
    type: 'CPF' | 'EMAIL' | 'PHONE' | 'EVP';
    accountNumber: string;
    holderName: string;
    holderDocument: string;
  }): Promise<void>;
  removePixKey(key: string): Promise<void>;
  resolveKey(key: string): Promise<PspKeyOwner | null>;

  /** `endToEndId` também serve de chave de idempotência junto ao PSP. */
  sendPix(input: {
    endToEndId: string;
    key: string;
    amountCents: bigint;
    description?: string;
  }): Promise<PspPaymentResult>;
  getPixPayment(endToEndId: string): Promise<PspPaymentResult>;

  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): boolean;
  parseWebhook(body: unknown): NormalizedPspEvent[];
}

export const PSP = Symbol('PSP');
