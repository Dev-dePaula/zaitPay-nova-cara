'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Chips, Empty, ErrorBox, Kpi, PageTitle, Segmented } from '@/components/ui';
import { api, download } from '@/lib/api';
import { formatDateTime, localRange, type RangeKey } from '@/lib/format';
import { usePrefs } from '@/lib/prefs';

interface Entry {
  id: string; type: string; status: string; direction: 'DEBIT' | 'CREDIT'; amountCents: number; balanceAfterCents: number;
  description: string | null; counterparty: { name?: string } | null; createdAt: string;
}
interface Page { items: Entry[]; nextCursor: string | null }
interface Summary { inflowCents: number; outflowCents: number; resultCents: number; inflowCount: number; averageInflowCents: number }
type Chip = RangeKey | 'custom';

export default function StatementPage() {
  const { t, tr, money, lang } = usePrefs();
  const [chip, setChip] = useState<Chip>('30d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [direction, setDirection] = useState<'' | 'CREDIT' | 'DEBIT'>('');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<Entry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const range = useMemo(() => {
    if (chip === 'custom') {
      return {
        from: from ? new Date(`${from}T00:00:00-03:00`).toISOString() : undefined,
        to: to ? new Date(`${to}T23:59:59.999-03:00`).toISOString() : undefined,
      };
    }
    return localRange(chip);
  }, [chip, from, to]);

  const qs = useCallback((cur?: string | null) => {
    const p = new URLSearchParams({ limit: '50' });
    if (direction) p.set('direction', direction);
    if (range.from) p.set('from', range.from);
    if (range.to) p.set('to', range.to);
    if (cur) p.set('cursor', cur);
    return p;
  }, [direction, range]);

  const load = useCallback(async (reset: boolean, cur?: string | null) => {
    setLoading(true); setError(null);
    try {
      const page = await api<Page>(`/accounts/me/statement?${qs(reset ? null : cur)}`);
      setItems((c) => (reset ? page.items : [...c, ...page.items]));
      setCursor(page.nextCursor);
    } catch (e) { setError(e); } finally { setLoading(false); }
  }, [qs]);

  useEffect(() => { void load(true); }, [load]);

  useEffect(() => {
    const p = new URLSearchParams();
    // O resumo exige from+to juntos; "Tudo" usa a época como início.
    p.set('from', range.from ?? new Date(0).toISOString());
    p.set('to', range.to ?? new Date(Date.now() + 60_000).toISOString());
    api<Summary>(`/accounts/me/summary?${p}`).then(setSummary).catch(setError);
  }, [range]);

  useEffect(() => { api<{ balanceCents: number }>('/accounts/me').then((a) => setBalance(a.balanceCents)).catch(() => undefined); }, []);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((e) => `${e.counterparty?.name ?? ''} ${e.description ?? ''} ${e.type}`.toLowerCase().includes(q));
  }, [items, search]);

  async function csv() {
    try {
      const p = new URLSearchParams();
      if (range.from) p.set('from', range.from);
      if (range.to) p.set('to', range.to);
      await download(`/accounts/me/statement.csv?${p}`, 'extrato-zaitpay.csv');
    } catch (e) { setError(e); }
  }

  const chips: Array<[Chip, string]> = [
    ['today', t('period.today')], ['yesterday', t('period.yesterday')], ['7d', tr('7 dias', '7 days')], ['30d', t('period.30d')],
    ['90d', tr('90 dias', '90 days')], ['month', t('period.month')], ['all', tr('Tudo', 'All')], ['custom', tr('Escolher', 'Pick dates')],
  ];

  return (
    <>
      <PageTitle>{t('statement.title')}</PageTitle>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 print:grid-cols-4">
        <Kpi label={tr('Saldo disponível', 'Available balance')}>{balance === null ? '…' : <span className="font-bold tabular-nums">{money(balance)}</span>}</Kpi>
        <Kpi label={t('home.in')} tone="good">{summary ? <span className="font-bold tabular-nums">{money(summary.inflowCents)}</span> : '…'}</Kpi>
        <Kpi label={t('home.out')}>{summary ? <span className="font-bold tabular-nums">{money(summary.outflowCents)}</span> : '…'}</Kpi>
        <Kpi label={tr('Ticket médio', 'Average ticket')} sub={tr('das entradas', 'of inflows')}>{summary ? <span className="font-bold tabular-nums">{money(summary.averageInflowCents)}</span> : '…'}</Kpi>
      </div>

      <section className="zp-card space-y-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Chips value={chip} onChange={setChip} options={chips} />
          <div className="flex gap-2">
            <button className="zp-btn-ghost !py-2" onClick={csv}>{t('common.csv')}</button>
            <button className="zp-btn-ghost !py-2" onClick={() => window.print()}>PDF</button>
          </div>
        </div>
        {chip === 'custom' && (
          <div className="flex flex-wrap gap-3">
            <label><span className="zp-label">{tr('De', 'From')}</span><input type="date" className="zp-input" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label><span className="zp-label">{tr('Até', 'To')}</span><input type="date" className="zp-input" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          </div>
        )}
      </section>

      <section className="zp-card !p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div>
            <h2 className="font-semibold">{tr('Movimentações', 'Transactions')}</h2>
            <p className="text-xs text-slate-500">{shown.length ? `1–${shown.length} ${tr('de', 'of')} ${shown.length}${cursor ? '+' : ''}` : '—'}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3 print:hidden">
            <Segmented value={direction} onChange={setDirection} options={[['', t('statement.all')], ['CREDIT', t('statement.credit')], ['DEBIT', t('statement.debit')]]} />
            <input className="zp-input !w-52" type="search" placeholder={tr('Buscar…', 'Search…')} aria-label={tr('Buscar movimentações', 'Search transactions')} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>
        <div className="px-5"><ErrorBox error={error} /></div>
        {shown.length === 0 && !loading ? <Empty>{t('common.noData')}</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-y border-slate-100 text-xs uppercase text-slate-500 dark:border-ink-700">
                <tr><th className="px-5 py-2">{tr('Data', 'Date')}</th><th className="pr-3">{tr('Descrição', 'Description')}</th><th className="pr-3">Status</th><th className="pr-3 text-right">{tr('Valor', 'Amount')}</th><th className="px-5 text-right">{tr('Saldo', 'Balance')}</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-ink-700">
                {shown.map((e) => (
                  <tr key={e.id}>
                    <td className="whitespace-nowrap px-5 py-3 text-slate-500">{formatDateTime(e.createdAt, lang)}</td>
                    <td className="pr-3"><p className="font-medium">{e.counterparty?.name ?? e.type}</p><p className="text-xs text-slate-500">{e.description ?? e.type}</p></td>
                    <td className="pr-3"><Badge status={e.status} /></td>
                    <td className={`whitespace-nowrap pr-3 text-right font-semibold tabular-nums ${e.direction === 'CREDIT' ? 'text-brand-600 dark:text-brand-400' : ''}`}>{e.direction === 'CREDIT' ? '+' : '−'}{money(e.amountCents)}</td>
                    <td className="whitespace-nowrap px-5 text-right tabular-nums text-slate-500">{money(e.balanceAfterCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {cursor && <div className="p-5 print:hidden"><button className="zp-btn-ghost" disabled={loading} onClick={() => load(false, cursor)}>{t('common.loadMore')}</button></div>}
      </section>
    </>
  );
}
