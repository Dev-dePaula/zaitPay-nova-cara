'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { SendFlow } from '@/components/SendFlow';
import { AsideIntro, AsideSteps, Badge, BigMoney, CopyButton, Empty, ErrorBox, Field, SuccessBox, TwoCol } from '@/components/ui';
import { api } from '@/lib/api';
import { parseBrCode } from '@/lib/brcode';
import { formatDateTime } from '@/lib/format';
import { usePrefs } from '@/lib/prefs';

type View = 'home' | 'send' | 'paste' | 'receive' | 'limits';
interface Account { balanceCents: number; dailyOutLimitCents: number; usedTodayCents: number }
interface PixKey { id: string; type: 'CPF' | 'EMAIL' | 'PHONE' | 'EVP'; value: string }
interface Payment { id: string; endToEndId: string; status: string; amountCents: number; key: string; recipientName: string | null; createdAt: string; failureReason: string | null }

export default function PixPage() {
  const { tr, lang } = usePrefs();
  const [view, setView] = useState<View>('home');
  const [account, setAccount] = useState<Account | null>(null);
  const [hidden, setHidden] = useState(false);
  const [prefill, setPrefill] = useState<{ recipient?: string; amountCents?: number }>({});
  const refresh = useCallback(() => api<Account>('/accounts/me').then(setAccount).catch(() => undefined), []);
  useEffect(() => { void refresh(); }, [refresh]);

  const tiles: Array<[View, string, string]> = [
    ['send', tr('Enviar Pix', 'Send Pix'), '⇄'],
    ['paste', tr('Pagar copia e cola', 'Pay with copy & paste'), '▦'],
    ['receive', tr('Receber Pix', 'Receive Pix'), '▭'],
    ['limits', tr('Limites', 'Limits'), '☀'],
  ];

  return (
    <>
      <h1 className="sr-only">Pix</h1>
      <TwoCol
        aside={
          <>
            <AsideIntro icon="◆" title={tr('Seu dinheiro em movimento', 'Your money on the move')} text={tr('Consulte as opções de envio e recebimento da sua conta.', "See your account's sending and receiving options.")} />
            <AsideSteps
              title={tr('Bom saber', 'Good to know')}
              steps={[
                [tr('Confira a disponibilidade', 'Check availability'), tr('Pix para outros bancos depende do parceiro de pagamentos.', 'Pix to other banks depends on the payment partner.')],
                [tr('Proteja a conta', 'Protect your account'), tr('Envios exigem 2FA ativo e um código novo a cada operação.', 'Sending requires 2FA and a fresh code for each operation.')],
                [tr('Entre contas ZaitPay', 'Between ZaitPay accounts'), tr('Use a chave da pessoa: cai na hora e sem tarifa.', "Use the person's key: instant and free.")],
              ]}
            />
          </>
        }
      >
        <section className="zp-card relative overflow-hidden !p-6">
          <div className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-brand-500/10 blur-3xl" aria-hidden="true" />
          <p className="flex items-center gap-2 text-sm text-slate-500">
            {tr('Saldo disponível', 'Available balance')}
            <button aria-label={hidden ? tr('Mostrar valores', 'Show values') : tr('Ocultar valores', 'Hide values')} onClick={() => setHidden((h) => !h)}>{hidden ? '🙈' : '👁'}</button>
          </p>
          <div className="mt-2">{account ? (hidden ? <span className="text-4xl font-bold">R$ ••••</span> : <BigMoney cents={account.balanceCents} />) : '…'}</div>
        </section>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {tiles.map(([v, label, icon]) => (
            <button key={v} className={`zp-tile ${view === v ? '!border-brand-500 !bg-brand-500/10' : ''}`} onClick={() => { if (v === 'send') setPrefill({}); setView(view === v ? 'home' : v); }} aria-pressed={view === v}>
              <span className="text-lg text-brand-500" aria-hidden="true">{icon}</span>{label}
            </button>
          ))}
        </div>

        {view === 'send' && (
          <section className="zp-card"><SendFlow kind="pix" balanceCents={account?.balanceCents} prefill={prefill} onDone={refresh} /></section>
        )}
        {view === 'paste' && (
          <Paste onParsed={(p) => { setPrefill(p); setView('send'); }} />
        )}
        {view === 'receive' && <Receive />}
        {view === 'limits' && account && <Limits account={account} />}
        {view === 'home' && (
          <>
            <section className="zp-card">
              <h2 className="font-semibold">{tr('Entre contas da plataforma', 'Between platform accounts')}</h2>
              <p className="mb-4 text-sm text-slate-500">{tr('Cai na hora, sem tarifa e sem esperar compensação', 'Instant, free and no clearing wait')}</p>
              <Link href="/transferir" className="zp-btn w-full !bg-brand-500/15 !text-brand-700 hover:!bg-brand-500/25 dark:!text-brand-400">{tr('Transferir agora', 'Transfer now')}</Link>
            </section>
            <Keys />
            <History lang={lang} />
          </>
        )}
      </TwoCol>
    </>
  );
}

