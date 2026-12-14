/** Dinheiro: sempre centavos inteiros (bigint). Nunca float. */

export const MAX_AMOUNT_CENTS = 1_000_000_000n; // R$ 10.000.000,00 por operação (limite de segurança)

export function toCents(value: number | string | bigint): bigint {
  let v: bigint;
  if (typeof value === 'bigint') v = value;
  else if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new RangeError('amount must be a safe integer (cents)');
    v = BigInt(value);
  } else {
    if (!/^\d+$/.test(value)) throw new RangeError('amount must be integer cents');
    v = BigInt(value);
  }
  if (v <= 0n) throw new RangeError('amount must be positive');
  if (v > MAX_AMOUNT_CENTS) throw new RangeError('amount above limit');
  return v;
}

export function formatBRL(cents: bigint): string {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const reais = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}R$ ${reais},${(abs % 100n).toString().padStart(2, '0')}`;
}

/** BigInt -> Number para JSON (valores abaixo de 2^53 centavos). */
export function centsToNumber(cents: bigint): number {
  if (cents > BigInt(Number.MAX_SAFE_INTEGER) || cents < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError('amount exceeds safe integer range');
  }
  return Number(cents);
}
