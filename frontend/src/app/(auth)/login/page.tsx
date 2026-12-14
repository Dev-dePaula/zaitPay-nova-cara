'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { ErrorBox, Field, Logo, Spinner, TotpInput } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/prefs';

export default function LoginPage() {
  const { login, status } = useAuth();
  const { t } = usePrefs();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status === 'authed') router.replace('/');
  }, [status, router]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password, needTotp ? totp : undefined);
      router.replace('/');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TWO_FACTOR_CODE_REQUIRED') setNeedTotp(true);
      else setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center p-4">
      <form onSubmit={submit} className="zp-card w-full max-w-sm space-y-4">
        <Logo />
        <h1 className="text-xl font-bold">{t('login.title')}</h1>
        <Field label={t('login.email')}>
          <input className="zp-input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t('login.password')}>
          <input className="zp-input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {needTotp && <TotpInput value={totp} onChange={setTotp} />}
        <ErrorBox error={error} />
        <button className="zp-btn w-full" disabled={busy || (needTotp && totp.length !== 6)}>
          {busy ? <Spinner /> : t('login.submit')}
        </button>
        <p className="text-center text-sm text-slate-500">
          {t('login.noAccount')}{' '}
          <Link href="/cadastro" className="font-semibold text-brand-600 hover:underline dark:text-brand-400">
            {t('login.create')}
          </Link>
        </p>
      </form>
    </main>
  );
}
