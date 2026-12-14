'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AsideIntro, AsideSteps, Badge, Chips, Empty, ErrorBox, Field, Kpi, Modal, PageTitle, SecretOnce, Spinner, TwoCol } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { usePrefs } from '@/lib/prefs';

interface Endpoint { id: string; url: string; events: string[]; active: boolean; createdAt: string }
interface Delivery { id: string; event: string; url: string; status: string; attempts: number; lastStatusCode: number | null; lastError: string | null; createdAt: string }
interface Overview { counts: { delivered: number; pending: number; failed: number }; items: Delivery[] }
type Filter = '' | 'DELIVERED' | 'PENDING' | 'FAILED';

export default function WebhooksPage() {
  const { tr, t, lang } = usePrefs();
  const [filter, setFilter] = useState<Filter>('');
  const [search, setSearch] = useState('');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [endpoints, setEndpoints] = useState<Endpoint[] | null>(null);
  const [events, setEvents] = useState<string[]>([]);
  const [url, setUrl] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [secret, setSecret] = useState<string | null>(null);
  const [modal, setModal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const loadOverview = useCallback(() => {
    const p = new URLSearchParams({ limit: '100' });
    if (filter) p.set('status', filter);
    if (search.trim()) p.set('q', search.trim());
    return api<Overview>(`/webhook-deliveries?${p}`).then(setOverview).catch(setError);
  }, [filter, search]);
  const loadEndpoints = useCallback(() => api<Endpoint[]>('/webhook-endpoints').then(setEndpoints).catch(setError), []);

  useEffect(() => { const h = setTimeout(() => void loadOverview(), 250); return () => clearTimeout(h); }, [loadOverview]);
  useEffect(() => {
    void loadEndpoints();
    api<{ events: string[] }>('/webhook-endpoints/events').then((r) => setEvents(r.events.filter((e) => e !== 'webhook.test'))).catch(setError);
  }, [loadEndpoints]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await api<{ secret: string }>('/webhook-endpoints', { method: 'POST', body: { url, events: chosen } });
      setSecret(r.secret); setUrl(''); setChosen([]); setModal(false);
      await loadEndpoints();
    } catch (err) { setError(err); } finally { setBusy(false); }
  }
  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try { await fn(); await Promise.all([loadEndpoints(), loadOverview()]); } catch (e) { setError(e); }
  }

  const c = overview?.counts;
  const statusLabel = (s: string) => (s === 'DELIVERED' ? tr('Enviado', 'Sent') : s === 'PENDING' ? tr('Pendente', 'Pending') : tr('Falhou', 'Failed'));

  return (
    <>
      <PageTitle right={<button className="zp-btn" onClick={() => { setError(null); setModal(true); }}>+ {tr('Novo endpoint', 'New endpoint')}</button>}>{tr('Extrato de webhooks', 'Webhook statement')}</PageTitle>
      <p className="-mt-3 text-sm text-slate-500">{tr('Acompanhe o que o ZaitPay enviou ao seu sistema e reenvie o que falhou.', 'Track what ZaitPay sent to your system and resend what failed.')}</p>
      <TwoCol
        aside={
          <>
            <AsideIntro icon="⚡" title={tr('Avisos em tempo real', 'Real-time notifications')} text={tr('Seu sistema é avisado assim que um Pix cai ou uma cobrança é paga, sem precisar consultar a API.', 'Your system is notified as soon as a Pix lands or a charge is paid, with no API polling.')} />
            <section className="zp-card text-sm text-slate-600 dark:text-slate-400">
              <h2 className="mb-2 font-semibold text-slate-900 dark:text-slate-100">{tr('Como validar a assinatura', 'How to verify the signature')}</h2>
              <p>{tr('Cada entrega traz', 'Each delivery carries')} <code>X-ZaitPay-Timestamp</code> {tr('e', 'and')} <code>X-ZaitPay-Signature: v1=&lt;hex&gt;</code>. {tr('O hex é o HMAC-SHA256 de', 'The hex is the HMAC-SHA256 of')} <code>{'{timestamp}.{corpo bruto}'}</code> {tr('com o seu segredo. Rejeite timestamps com mais de 5 minutos de diferença e responda 2xx para confirmar.', 'with your secret. Reject timestamps more than 5 minutes off and answer 2xx to acknowledge.')}</p>
            </section>
            <AsideSteps title={tr('Bom saber', 'Good to know')} steps={[
              [tr('Tentativas automáticas', 'Automatic retries'), tr('Falhas são repetidas até 7 vezes, com intervalos crescentes.', 'Failures are retried up to 7 times with growing intervals.')],
              [tr('Reenvio manual', 'Manual resend'), tr('Entregas que falharam podem ser reenviadas com um clique.', 'Failed deliveries can be resent with one click.')],
            ]} />
          </>
        }
      >
        <div className="grid grid-cols-3 gap-3">
          <Kpi label={tr('Enviados', 'Sent')} tone="good"><span className="font-bold tabular-nums">{c?.delivered ?? '…'}</span></Kpi>
          <Kpi label={tr('Pendentes', 'Pending')}><span className="font-bold tabular-nums">{c?.pending ?? '…'}</span></Kpi>
          <Kpi label={tr('Falharam', 'Failed')} tone={c && c.failed > 0 ? 'bad' : undefined}><span className="font-bold tabular-nums">{c?.failed ?? '…'}</span></Kpi>
        </div>
        {secret && <SecretOnce title={t('webhooks.once')} value={secret} />}
        <ErrorBox error={error} />

        <section className="zp-card !p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 p-5">
            <Chips value={filter} onChange={setFilter} options={[['', tr('Todos', 'All')], ['DELIVERED', tr('Enviados', 'Sent')], ['PENDING', tr('Pendentes', 'Pending')], ['FAILED', tr('Falharam', 'Failed')]]} />
            <input className="zp-input !w-56" type="search" placeholder={tr('Buscar evento ou URL…', 'Search event or URL…')} aria-label={tr('Buscar envios', 'Search deliveries')} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <h2 className="border-t border-slate-100 px-5 pt-4 font-semibold dark:border-ink-700">{tr('Envios', 'Deliveries')}</h2>
          {overview === null ? <Empty>{t('common.loading')}</Empty> : overview.items.length === 0 ? <Empty>{tr('Nenhum envio por aqui', 'No deliveries here')}</Empty> : (
            <ul className="divide-y divide-slate-100 dark:divide-ink-700">
              {overview.items.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium"><code>{d.event}</code></p>
                    <p className="truncate text-xs text-slate-500">{d.url}</p>
                    <p className="text-xs text-slate-500">{formatDateTime(d.createdAt, lang)} · {d.attempts}x{d.lastStatusCode ? ` · HTTP ${d.lastStatusCode}` : ''}{d.lastError ? ` · ${d.lastError}` : ''}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge status={d.status} label={statusLabel(d.status)} />
                    {d.status === 'FAILED' && <button className="zp-btn-ghost !px-3 !py-1.5 text-xs" onClick={() => run(() => api(`/webhook-deliveries/${d.id}/retry`, { method: 'POST' }))}>{tr('Reenviar', 'Resend')}</button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="zp-card">
          <h2 className="mb-3 font-semibold">{tr('Endpoints cadastrados', 'Registered endpoints')}</h2>
          {endpoints === null ? <Empty>{t('common.loading')}</Empty> : endpoints.length === 0 ? <Empty>{tr('Nenhum endpoint ainda', 'No endpoints yet')}</Empty> : (
            <ul className="divide-y divide-slate-100 dark:divide-ink-700">
              {endpoints.map((ep) => (
                <li key={ep.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div className="min-w-0">
                    <p className="break-all text-sm font-medium">{ep.url} <Badge status={ep.active ? 'ACTIVE' : 'CANCELED'} label={ep.active ? tr('Ativo', 'Active') : tr('Pausado', 'Paused')} /></p>
                    <p className="text-xs text-slate-500">{ep.events.join(', ')}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button className="zp-btn-ghost !py-1.5 text-xs" onClick={() => run(() => api(`/webhook-endpoints/${ep.id}/test`, { method: 'POST' }))}>{tr('Enviar teste', 'Send test')}</button>
                    <button className="zp-btn-ghost !py-1.5 text-xs" onClick={() => run(() => api(`/webhook-endpoints/${ep.id}`, { method: 'PATCH', body: { active: !ep.active } }))}>{ep.active ? tr('Pausar', 'Pause') : tr('Ativar', 'Activate')}</button>
                    <button className="zp-btn-danger" onClick={() => run(() => api(`/webhook-endpoints/${ep.id}`, { method: 'DELETE' }))}>{t('common.delete')}</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </TwoCol>

      <Modal open={modal} onClose={() => setModal(false)} title={tr('Novo endpoint', 'New endpoint')}>
        <form onSubmit={create} className="space-y-4">
          <Field label="URL (https)"><input className="zp-input" type="url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://meusite.com/webhooks/zaitpay" /></Field>
          <fieldset>
            <legend className="zp-label">{tr('Eventos', 'Events')}</legend>
            <div className="space-y-1.5">
              {events.map((ev) => (
                <label key={ev} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={chosen.includes(ev)} onChange={(e) => setChosen((cur) => (e.target.checked ? [...cur, ev] : cur.filter((x) => x !== ev)))} />
                  <code>{ev}</code>
                </label>
              ))}
            </div>
          </fieldset>
          <ErrorBox error={error} />
          <button className="zp-btn w-full" disabled={busy || chosen.length === 0}>{busy ? <Spinner /> : t('common.create')}</button>
        </form>
      </Modal>
    </>
  );
}
