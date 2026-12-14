/** Leitura de BR Code (Pix copia e cola): valida o CRC16 e extrai chave, valor e recebedor. */

export interface ParsedBrCode {
  key: string;
  amountCents?: number;
  merchantName?: string;
  txid?: string;
}

function crc16(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(data: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < data.length) {
    const id = data.slice(i, i + 2);
    const len = Number(data.slice(i + 2, i + 4));
    if (!/^\d{2}$/.test(id) || !Number.isInteger(len) || i + 4 + len > data.length) return null;
    out[id] = data.slice(i + 4, i + 4 + len);
    i += 4 + len;
  }
  return out;
}

/** Retorna null se não for um BR Code Pix válido (formato, CRC ou campos obrigatórios). */
export function parseBrCode(raw: string): ParsedBrCode | null {
  const code = raw.trim();
  if (code.length < 30 || !code.startsWith('000201')) return null;
  const body = code.slice(0, -4);
  if (!body.endsWith('6304') || crc16(body) !== code.slice(-4).toUpperCase()) return null;
  const root = tlv(code.slice(0, -8));
  if (!root || root['53'] !== '986' || !root['26']) return null;
  const account = tlv(root['26']);
  if (!account || account['00']?.toLowerCase() !== 'br.gov.bcb.pix') return null;
  const key = account['01'];
  if (!key) return null; // cobranças dinâmicas (URL no campo 25) não são suportadas aqui
  let amountCents: number | undefined;
  if (root['54']) {
    if (!/^\d+(\.\d{1,2})?$/.test(root['54'])) return null;
    amountCents = Math.round(Number(root['54']) * 100);
  }
  const extra = root['62'] ? tlv(root['62']) : null;
  const txid = extra?.['05'];
  return { key, amountCents, merchantName: root['59'], txid: txid && txid !== '***' ? txid : undefined };
}
