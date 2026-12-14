import { randomInt } from 'node:crypto';

/** Número da conta: 8 dígitos + dígito verificador (módulo 11, pesos 2..9). Ex.: 48201937-5 */
export function accountDv(base: string): number {
  let sum = 0;
  for (let i = 0; i < base.length; i++) {
    const weight = 2 + ((base.length - 1 - i) % 8);
    sum += Number(base[i]) * weight;
  }
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

export function generateAccountNumber(): string {
  const base = String(randomInt(10_000_000, 100_000_000));
  return `${base}-${accountDv(base)}`;
}

export function isValidAccountNumber(value: string): boolean {
  const m = /^(\d{8})-(\d)$/.exec(value);
  return !!m && accountDv(m[1]) === Number(m[2]);
}
