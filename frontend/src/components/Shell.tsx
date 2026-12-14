'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth';
import type { MsgKey } from '@/lib/i18n';
import { usePrefs } from '@/lib/prefs';
import { Logo, SoonBadge, Spinner } from './ui';

interface NavItem {
  key: MsgKey;
  href?: string; // sem href = módulo da Fase 2 ("Em breve")
  icon: string;
}

const SECTIONS: Array<{ title: MsgKey; items: NavItem[] }> = [
  {
    title: 'nav.section.daily',
    items: [
      { key: 'nav.home', href: '/', icon: '⌂' },
      { key: 'nav.statement', href: '/extrato', icon: '▤' },
      { key: 'nav.pix', href: '/pix', icon: '◆' },
      { key: 'nav.transfer', href: '/transferir', icon: '⇄' },
      { key: 'nav.charge', href: '/cobrar', icon: '▭' },
      { key: 'nav.split', icon: '⑂' },
      { key: 'nav.payroll', icon: '☰' },
      { key: 'nav.crypto', icon: '₿' },
    ],
  },
  {
    title: 'nav.section.dev',
    items: [
      { key: 'nav.apikeys', href: '/chaves-api', icon: '⚿' },
      { key: 'nav.webhooks', href: '/webhooks', icon: '⚡' },
    ],
  },
  {
    title: 'nav.section.credit',
    items: [
      { key: 'nav.creditLimit', icon: '▣' },
      { key: 'nav.loans', icon: '$' },
    ],
  },
];

