/** Períodos do resumo financeiro. Brasil não tem horário de verão desde 2019: UTC-3 fixo. */

export type Period = 'today' | 'yesterday' | '7d' | '30d' | '90d' | 'month' | 'last_month' | 'all';
export const PERIODS: Period[] = ['today', 'yesterday', '7d', '30d', '90d', 'month', 'last_month', 'all'];

const OFFSET_MS = -3 * 60 * 60 * 1000;

/** Meia-noite local (UTC-3) do dia que contém `nowMs`, como instante UTC. */
function startOfLocalDay(nowMs: number): number {
  const local = new Date(nowMs + OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - OFFSET_MS;
}

function startOfLocalMonth(nowMs: number, monthDelta = 0): number {
  const local = new Date(nowMs + OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + monthDelta, 1) - OFFSET_MS;
}

/** Intervalo [from, to) em instantes UTC. */
export function periodRange(period: Period, nowMs = Date.now()): { from: Date; to: Date } {
  const day = 24 * 60 * 60 * 1000;
  const today = startOfLocalDay(nowMs);
  switch (period) {
    case 'today':
      return { from: new Date(today), to: new Date(today + day) };
    case 'yesterday':
      return { from: new Date(today - day), to: new Date(today) };
    case 'month':
      return { from: new Date(startOfLocalMonth(nowMs)), to: new Date(today + day) };
    case 'last_month':
      return { from: new Date(startOfLocalMonth(nowMs, -1)), to: new Date(startOfLocalMonth(nowMs)) };
    case '7d':
      return { from: new Date(today - 6 * day), to: new Date(today + day) };
    case '30d':
      return { from: new Date(today - 29 * day), to: new Date(today + day) };
    case '90d':
      return { from: new Date(today - 89 * day), to: new Date(today + day) };
    case 'all':
      return { from: new Date(0), to: new Date(today + day) };
  }
}