function Paste({ onParsed }: { onParsed: (p: { recipient?: string; amountCents?: number }) => void }) {
  const { tr } = usePrefs();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  function go() {
    const p = parseBrCode(code);
    if (!p) { setError(tr('Código Pix inválido ou incompleto. Cole o "copia e cola" inteiro.', 'Invalid or incomplete Pix code. Paste the whole "copy & paste" string.')); return; }
    setError(null);
    onParsed({ recipient: p.key, amountCents: p.amountCents });
  }
  return (
    <section className="zp-card space-y-4">
      <Field label={tr('Pix copia e cola', 'Pix copy & paste')}>
        <textarea className="zp-input min-h-28 font-mono text-xs" value={code} onChange={(e) => setCode(e.target.value)} placeholder="00020126…" />
      </Field>
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      <button className="zp-btn w-full" onClick={go} disabled={!code.trim()}>{tr('Continuar', 'Continue')}</button>
    </section>
  );
}

function Receive() {
  const { tr } = usePrefs();
  return (
    <section className="zp-card space-y-3">
      <h2 className="font-semibold">{tr('Receber Pix', 'Receive Pix')}</h2>
      <p className="text-sm text-slate-500">{tr('Compartilhe uma das suas chaves (abaixo) ou crie uma cobrança com valor e QR Code.', 'Share one of your keys (below) or create a charge with amount and QR Code.')}</p>
      <Link href="/cobrar" className="zp-btn">{tr('Criar cobrança', 'Create charge')}</Link>
      <Keys />
    </section>
  );
}

