'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AsideIntro, AsideSteps, Badge, Empty, ErrorBox, Field, Modal, PageTitle, SecretOnce, Spinner, TwoCol } from '@/components/ui';
import { API_URL, api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { usePrefs } from '@/lib/prefs';

interface Key { id: string; name: string; prefix: string; scopes: string[]; lastUsedAt: string | null; revokedAt: string | null; createdAt: string }

export default function ApiKeysPage() {
  const { t, tr, lang } = usePrefs();
  const [keys, setKeys] = useState<Key[] | null>(null);
  const [scopes, setScopes] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [secret, setSecret] = useState<string | null>(null);
  const [modal, setModal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(() => api<Key[]>('/api-keys').then(setKeys).catch(setError), []);
  useEffect(() => {
    void load();
    api<{ scopes: string[] }>('/api-keys/scopes').then((r) => setScopes(r.scopes)).catch(setError);
  }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const k = await api<{ key: string }>('/api-keys', { method: 'POST', body: { name, scopes: chosen } });
      setSecret(k.key); setName(''); setChosen([]); setModal(false);
      await load();
    } catch (err) { setError(err); } finally { setBusy(false); }
  }
  async function revoke(id: string) {
    setError(null);
    try { await api(`/api-keys/${id}`, { method: 'DELETE' }); await load(); } catch (e) { setError(e); }
  }

  return (
    <>
      <PageTitle right={<button className="zp-btn" onClick={() => { setError(null); setModal(true); }}>+ {tr('Nova chave', 'New key')}</button>}>{t('apikeys.title')}</PageTitle>
      <TwoCol
        aside={
          <>
            <AsideIntro icon="⌘" title={tr('Conecte a sua operação', 'Connect your operation')} text={tr('Use chaves de API para criar cobranças e consultar saldo e extrato a partir do seu sistema.', 'Use API keys to create charges and read balance and statement from your system.')} />
            <AsideSteps title={tr('Primeiros passos', 'First steps')} steps={[
              [tr('Gere uma chave', 'Generate a key'), tr('Escolha só as permissões necessárias.', 'Choose only the permissions you need.')],
              [tr('Guarde o segredo', 'Store the secret'), tr('Ele é mostrado uma única vez.', 'It is shown only once.')],
              [tr('Chame a API', 'Call the API'), tr('Envie no cabeçalho Authorization: Bearer.', 'Send it in the Authorization: Bearer header.')],
              [tr('Receba eventos', 'Receive events'), tr('Cadastre um webhook para saber quando o Pix cair.', 'Register a webhook to know when a Pix lands.')],
            ]} />
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <section className="zp-card">
            <h2 className="font-semibold">{tr('Documentação', 'Documentation')}</h2>
            <p className="mt-1 text-sm text-slate-500">{tr('Referência interativa dos endpoints (Swagger). Disponível fora de produção.', 'Interactive endpoint reference (Swagger). Available outside production.')}</p>
            <a className="zp-btn-ghost mt-4 inline-flex" href={`${API_URL}/docs`} target="_blank" rel="noopener noreferrer">{tr('Abrir documentação', 'Open docs')} ↗</a>
          </section>
          <section className="zp-card">
            <h2 className="font-semibold">{tr('Segurança das chaves', 'Key security')}</h2>
            <p className="mt-1 text-sm text-slate-500">{tr('Chaves de API não enviam dinheiro: só criam/consultam cobranças e leem saldo e extrato.', 'API keys cannot move money: they only create/read charges and read balance and statement.')}</p>
          </section>
        </div>

        {secret && <SecretOnce title={t('apikeys.once')} value={secret} />}
        <ErrorBox error={error} />
        <section className="zp-card">
          <h2 className="mb-3 font-semibold">{tr('Suas chaves', 'Your keys')}</h2>
          {keys === null ? <Empty>{t('common.loading')}</Empty> : keys.length === 0 ? <Empty>{tr('Nenhuma chave ainda', 'No keys yet')}</Empty> : (
            <ul className="divide-y divide-slate-100 dark:divide-ink-700">
              {keys.map((k) => (
                <li key={k.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{k.name} <Badge status={k.revokedAt ? 'CANCELED' : 'ACTIVE'} label={k.revokedAt ? tr('Revogada', 'Revoked') : tr('Ativa', 'Active')} /></p>
                    <p className="text-xs text-slate-500"><code>{k.prefix}…</code> · {k.scopes.join(', ')}</p>
                    <p className="text-xs text-slate-500">{tr('Criada', 'Created')} {formatDateTime(k.createdAt, lang)}{k.lastUsedAt ? ` · ${tr('usada', 'used')} ${formatDateTime(k.lastUsedAt, lang)}` : ` · ${tr('nunca usada', 'never used')}`}</p>
                  </div>
                  {!k.revokedAt && <button className="zp-btn-danger" onClick={() => revoke(k.id)}>{t('common.revoke')}</button>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </TwoCol>

      <Modal open={modal} onClose={() => setModal(false)} title={tr('Nova chave', 'New key')}>
        <form onSubmit={create} className="space-y-4">
          <Field label={t('common.name')}><input className="zp-input" required minLength={3} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('Minha loja', 'My store')} /></Field>
          <fieldset>
            <legend className="zp-label">{tr('Permissões', 'Permissions')}</legend>
            <div className="space-y-1.5">
              {scopes.map((s) => (
                <label key={s} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={chosen.includes(s)} onChange={(e) => setChosen((c) => (e.target.checked ? [...c, s] : c.filter((x) => x !== s)))} />
                  <code>{s}</code>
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
