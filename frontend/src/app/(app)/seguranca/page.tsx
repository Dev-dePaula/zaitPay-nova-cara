'use client';

import { QRCodeSVG } from 'qrcode.react';
import { FormEvent, useState } from 'react';
import { CopyButton, ErrorBox, Field, PageTitle, Spinner, SuccessBox, TotpInput } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/prefs';

export default function SecurityPage() {
  const { t } = usePrefs();
  const { user, reload } = useAuth();
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [ok, setOk] = useState<string | null>(null);

  async function run(fn: () => Promise<void>) {
    setBusy(true); setError(null); setOk(null);
    try { await fn(); } catch (e) { setError(e); } finally { setBusy(false); }
  }

  const start = () => run(async () => setSetup(await api('/auth/2fa/setup', { method: 'POST' })));
  const enable = (e: FormEvent) => { e.preventDefault(); void run(async () => {
    await api('/auth/2fa/enable', { method: 'POST', body: { code } });
    setSetup(null); setCode(''); setOk('Autenticação em dois fatores ativada. Você já pode enviar Pix e transferências.'); await reload();
  }); };
  const disable = (e: FormEvent) => { e.preventDefault(); void run(async () => {
    await api('/auth/2fa/disable', { method: 'POST', body: { code, password } });
    setCode(''); setPassword(''); setOk('Autenticação em dois fatores desativada.'); await reload();
  }); };

  return (
    <>
      <PageTitle>{t('security.title')}</PageTitle>
      <div className="zp-card max-w-lg space-y-4">
        <div>
          <h2 className="font-semibold">Autenticação em dois fatores (2FA)</h2>
          <p className="mt-1 text-sm text-slate-500">Obrigatória para enviar Pix e transferências. Use Google Authenticator, Authy, 1Password ou similar.</p>
        </div>
        {ok && <SuccessBox>{ok}</SuccessBox>}
        <ErrorBox error={error} />

        {!user?.totpEnabled && !setup && <button className="zp-btn" onClick={start} disabled={busy}>{busy ? <Spinner /> : 'Ativar 2FA'}</button>}

        {!user?.totpEnabled && setup && (
          <form onSubmit={enable} className="space-y-4">
            <div className="flex flex-wrap items-center gap-4">
              <div className="rounded-lg bg-white p-2"><QRCodeSVG value={setup.otpauthUrl} size={160} /></div>
              <div className="min-w-0 flex-1 space-y-2 text-sm">
                <p>Escaneie o QR Code ou digite a chave manualmente:</p>
                <code className="block break-all rounded-lg bg-black/10 p-2 text-xs dark:bg-black/30">{setup.secret}</code>
                <CopyButton text={setup.secret} />
              </div>
            </div>
            <TotpInput value={code} onChange={setCode} />
            <button className="zp-btn w-full" disabled={busy || code.length !== 6}>{busy ? <Spinner /> : 'Confirmar e ativar'}</button>
          </form>
        )}

        {user?.totpEnabled && (
          <form onSubmit={disable} className="space-y-4 border-t border-slate-100 pt-4 dark:border-ink-700">
            <p className="text-sm text-brand-600 dark:text-brand-400">● 2FA ativo</p>
            <Field label="Senha"><input className="zp-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
            <TotpInput value={code} onChange={setCode} />
            <button className="zp-btn-danger !py-2.5 !text-sm" disabled={busy || code.length !== 6 || !password}>Desativar 2FA</button>
          </form>
        )}
      </div>
    </>
  );
}
