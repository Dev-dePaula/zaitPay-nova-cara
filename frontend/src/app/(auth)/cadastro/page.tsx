'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { ErrorBox, Field, Logo, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatCpf } from '@/lib/format';
import { usePrefs } from '@/lib/prefs';

export default function RegisterPage() {
  const { login } = useAuth();
  const { t, tr } = usePrefs();
  const router = useRouter();
  const [form, setForm] = useState({ name: '', email: '', document: '', phone: '', handle: '', password: '' });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/auth/register', {
        method: 'POST',
        auth: false,
        body: { ...form, phone: form.phone || undefined, handle: form.handle.trim() || undefined },
      });
      await login(form.email, form.password);
      router.replace('/seguranca'); // próximo passo: ativar 2FA (necessário para movimentar dinheiro)
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center p-4">
      <form onSubmit={submit} className="zp-card w-full max-w-md space-y-4">
        <Logo />
        <h1 className="text-xl font-bold">{t('register.title')}</h1>
        <Field label={t('register.name')}>
          <input className="zp-input" required minLength={3} autoComplete="name" value={form.name} onChange={set('name')} />
        </Field>
        <Field label={t('login.email')}>
          <input className="zp-input" type="email" required autoComplete="email" value={form.email} onChange={set('email')} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('register.cpf')}>
            <input className="zp-input" required inputMode="numeric" value={form.document} onChange={(e) => setForm((f) => ({ ...f, document: formatCpf(e.target.value) }))} placeholder="000.000.000-00" />
          </Field>
          <Field label={t('register.phone')}>
            <input className="zp-input" type="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} placeholder="(11) 91234-5678" />
          </Field>
        </div>
        <Field label={tr('Apelido (opcional)', 'Handle (optional)')}>
          <div className="flex items-center rounded-xl border border-slate-300 bg-white px-3.5 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/30 dark:border-ink-600 dark:bg-ink-800">
            <span className="mr-1 text-slate-400">@</span>
            <input className="w-full bg-transparent py-2.5 text-sm outline-none" maxLength={20} pattern="[a-z0-9_]{3,20}" value={form.handle} onChange={(e) => setForm((f) => ({ ...f, handle: e.target.value.toLowerCase().replace(/^@/, '') }))} placeholder={tr('seunome', 'yourname')} />
          </div>
        </Field>
        <p className="-mt-2 text-xs text-slate-500">{tr('Seu apelido é como outras pessoas te encontram para transferir. 3–20 letras minúsculas, números ou _. Se deixar vazio, criamos um.', 'Your handle is how others find you to transfer. 3–20 lowercase letters, digits or _. Left empty, we create one.')}</p>
        <Field label={t('login.password')}>
          <input className="zp-input" type="password" required minLength={10} autoComplete="new-password" value={form.password} onChange={set('password')} />
        </Field>
        <p className="text-xs text-slate-500">Mínimo de 10 caracteres, com letras e números.</p>
        <ErrorBox error={error} />
        <button className="zp-btn w-full" disabled={busy}>{busy ? <Spinner /> : t('register.submit')}</button>
        <p className="text-center text-sm text-slate-500">
          {t('register.hasAccount')}{' '}
          <Link href="/login" className="font-semibold text-brand-600 hover:underline dark:text-brand-400">{t('login.submit')}</Link>
        </p>
      </form>
    </main>
  );
}