export function Shell({ children }: { children: ReactNode }) {
  const { status, user, logout } = useAuth();
  const { t, tr, lang, setLang, theme, toggleTheme } = usePrefs();
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (status === 'anon') router.replace('/login');
  }, [status, router]);
  useEffect(() => setMobileOpen(false), [pathname]);

  const sections = useMemo(() => {
    const extra: NavItem[] = [{ key: 'nav.security', href: '/seguranca', icon: '◉' }];
    if (user?.role === 'ADMIN') extra.push({ key: 'nav.admin', href: '/admin', icon: '⚙' });
    return [...SECTIONS, { title: 'nav.security' as MsgKey, items: extra }];
  }, [user?.role]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return sections.flatMap((s) => s.items).filter((i) => i.href && t(i.key).toLowerCase().includes(q));
  }, [query, sections, t]);

  if (status !== 'authed') {
    return (
      <div className="grid min-h-screen place-items-center">
        <Spinner />
      </div>
    );
  }

  const nav = (compact: boolean) => (
    <nav aria-label="Principal" className="flex-1 space-y-5 overflow-y-auto px-3 py-2">
      {sections.map((s) => (
        <div key={s.title + s.items[0].key}>
          {!compact && <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{t(s.title)}</p>}
          <ul className="space-y-0.5">
            {s.items.map((i) => {
              const active = i.href === '/' ? pathname === '/' : !!i.href && pathname.startsWith(i.href);
              const base = 'relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition';
              return (
                <li key={i.key}>
                  {i.href ? (
                    <Link
                      href={i.href}
                      aria-current={active ? 'page' : undefined}
                      title={t(i.key)}
                      className={`${base} ${active ? 'bg-brand-500/15 font-semibold text-brand-700 dark:text-brand-400' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-ink-700'}`}
                    >
                      {active && <span className="absolute -left-3 top-2 h-6 w-1 rounded-r bg-brand-500" aria-hidden="true" />}
                      <span className="w-5 text-center" aria-hidden="true">{i.icon}</span>
                      {!compact && t(i.key)}
                    </Link>
                  ) : (
                    <span aria-disabled="true" title={t('nav.soon')} className={`${base} cursor-not-allowed text-slate-400 dark:text-slate-600`}>
                      <span className="w-5 text-center" aria-hidden="true">{i.icon}</span>
                      {!compact && (
                        <>
                          <span className="flex-1">{t(i.key)}</span>
                          <SoonBadge />
                        </>
                      )}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  const promo = (
    <div className="relative m-3 overflow-hidden rounded-2xl border border-brand-500/30 bg-gradient-to-br from-ink-800 to-brand-700/40 p-4">
      <div className="pointer-events-none absolute -bottom-6 -right-6 h-24 w-24 rounded-full bg-brand-500/30 blur-2xl" aria-hidden="true" />
      <p className="text-sm font-bold leading-snug text-white">{tr('Mais recursos a caminho', 'More features coming')}</p>
      <p className="mt-1 text-xs text-slate-300">{tr('Crédito, investimentos e muito mais para a sua conta.', 'Credit, investments and more for your account.')}</p>
    </div>
  );

  return (
    <div className="flex min-h-screen">
      {/* Sidebar desktop */}
      <aside className={`sticky top-0 hidden h-screen flex-col border-r border-slate-200 bg-white transition-all dark:border-ink-700 dark:bg-ink-850 md:flex ${collapsed ? 'w-[76px]' : 'w-64'}`}>
        <div className="px-5 py-5">{collapsed ? <Logo size={32} compact /> : <Logo />}</div>
        {nav(collapsed)}
        {!collapsed && promo}
        <button onClick={() => setCollapsed((c) => !c)} className="flex items-center gap-2 border-t border-slate-200 px-5 py-4 text-left text-sm text-slate-500 hover:text-slate-900 dark:border-ink-700 dark:hover:text-white">
          <span aria-hidden="true">{collapsed ? '›' : '‹'}</span>
          {!collapsed && t('nav.collapse')}
        </button>
      </aside>

      {/* Sidebar mobile */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <aside className="relative flex h-full w-72 flex-col bg-white dark:bg-ink-850">
            <div className="px-5 py-5"><Logo /></div>
            {nav(false)}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white/80 px-4 py-3 backdrop-blur dark:border-ink-700 dark:bg-ink-900/80 sm:px-6">
          <button className="rounded-lg p-2 md:hidden" aria-label="Menu" onClick={() => setMobileOpen(true)}>☰</button>
          <div className="relative max-w-xl flex-1">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true">⌕</span>
            <input
              className="zp-input !pl-9"
              placeholder={tr('Buscar algo no seu banco…', 'Search your bank…')}
              aria-label={t('top.search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && results[0]?.href) {
                  router.push(results[0].href);
                  setQuery('');
                }
              }}
            />
            {results.length > 0 && (
              <ul className="absolute left-0 right-0 top-full mt-1 rounded-xl border border-slate-200 bg-white p-1 shadow-lg dark:border-ink-600 dark:bg-ink-800">
                {results.map((r) => (
                  <li key={r.key}>
                    <Link href={r.href!} onClick={() => setQuery('')} className="block rounded-lg px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-ink-700">
                      {t(r.key)}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="ml-auto flex items-center gap-3">
            <button className="px-2 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white" onClick={() => setLang(lang === 'pt' ? 'en' : 'pt')} aria-label="Language">
              {lang === 'pt' ? 'PT' : 'EN'}
            </button>
            <button className="rounded-lg px-2 py-1 text-slate-500 hover:text-slate-900 dark:hover:text-white" onClick={toggleTheme} aria-label="Theme">
              {theme === 'dark' ? '☀' : '☾'}
            </button>
            <span className="hidden items-center gap-1.5 rounded-full border border-brand-500/30 bg-brand-500/10 px-3 py-1 text-xs font-semibold text-brand-700 dark:text-brand-400 sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-brand-500" aria-hidden="true" />
              {t('top.account')}
            </span>
            <div className="flex items-center gap-3">
              <div className="hidden text-right leading-tight sm:block">
                <p className="text-sm font-semibold">{user?.name.split(' ')[0]}</p>
                <button className="text-[11px] text-slate-500 hover:underline" onClick={() => logout()}>{tr('Cliente · Sair', 'Customer · Sign out')}</button>
              </div>
              <span className="grid h-10 w-10 place-items-center rounded-full border-2 border-brand-500/60 text-sm font-bold" title={user?.email}>
                {user?.name.slice(0, 2).toUpperCase()}
              </span>
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1200px] flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