function Limits({ account }: { account: Account }) {
  const { tr, money } = usePrefs();
  const pct = Math.min(100, Math.round((account.usedTodayCents / Math.max(1, account.dailyOutLimitCents)) * 100));
  return (
    <section className="zp-card space-y-4">
      <h2 className="font-semibold">{tr('Limite diário de saídas', 'Daily outgoing limit')}</h2>
      <div className="h-2.5 overflow-hidden rounded-full bg-slate-200 dark:bg-ink-700" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full ${pct > 85 ? 'bg-amber-500' : 'bg-brand-500'}`} style={{ width: `${pct}%` }} />
      </div>
      <dl className="grid grid-cols-3 gap-3 text-sm">
        <div><dt className="text-xs text-slate-500">{tr('Usado hoje', 'Used today')}</dt><dd className="font-semibold tabular-nums">{money(account.usedTodayCents)}</dd></div>
        <div><dt className="text-xs text-slate-500">{tr('Disponível', 'Available')}</dt><dd className="font-semibold tabular-nums">{money(Math.max(0, account.dailyOutLimitCents - account.usedTodayCents))}</dd></div>
        <div><dt className="text-xs text-slate-500">{tr('Limite', 'Limit')}</dt><dd className="font-semibold tabular-nums">{money(account.dailyOutLimitCents)}</dd></div>
      </dl>
      <p className="text-xs text-slate-500">{tr('O limite considera Pix e transferências enviadas, e zera à meia-noite (horário de Brasília).', 'The limit counts Pix and transfers sent, and resets at midnight (Brasília time).')}</p>
    </section>
  );
}

function Keys() {
  const { t, tr } = usePrefs();
  const [keys, setKeys] = useState<PixKey[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [ok, setOk] = useState<string | null>(null);
  const load = useCallback(() => api<PixKey[]>('/pix/keys').then(setKeys).catch(setError), []);
  useEffect(() => { void load(); }, [load]);

  async function add(type: PixKey['type']) {
    setError(null); setOk(null);
    try { await api('/pix/keys', { method: 'POST', body: { type } }); setOk(tr('Chave registrada.', 'Key registered.')); await load(); } catch (e) { setError(e); }
  }
  async function remove(id: string) {
    setError(null); setOk(null);
    try { await api(`/pix/keys/${id}`, { method: 'DELETE' }); await load(); } catch (e) { setError(e); }
  }
  const label: Record<PixKey['type'], string> = { CPF: 'CPF', EMAIL: 'E-mail', PHONE: tr('Celular', 'Mobile'), EVP: tr('Aleatória', 'Random') };

  return (
    <section className="zp-card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t('pix.keys')}</h2>
        <div className="flex flex-wrap gap-1.5">
          {(['CPF', 'EMAIL', 'PHONE', 'EVP'] as const).map((k) => (
            <button key={k} className="zp-btn-ghost !px-3 !py-1.5 text-xs" onClick={() => add(k)} disabled={!!keys?.some((x) => x.type === k && k !== 'EVP')}>+ {label[k]}</button>
          ))}
        </div>
      </div>
      {ok && <SuccessBox>{ok}</SuccessBox>}
      <ErrorBox error={error} />
      {keys === null ? <Empty>{t('common.loading')}</Empty> : keys.length === 0 ? <Empty>{tr('Você ainda não tem chaves Pix.', 'You have no Pix keys yet.')}</Empty> : (
        <ul className="divide-y divide-slate-100 dark:divide-ink-700">
          {keys.map((k) => (
            <li key={k.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0"><Badge status="ACTIVE" label={label[k.type]} /> <code className="ml-2 break-all text-sm">{k.value}</code></div>
              <div className="flex gap-2"><CopyButton text={k.value} className="zp-btn-ghost !px-3 !py-1.5 text-xs" /><button className="zp-btn-danger" onClick={() => remove(k.id)}>{t('common.delete')}</button></div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function History({ lang }: { lang: 'pt' | 'en' }) {
  const { t, tr, money } = usePrefs();
  const [rows, setRows] = useState<Payment[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => { api<Payment[]>('/pix/payments').then(setRows).catch(setError); }, []);
  return (
    <section className="zp-card">
      <h2 className="mb-3 font-semibold">{tr('Pix enviados a outros bancos', 'Pix sent to other banks')}</h2>
      <ErrorBox error={error} />
      {rows === null ? <Empty>{t('common.loading')}</Empty> : rows.length === 0 ? <Empty>{t('common.noData')}</Empty> : (
        <ul className="divide-y divide-slate-100 dark:divide-ink-700">
          {rows.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0"><p className="text-sm font-medium">{p.recipientName ?? p.key}</p><p className="truncate text-xs text-slate-500">{formatDateTime(p.createdAt, lang)} · {p.endToEndId}</p>{p.failureReason && <p className="text-xs text-red-500">{p.failureReason}</p>}</div>
              <div className="text-right"><p className="font-semibold tabular-nums">−{money(p.amountCents)}</p><Badge status={p.status} /></div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
