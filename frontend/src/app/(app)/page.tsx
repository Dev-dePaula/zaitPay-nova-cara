'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Badge, BigMoney, Empty, ErrorBox, SoonBadge } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { usePrefs } from '@/lib/prefs';

interface Account { accountNumber: string; handle: string | null; balanceCents: number }
interface Summary { inflowCents: number; outflowCents: number; resultCents: number }
interface Entry {
  id: string; type: string; status: string; direction: 'DEBIT' | 'CREDIT'; amountCents: number;
  description: string | null; counterparty: { name?: string } | null; createdAt: string;
}

const PERIODS = ['today', 'yesterday', 'month', 'last_month', '30d'] as const;
const SANDBOX = process.env.NEXT_PUBLIC_SANDBOX === 'true';

export default function HomePage() {
  const { t, tr, money, lang } = usePrefs();
  const [account, setAccount] = useState<Account | null>(null);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>('month');
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    try { setHidden(localStorage.getItem('zp_hide_balance') === '1'); } catch { /* sem storage */ }
  }, []);

  const load = useCallback(async () => {
    try {
      const [a, s] = await Promise.all([api<Account>('/accounts/me'), api<{ items: Entry[] }>('/accounts/me/statement?limit=5')]);
      setAccount(a);
      setEntries(s.items);
    } catch (e) { setError(e); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    api<Summary>(`/accounts/me/summary?period=${period}`).then(setSummary).catch(setError);
  }, [period, account?.balanceCents]);

  async function topup() {
    try { await api('/sandbox/topup', { method: 'POST', body: { amountCents: 100_000 } }); await load(); } catch (e) { setError(e); }
  }

  const tiles: Array<[string, string, string]> = [
    ['/pix', 'Pix', '◆'], ['/transferir', t('nav.transfer'), '⇄'], ['/cobrar', t('nav.charge'), '▭'], ['/extrato', t('nav.statement'), '▤'],
  ];
  const quick: Array<[string, string, string]> = [
    [t('quick.credit'), tr('Consulte seu limite', 'Check your limit'), '▣'],
    [t('quick.loans'), tr('Simule agora', 'Simulate now'), '$'],
    [t('quick.invest'), tr('Faça seu dinheiro render', 'Make your money grow'), '↗'],
    [t('quick.consortium'), tr('Planos para seus sonhos', 'Plans for your dreams'), '◎'],
    [t('quick.piggy'), tr('Guarde suas metas', 'Save for your goals'), '◉'],
    [t('quick.sub'), tr('Organize seu dinheiro', 'Organize your money'), '▦'],
  ];

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
      <div className="min-w-0 space-y-5">
        <ErrorBox error={error} />
        <section className="zp-card relative overflow-hidden !p-6">
          <div className="pointer-events-none absolute -right-16 -top-10 h-56 w-56 rotate-12 rounded-[3rem] bg-brand-500/10 blur-sm" aria-hidden="true" />
          <div className="relative flex items-start justify-between">
            <p className="flex items-center gap-2 text-sm text-slate-500">
              {t('home.balance')}
              <button
                aria-label={hidden ? tr('Mostrar valores', 'Show values') : tr('Ocultar valores', 'Hide values')}
                onClick={() => setHidden((h) => { try { localStorage.setItem('zp_hide_balance', h ? '0' : '1'); } catch { /* */ } return !h; })}
              >{hidden ? '🙈' : '👁'}</button>
            </p>
            <Link href="/extrato" aria-label={t('nav.statement')} className="text-slate-400 hover:text-slate-900 dark:hover:text-white">→</Link>
          </div>
          <div className="relative mt-3">{account ? (hidden ? <span className="text-5xl font-bold">R$ ••••</span> : <BigMoney cents={account.balanceCents} className="text-5xl" />) : '…'}</div>
          <div className="relative mt-3 flex flex-wrap items-center gap-2">
            {account?.handle && <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium dark:bg-ink-700">@{account.handle}</span>}
            {account && <span className="text-xs text-slate-500">{tr('Conta', 'Account')} {account.accountNumber}</span>}
            {SANDBOX && <button className="ml-auto zp-btn-ghost !px-3 !py-1.5 text-xs" onClick={topup}>+ R$ 1.000 ({tr('teste', 'test')})</button>}
          </div>
          <div className="relative mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {tiles.map(([href, label, icon]) => (
              <Link key={href} href={href} className="zp-tile"><span className="text-lg text-brand-500" aria-hidden="true">{icon}</span>{label}</Link>
            ))}
          </div>
        </section>

        <section className="zp-card !p-0">
          <h2 className="px-5 pb-3 pt-5 font-semibold">{t('home.latest')}</h2>
          {entries === null ? <Empty>{t('common.loading')}</Empty> : entries.length === 0 ? <Empty>{t('home.empty')}</Empty> : (
            <ul className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-ink-700 dark:border-ink-700">
              {entries.map((e) => (
                <li key={e.id} className="flex items-center gap-3 px-5 py-3.5">
                  <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl text-sm ${e.direction === 'CREDIT' ? 'bg-brand-500/15 text-brand-500' : 'bg-slate-100 text-slate-500 dark:bg-ink-700'}`} aria-hidden="true">{e.direction === 'CREDIT' ? '↓' : '↑'}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{e.counterparty?.name ?? e.description ?? e.type}</p>
                    <p className="truncate text-xs text-slate-500">{e.description ?? e.type} · {formatDateTime(e.createdAt, lang)}</p>
                  </div>
                  <div className="text-right">
                    <p className={`text-sm font-semibold tabular-nums ${e.direction === 'CREDIT' ? 'text-brand-500' : ''}`}>{e.direction === 'CREDIT' ? '+' : '−'}{money(e.amountCents)}</p>
                    {e.status !== 'POSTED' && <Badge status={e.status} />}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <Link href="/extrato" className="block border-t border-slate-100 px-5 py-3.5 text-sm font-medium text-brand-600 hover:underline dark:border-ink-700 dark:text-brand-400">{t('home.seeAll')} →</Link>
        </section>
      </div>

      <div className="min-w-0 space-y-5">
        <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-ink-800 via-ink-700 to-brand-700/60 p-6 text-white">
          <div className="pointer-events-none absolute -right-8 top-4 h-40 w-28 rotate-12 rounded-2xl border border-white/20 bg-white/5" aria-hidden="true" />
          <div className="pointer-events-none absolute -right-2 top-16 h-32 w-48 -rotate-6 rounded-2xl border border-white/20 bg-gradient-to-br from-white/15 to-white/0" aria-hidden="true" />
          <div className="relative max-w-[60%]">
            <h2 className="text-2xl font-bold leading-tight">{tr('Seu dinheiro, do seu jeito', 'Your money, your way')}</h2>
            <p className="mt-2 text-sm text-slate-200">{tr('Pix, cobranças e API em um só lugar.', 'Pix, charges and API in one place.')}</p>
            <Link href="/cobrar" className="zp-btn mt-5 !px-4 !py-2">{tr('Explorar recursos', 'Explore features')} →</Link>
          </div>
        </section>

        <section className="zp-card">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{t('home.summary')}</h2>
            <select className="zp-input !w-auto !rounded-full !py-1.5 text-sm" value={period} onChange={(e) => setPeriod(e.target.value as typeof period)} aria-label={tr('Período', 'Period')}>
              {PERIODS.map((p) => <option key={p} value={p}>{t(`period.${p}` as const)}</option>)}
            </select>
          </div>
          <dl className="grid grid-cols-3 divide-x divide-slate-100 dark:divide-ink-700">
            {([[t('home.in'), summary?.inflowCents, 'text-brand-500'], [t('home.out'), summary?.outflowCents, ''], [t('home.result'), summary?.resultCents, '']] as const).map(([label, v, cls], i) => (
              <div key={label} className={i > 0 ? 'pl-4' : ''}>
                <dt className="text-xs text-slate-500">{label}</dt>
                <dd className={`mt-1 text-lg font-bold tabular-nums ${cls}`}>{v === undefined ? '—' : money(v)}</dd>
              </div>
            ))}
          </dl>
          <Link href="/extrato" className="mt-4 inline-block text-sm font-semibold text-brand-600 hover:underline dark:text-brand-400">{tr('Ver mais', 'See more')} →</Link>
        </section>

        <section className="zp-card">
          <h2 className="mb-3 font-semibold">{t('home.quick')}</h2>
          <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {quick.map(([title, desc, icon]) => (
              <li key={title} className="rounded-xl border border-dashed border-slate-300 p-3 dark:border-ink-600" title={t('nav.soon')}>
                <div className="flex items-center justify-between text-slate-400"><span aria-hidden="true">{icon}</span><SoonBadge /></div>
                <p className="mt-2 text-sm font-semibold text-slate-500 dark:text-slate-300">{title}</p>
                <p className="text-xs text-slate-400">{desc}</p>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
