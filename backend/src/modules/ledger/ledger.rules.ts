/** Regras puras do ledger (sem I/O) para serem testadas isoladamente. */

export type Direction = 'DEBIT' | 'CREDIT';

export interface Leg {
  walletId: string;
  direction: Direction;
  amount: bigint;
}

export class LedgerRuleError extends Error {}

/**
 * Valida um conjunto de lançamentos:
 * - mínimo de 2 pernas, valores positivos;
 * - no máximo uma perna por carteira (o saldo é atualizado uma vez por carteira);
 * - soma de débitos == soma de créditos.
 */
export function assertBalancedLegs(legs: Leg[]): void {
  if (legs.length < 2) throw new LedgerRuleError('A transaction needs at least two legs');
  const seen = new Set<string>();
  let debit = 0n;
  let credit = 0n;
  for (const leg of legs) {
    if (typeof leg.amount !== 'bigint' || leg.amount <= 0n) {
      throw new LedgerRuleError('Leg amount must be a positive bigint');
    }
    if (seen.has(leg.walletId)) throw new LedgerRuleError('Duplicate wallet in legs');
    seen.add(leg.walletId);
    if (leg.direction === 'DEBIT') debit += leg.amount;
    else if (leg.direction === 'CREDIT') credit += leg.amount;
    else throw new LedgerRuleError('Invalid direction');
  }
  if (debit !== credit) throw new LedgerRuleError(`Unbalanced legs: debit ${debit} credit ${credit}`);
}

/** Variação do saldo: crédito soma, débito subtrai. */
export function signedDelta(leg: Leg): bigint {
  return leg.direction === 'CREDIT' ? leg.amount : -leg.amount;
}

/** Ordem determinística de locks para evitar deadlock entre transações concorrentes. */
export function sortLegsForLocking(legs: Leg[]): Leg[] {
  return [...legs].sort((a, b) => (a.walletId < b.walletId ? -1 : a.walletId > b.walletId ? 1 : 0));
}

/** Pernas do estorno: inverte a direção de cada perna. */
export function reverseLegs(legs: Leg[]): Leg[] {
  return legs.map((l) => ({ ...l, direction: l.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT' }));
}
