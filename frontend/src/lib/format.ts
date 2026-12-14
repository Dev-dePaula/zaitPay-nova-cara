/** Converte o que o usuário digita ("1.234,56", "10", "10,5") em centavos inteiros. null se inválido. */
export function parseMoneyToCents(input: string): number | null {
  const clean = input.trim().replace(/[R$\s]/g, '');
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(clean)) return null;
  const [int, dec = ''] = clean.replace(/\./g, '').split(',');
  const cents = Number(int) * 100 + Number(dec.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

export function formatDateTime(iso: string, lang: 'pt' | 'en'): string {
  return new Date(iso).toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US', { dateStyle: 'short', timeStyle: 'short' });
}

export function onlyDigits(v: string): string {
  return v.replace(/\D+/g, '');
}

export function formatCpf(v: string): string {
  const d = onlyDigits(v).slice(0, 11);
  return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Intervalos em UTC-3 (Brasil, sem horário de verão), espelhando o backend. Retorna ISO ou undefined (= "tudo"). */
export type RangeKey = 'today' | 'yesterday' | '7d' | '30d' | '90d' | 'month' | 'all';
export function localRange(key: RangeKey, now = Date.now()): { from?: string; to?: string } {
  if (key === 'all') return {};
  const OFFSET = -3 * 3600_000;
  const day = 86_400_000;
  const l = new Date(now + OFFSET);
  const today = Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()) - OFFSET;
  const iso = (a: number, b: number) => ({ from: new Date(a).toISOString(), to: new Date(b).toISOString() });
  switch (key) {
    case 'today': return iso(today, today + day);
    case 'yesterday': return iso(today - day, today);
    case '7d': return iso(today - 6 * day, today + day);
    case '30d': return iso(today - 29 * day, today + day);
    case '90d': return iso(today - 89 * day, today + day);
    case 'month': return iso(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), 1) - OFFSET, today + day);
  }
}

/** Valor em centavos -> texto editável (1050 -> "10,50"). */
export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}
