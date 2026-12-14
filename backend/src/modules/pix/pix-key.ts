import { randomInt } from 'node:crypto';

/** Normalização/classificação de chaves Pix e geração de EndToEndId. Funções puras e testáveis. */

export type PixKeyKind = 'CPF' | 'EMAIL' | 'PHONE' | 'EVP';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function classifyPixKey(raw: string): { type: PixKeyKind; value: string } | null {
  const input = raw.trim();
  if (!input) return null;
  if (input.includes('@')) {
    return EMAIL.test(input) && input.length <= 77 ? { type: 'EMAIL', value: input.toLowerCase() } : null;
  }
  if (UUID.test(input)) return { type: 'EVP', value: input.toLowerCase() };
  if (input.startsWith('+')) {
    const d = input.replace(/\D+/g, '');
    return /^55\d{10,11}$/.test(d) ? { type: 'PHONE', value: `+${d}` } : null;
  }
  const digits = input.replace(/\D+/g, '');
  return digits.length === 11 ? { type: 'CPF', value: digits } : null;
}

/** E + ISPB(8) + AAAAMMDDHHmm (UTC) + 11 alfanuméricos = 32 caracteres (padrão do SPI/Pix). */
export function generateEndToEndId(ispb: string, now = new Date()): string {
  if (!/^\d{8}$/.test(ispb)) throw new Error('ISPB must have 8 digits');
  const p = (n: number) => String(n).padStart(2, '0');
  const ts = `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}${p(now.getUTCHours())}${p(now.getUTCMinutes())}`;
  const alnum = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let tail = '';
  for (let i = 0; i < 11; i++) tail += alnum[randomInt(alnum.length)];
  return `E${ispb}${ts}${tail}`;
}
