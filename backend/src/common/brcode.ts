/**
 * Geração de BR Code (Pix copia e cola) conforme o Manual de Padrões para Iniciação do Pix (BCB).
 * Campos EMV-MPM em TLV (id 2 dígitos + tamanho 2 dígitos + valor) com CRC16/CCITT-FALSE no final.
 */

export function crc16(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(id: string, value: string): string {
  if (value.length > 99) throw new Error(`BR Code field ${id} too long`);
  return `${id}${String(value.length).padStart(2, '0')}${value}`;
}

/** Remove acentos e caracteres fora de ASCII imprimível (exigência do padrão). */
function ascii(value: string, max: number): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7E]/g, '')
    .slice(0, max);
}

export interface BrCodeInput {
  /** Chave Pix do recebedor. */
  key: string;
  amountCents?: bigint;
  merchantName: string;
  merchantCity: string;
  /** Identificador da cobrança (até 25 caracteres alfanuméricos). */
  txid?: string;
  description?: string;
}

export function buildBrCode(input: BrCodeInput): string {
  const account =
    tlv('00', 'br.gov.bcb.pix') +
    tlv('01', input.key) +
    (input.description ? tlv('02', ascii(input.description, 40)) : '');

  const txid = input.txid && /^[A-Za-z0-9]{1,25}$/.test(input.txid) ? input.txid : '***';
  if (input.txid && txid === '***') throw new Error('txid must be 1-25 alphanumeric chars');

  let payload =
    tlv('00', '01') +
    tlv('01', input.amountCents !== undefined ? '12' : '11') +
    tlv('26', account) +
    tlv('52', '0000') +
    tlv('53', '986');

  if (input.amountCents !== undefined) {
    const reais = input.amountCents / 100n;
    const cents = (input.amountCents % 100n).toString().padStart(2, '0');
    payload += tlv('54', `${reais}.${cents}`);
  }

  payload +=
    tlv('58', 'BR') +
    tlv('59', ascii(input.merchantName, 25) || 'N') +
    tlv('60', ascii(input.merchantCity, 15) || 'BRASIL') +
    tlv('62', tlv('05', txid)) +
    '6304';

  return payload + crc16(payload);
}
