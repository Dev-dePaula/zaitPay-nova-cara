import { randomInt } from 'node:crypto';

/** Apelido (@usuario): 3-20 caracteres, minúsculas, números e _ . Usado para transferências entre contas. */
export const HANDLE_REGEX = /^[a-z0-9_]{3,20}$/;

export function isValidHandle(value: string): boolean {
  return HANDLE_REGEX.test(value);
}

const RESERVED = new Set(['admin', 'zaitpay', 'suporte', 'support', 'root', 'api', 'sistema', 'system']);

export function isReservedHandle(value: string): boolean {
  return RESERVED.has(value);
}

/** Gera um apelido a partir do nome: "João da Silva" -> "joao_silva" (+ sufixo numérico opcional). */
export function suggestHandle(name: string, withSuffix = false): string {
  const parts = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((p) => p && !['da', 'de', 'do', 'das', 'dos', 'e'].includes(p));
  let base = parts.length > 1 ? `${parts[0]}_${parts[parts.length - 1]}` : (parts[0] ?? 'conta');
  base = base.slice(0, withSuffix ? 15 : 20).padEnd(3, '0');
  if (withSuffix) base += String(randomInt(1000, 10000));
  return isReservedHandle(base) ? `${base}${randomInt(100, 1000)}` : base;
}
