'use client';

import { useState, type ReactNode } from 'react';
import { ApiError } from '@/lib/api';
import { copyText } from '@/lib/format';
import { usePrefs } from '@/lib/prefs';

export function Logo({ size = 28, compact = false }: { size?: number; compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 font-bold tracking-tight">
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="9" className="fill-brand-500" />
        <path d="M9 10h14l-9.5 12H23" fill="none" stroke="#04130d" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {!compact && <span className="text-lg">ZaitPay</span>}
    </span>
  );
}

export function PageTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-6 flex items-center justify-between gap-3">
      <h1 className="text-2xl font-bold tracking-tight">{children}</h1>
      {right}
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof ApiError ? error.message : error instanceof Error ? error.message : String(error);
  return (
    <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
      {msg}
    </div>
  );
}

export function SuccessBox({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="rounded-xl border border-brand-500/40 bg-brand-500/10 px-4 py-3 text-sm text-brand-700 dark:text-brand-400">
      {children}
    </div>
  );
}

const BADGE: Record<string, string> = {
  PAID: 'bg-brand-500/15 text-brand-700 dark:text-brand-400',
  COMPLETED: 'bg-brand-500/15 text-brand-700 dark:text-brand-400',
  POSTED: 'bg-brand-500/15 text-brand-700 dark:text-brand-400',
  DELIVERED: 'bg-brand-500/15 text-brand-700 dark:text-brand-400',
  ACTIVE: 'bg-brand-500/15 text-brand-700 dark:text-brand-400',
  PENDING: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  EXPIRED: 'bg-slate-500/15 text-slate-600 dark:text-slate-400',
  CANCELED: 'bg-slate-500/15 text-slate-600 dark:text-slate-400',
  REVERSED: 'bg-slate-500/15 text-slate-600 dark:text-slate-400',
  FAILED: 'bg-red-500/15 text-red-700 dark:text-red-400',
  BLOCKED: 'bg-red-500/15 text-red-700 dark:text-red-400',
};

export function Badge({ status, label }: { status: string; label?: string }) {
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[status] ?? BADGE.EXPIRED}`}>{label ?? status}</span>;
}

export function CopyButton({ text, className = 'zp-btn-ghost' }: { text: string; className?: string }) {
  const { t } = usePrefs();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        if (await copyText(text)) {
          setDone(true);
          setTimeout(() => setDone(false), 1800);
        }
      }}
    >
      {done ? t('common.copied') : t('common.copy')}
    </button>
  );
}

/** Caixa para segredos exibidos uma única vez (chave de API, segredo de webhook). */
export function SecretOnce({ title, value }: { title: string; value: string }) {
  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
      <p className="mb-2 text-sm font-medium text-amber-800 dark:text-amber-300">{title}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-lg bg-black/10 px-3 py-2 text-xs dark:bg-black/30">{value}</code>
        <CopyButton text={value} />
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="zp-label">{label}</span>
      {children}
    </label>
  );
}

export function TotpInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = usePrefs();
  return (
    <Field label={t('common.totp')}>
      <input
        className="zp-input tracking-[0.4em]"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
        placeholder="000000"
      />
    </Field>
  );
}

export function Spinner() {
  return <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-label="loading" />;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">{children}</p>;
}

/* ------------------------------------------------------------------ */
/* Componentes de layout no estilo "painel bancário": KPIs, chips, modal, aside */
/* ------------------------------------------------------------------ */

/** "R$" mais leve e o valor em destaque. */
export function BigMoney({ cents, className = 'text-4xl' }: { cents: number; className?: string }) {
  const { lang } = usePrefs();
  const parts = new Intl.NumberFormat(lang === 'pt' ? 'pt-BR' : 'en-US', { style: 'currency', currency: 'BRL' }).formatToParts(cents / 100);
  const symbol = parts.find((p) => p.type === 'currency')?.value ?? 'R$';
  const rest = parts.filter((p) => p.type !== 'currency' && p.type !== 'literal').map((p) => p.value).join('');
  const neg = cents < 0 ? '−' : '';
  return (
    <span className={`font-bold tabular-nums tracking-tight ${className}`}>
      <span className="mr-1.5 font-normal text-slate-400">{symbol}</span>
      {neg}{rest.replace('-', '')}
    </span>
  );
}

export function Kpi({ label, sub, children, tone }: { label: string; sub?: string; children: ReactNode; tone?: 'good' | 'bad' }) {
  return (
    <div className="zp-card !p-4">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      {sub && <p className="text-xs text-slate-400">{sub}</p>}
      <div className={`mt-2 text-2xl ${tone === 'good' ? 'text-brand-500' : tone === 'bad' ? 'text-red-500' : ''}`}>{children}</div>
    </div>
  );
}

export function Chips<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: Array<[T, string]> }) {
  return (
    <div role="group" className="flex flex-wrap gap-1.5">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`rounded-full px-3.5 py-1.5 text-sm transition ${value === v ? 'bg-brand-600 font-semibold text-white' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-ink-700'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: Array<[T, string]> }) {
  return (
    <div role="group" className="inline-flex rounded-xl border border-slate-200 p-0.5 dark:border-ink-600">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`rounded-lg px-3.5 py-1.5 text-sm transition ${value === v ? 'bg-slate-900 font-semibold text-white dark:bg-white dark:text-ink-900' : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Cartão de apresentação da tela (coluna da direita). */
export function AsideIntro({ icon, title, text }: { icon: string; title: string; text: string }) {
  return (
    <section className="zp-card relative overflow-hidden !p-6">
      <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-brand-500/10 blur-2xl" aria-hidden="true" />
      <span className="mb-8 grid h-11 w-11 place-items-center rounded-xl bg-brand-500/15 text-lg text-brand-500" aria-hidden="true">{icon}</span>
      <h2 className="text-xl font-bold leading-tight">{title}</h2>
      <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{text}</p>
    </section>
  );
}

export function AsideSteps({ title, steps }: { title: string; steps: Array<[string, string]> }) {
  return (
    <section className="zp-card">
      <h2 className="mb-4 font-semibold">{title}</h2>
      <ol className="space-y-4">
        {steps.map(([head, body], i) => (
          <li key={head} className="flex gap-3">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-brand-600 dark:bg-ink-700 dark:text-brand-400">{i + 1}</span>
            <div>
              <p className="text-sm font-semibold">{head}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">{body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Duas colunas: conteúdo + aside (some abaixo em telas pequenas). */
export function TwoCol({ children, aside }: { children: ReactNode; aside: ReactNode }) {
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-5">{children}</div>
      <div className="space-y-5 self-start">{aside}</div>
    </div>
  );
}

export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4" role="dialog" aria-modal="true" aria-label={title} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="zp-card relative w-full max-w-md space-y-4 !p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{title}</h2>
          <button className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-ink-700" onClick={onClose} aria-label="Fechar">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Campo de valor grande: "R$ 0,00". */
export function MoneyField({ value, onChange, label, autoFocus }: { value: string; onChange: (v: string) => void; label: string; autoFocus?: boolean }) {
  return (
    <Field label={label}>
      <div className="flex items-center rounded-xl border border-slate-300 bg-white px-4 py-3 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/30 dark:border-ink-600 dark:bg-ink-800">
        <span className="mr-2 text-slate-400">R$</span>
        <input
          className="w-full bg-transparent text-xl font-semibold tabular-nums outline-none placeholder:text-slate-500"
          inputMode="decimal"
          placeholder="0,00"
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ''))}
        />
      </div>
    </Field>
  );
}

export function SoonBadge() {
  const { t } = usePrefs();
  return <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-ink-700">{t('nav.soon')}</span>;
}
