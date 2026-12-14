'use client';

import { QRCodeSVG } from 'qrcode.react';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { AsideIntro, AsideSteps, Badge, BigMoney, CopyButton, Empty, ErrorBox, Field, Kpi, Modal, MoneyField, PageTitle, Segmented, Spinner, TwoCol } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime, parseMoneyToCents } from '@/lib/format';
import { usePrefs } from '@/lib/prefs';

interface Charge {
  id: string; amountCents: number; description: string | null; status: 'PENDING' | 'PAID' | 'EXPIRED' | 'CANCELED';
  brcode: string; expiresAt: string; paidAt: string | null; payerName: string | null; externalRef: string | null; createdAt: string;
}
const SANDBOX = process.env.NEXT_PUBLIC_SANDBOX === 'true';

export default function ChargePage() {
  const { t, tr, money, lang } = usePrefs();
  const [items, setItems] = useState<Charge[] | null>(null);
  const [tab, setTab] = useState<'links' | 'received'>('links');
  const [qr, setQr] = useState<string | null>(null);
  const [modal, setModal] = useState(false);
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [minutes, setMinutes] = useState('60');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(() => api<{ items: Charge[] }>('/charges?limit=100').then((r) => setItems(r.items)).catch(setError), []);
  useEffect(() => { void load(); }, [load]);

  const stats = useMemo(() => {
    const list = items ?? [];
    return {
      received: list.filter((c) => c.status === 'PAID').reduce((s, c) => s + c.amountCents, 0),
      active: list.filter((c) => c.status === 'PENDING').length,
    };
  }, [items]);
  const shown = (items ?? []).filter((c) => (tab === 'received' ? c.status === 'PAID' : c.status !== 'PAID'));

  async function create(e: FormEvent) {
    e.preventDefault();
    const cents = parseMoneyToCents(amount);
    if (!cents) { setError(new Error(tr('Informe um valor válido, ex.: 10,50', 'Enter a valid amount, e.g. 10,50'))); return; }
    setBusy(true); setError(null);
    try {
      const c = await api<Charge>('/charges', { method: 'POST', body: { amountCents: cents, description: description || undefined, expiresInMinutes: Number(minutes) || 60, externalRef: reference || undefined } });
      setAmount(''); setDescription(''); setReference(''); setModal(false); setTab('links'); setQr(c.id);
      await load();
    } catch (err) { setError(err); } finally { setBusy(false); }
  }
  async function act(path: string) {
    setError(null);
    try { await api(path, { method: 'POST' }); await load(); } catch (e) { setError(e); }
  }

  return (
    <>
      <PageTitle right={<button className="zp-btn" onClick={() => { setError(null); setModal(true); }}>+ {t('charge.new')}</button>}>{t('charge.title')}</PageTitle>
      <TwoCol
        aside={
          <>
            <AsideIntro icon="▭" title={tr('Receba por Pix em segundos', 'Get paid by Pix in seconds')} text={tr('Crie uma cobrança com valor, copie o código ou mostre o QR Code. Quando o Pix cair, ela é baixada sozinha.', 'Create a charge with an amount, copy the code or show the QR Code. When the Pix lands it is settled automatically.')} />
            <AsideSteps title={tr('Como funciona', 'How it works')} steps={[
              [tr('Crie a cobrança', 'Create the charge'), tr('Informe valor, descrição e validade.', 'Set amount, description and validity.')],
              [tr('Compartilhe', 'Share it'), tr('Envie o copia e cola ou o QR Code.', 'Send the copy & paste code or the QR Code.')],
              [tr('Receba', 'Get paid'), tr('O saldo é creditado e o webhook avisa o seu sistema.', 'Your balance is credited and the webhook notifies your system.')],
            ]} />
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Kpi label={tr('Recebido', 'Received')} tone="good"><BigMoney cents={stats.received} className="text-2xl" /></Kpi>
          <Kpi label={tr('Cobranças ativas', 'Active charges')}><span className="font-bold tabular-nums">{stats.active}</span></Kpi>
        </div>
        <ErrorBox error={error} />
        <Segmented value={tab} onChange={setTab} options={[['links', tr('Minhas cobranças', 'My charges')], ['received', tr('Recebimentos', 'Payments received')]]} />

        {items === null ? <Empty>{t('common.loading')}</Empty> : shown.length === 0 ? (
          <section className="zp-card"><Empty>{tab === 'links' ? tr('Nenhuma cobrança ainda. Crie a primeira!', 'No charges yet. Create the first one!') : tr('Nenhum recebimento ainda', 'No payments yet')}</Empty></section>
        ) : shown.map((c) => (
          <article key={c.id} className="zp-card space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-semibold">{c.description ?? tr('Cobrança', 'Charge')}{c.externalRef ? ` · ${c.externalRef}` : ''}</p>
                <p className="text-xs text-slate-500">{formatDateTime(c.createdAt, lang)}{c.payerName ? ` · ${tr('pago por', 'paid by')} ${c.payerName}` : c.status === 'PENDING' ? ` · ${tr('expira', 'expires')} ${formatDateTime(c.expiresAt, lang)}` : ''}</p>
              </div>
              <div className="text-right"><p className="text-lg font-bold tabular-nums">{money(c.amountCents)}</p><Badge status={c.status} /></div>
            </div>
            {c.status === 'PENDING' && (
              <>
                <div className="flex flex-wrap gap-2">
                  <CopyButton text={c.brcode} className="zp-btn-ghost !py-2" />
                  <button className="zp-btn-ghost !py-2" aria-expanded={qr === c.id} onClick={() => setQr(qr === c.id ? null : c.id)}>QR Code</button>
                  <button className="zp-btn-danger" onClick={() => act(`/charges/${c.id}/cancel`)}>{t('common.cancel')}</button>
                  {SANDBOX && <button className="zp-btn-ghost !py-2" onClick={() => act(`/sandbox/charges/${c.id}/simulate-payment`)}>{tr('Simular pagamento (teste)', 'Simulate payment (test)')}</button>}
                </div>
                {qr === c.id && (
                  <div className="grid gap-4 rounded-xl bg-slate-50 p-4 dark:bg-ink-800 sm:grid-cols-[auto_1fr]">
                    <div className="rounded-lg bg-white p-2"><QRCodeSVG value={c.brcode} size={160} /></div>
                    <code className="block max-h-36 overflow-auto break-all rounded-lg bg-black/10 p-2 text-[11px] dark:bg-black/30">{c.brcode}</code>
                  </div>
                )}
              </>
            )}
          </article>
        ))}
      </TwoCol>

      <Modal open={modal} onClose={() => setModal(false)} title={t('charge.new')}>
        <form onSubmit={create} className="space-y-4">
          <MoneyField label={t('common.amount')} value={amount} onChange={setAmount} autoFocus />
          <Field label={t('common.description')}><input className="zp-input" maxLength={140} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('charge.expires')}><input className="zp-input" type="number" min={1} max={10080} value={minutes} onChange={(e) => setMinutes(e.target.value)} /></Field>
            <Field label={t('charge.reference')}><input className="zp-input" maxLength={64} pattern="[\w\-.:]+" value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
          </div>
          <ErrorBox error={error} />
          <button className="zp-btn w-full" disabled={busy || !amount}>{busy ? <Spinner /> : tr('Criar cobrança', 'Create charge')}</button>
        </form>
      </Modal>
    </>
  );
}
