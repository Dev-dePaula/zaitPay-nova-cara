'use client';

import { useEffect, useMemo, useState } from 'react';
import { api, newIdempotencyKey } from '@/lib/api';
import { centsToInput, parseMoneyToCents } from '@/lib/format';
import { usePrefs } from '@/lib/prefs';
import { ErrorBox, Field, MoneyField, Spinner, SuccessBox, TotpInput } from './ui';

export type SendKind = 'pix' | 'transfer';

interface Resolved {
  name: string;
  documentMasked: string;
  institution?: string;
  accountNumber?: string;
  handle?: string;
  key?: string;
}

interface Prefill {
  recipient?: string;
  amountCents?: number;
  description?: string;
}

/** Aceita @apelido (com ou sem @), e-mail, CPF ou nº da conta. Sem @ e sem formato conhecido => apelido. */
export function normalizeRecipient(raw: string): string {
  const v = raw.trim();
  if (!v) return v;
  if (v.startsWith('@')) return v.toLowerCase();
  if (v.includes('@')) return v.toLowerCase(); // e-mail
  if (/^\d{8}-\d$/.test(v) || v.replace(/\D/g, '').length === 11) return v;
  return `@${v.toLowerCase()}`;
}

/**
 * Fluxo em 3 etapas, igual para Pix e Transferir:
 *  1) dados (valor, destino, descrição) -> 2) conferência do destinatário + código 2FA -> 3) comprovante.
 * Usa Idempotency-Key estável durante a confirmação (reenvio seguro) e nova a cada operação.
 */
export function SendFlow({
  kind,
  balanceCents,
  prefill,
  onSummary,
  onDone,
}: {
  kind: SendKind;
  balanceCents?: number;
  prefill?: Prefill;
  /** Notifica a página para mostrar o "Resumo" ao lado. */
  onSummary?: (s: { recipient?: Resolved; amountCents?: number; description?: string }) => void;
  onDone?: () => void;
}) {
  const { t, tr, money } = usePrefs();
  const [step, setStep] = useState<'form' | 'confirm' | 'done'>('form');
  const [amount, setAmount] = useState(prefill?.amountCents ? centsToInput(prefill.amountCents) : '');
  const [recipient, setRecipient] = useState(prefill?.recipient ?? '');
  const [description, setDescription] = useState(prefill?.description ?? '');
  const [target, setTarget] = useState<Resolved | null>(null);
  const [totp, setTotp] = useState('');
  const [idem, setIdem] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [doneMsg, setDoneMsg] = useState('');

  const cents = useMemo(() => parseMoneyToCents(amount), [amount]);
  const overBalance = cents !== null && balanceCents !== undefined && cents > balanceCents;

  useEffect(() => {
    onSummary?.({ recipient: target ?? undefined, amountCents: cents ?? undefined, description: description || undefined });
  }, [target, cents, description, onSummary]);

  async function next() {
    if (!cents) { setError(new Error(tr('Informe um valor válido, ex.: 10,50', 'Enter a valid amount, e.g. 10,50'))); return; }
    setBusy(true); setError(null);
    try {
      const r = kind === 'pix'
        ? await api<Resolved>('/pix/resolve', { method: 'POST', body: { key: recipient.trim() } })
        : await api<Resolved>('/transfers/resolve', { method: 'POST', body: { recipient: normalizeRecipient(recipient) } });
      setTarget(r);
      setIdem(newIdempotencyKey());
      setStep('confirm');
    } catch (e) { setError(e); } finally { setBusy(false); }
  }

  async function confirm() {
    if (!cents || !target) return;
    setBusy(true); setError(null);
    try {
      const body = kind === 'pix'
        ? { key: target.key ?? recipient.trim(), amountCents: cents, description: description || undefined, totpCode: totp || undefined }
        : { recipient: normalizeRecipient(recipient), amountCents: cents, description: description || undefined, totpCode: totp || undefined };
      const res = await api<{ status?: string }>(kind === 'pix' ? '/pix/send' : '/transfers', { method: 'POST', body, idempotencyKey: idem });
      setDoneMsg(res.status === 'PENDING'
        ? tr('Pix enviado e aguardando confirmação do banco de destino.', 'Pix sent and awaiting confirmation from the destination bank.')
        : tr('Enviado com sucesso.', 'Sent successfully.'));
      setStep('done');
      onDone?.();
    } catch (e) { setError(e); } finally { setBusy(false); }
  }

  function reset() {
    setStep('form'); setAmount(''); setRecipient(''); setDescription(''); setTarget(null); setTotp(''); setError(null);
  }

  if (step === 'done') {
    return (
      <div className="space-y-4 text-center">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-brand-500/15 text-2xl text-brand-500" aria-hidden="true">✓</span>
        <h2 className="text-xl font-bold">{money(cents ?? 0)}</h2>
        <SuccessBox>{doneMsg} {tr('Para', 'To')} <strong>{target?.name}</strong>.</SuccessBox>
        <button className="zp-btn" onClick={reset}>{kind === 'pix' ? tr('Novo Pix', 'New Pix') : tr('Nova transferência', 'New transfer')}</button>
      </div>
    );
  }

  if (step === 'confirm' && target) {
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-bold">{tr('Confirme os dados', 'Review the details')}</h2>
        <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm dark:divide-ink-700 dark:border-ink-700">
          {[
            [tr('Para', 'To'), target.name],
            [tr('Documento', 'Document'), target.documentMasked],
            [tr('Instituição', 'Institution'), target.institution ?? 'ZaitPay'],
            ...(target.handle ? [[tr('Apelido', 'Handle'), `@${target.handle}`]] : []),
            ...(target.accountNumber ? [[tr('Conta', 'Account'), target.accountNumber]] : []),
            [tr('Valor', 'Amount'), money(cents ?? 0)],
            [tr('Descrição', 'Description'), description || '—'],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 px-4 py-2.5"><dt className="text-slate-500">{k}</dt><dd className="text-right font-medium">{v}</dd></div>
          ))}
        </dl>
        <TotpInput value={totp} onChange={setTotp} />
        <ErrorBox error={error} />
        <div className="flex gap-2">
          <button className="zp-btn-ghost" onClick={() => { setStep('form'); setError(null); }} disabled={busy}>{tr('Voltar', 'Back')}</button>
          <button className="zp-btn flex-1" onClick={confirm} disabled={busy}>{busy ? <Spinner /> : tr('Confirmar envio', 'Confirm and send')}</button>
        </div>
      </div>
    );
  }

  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void next(); }}>
      <MoneyField label={kind === 'pix' ? tr('Quanto quer enviar?', 'How much do you want to send?') : tr('Quanto quer transferir?', 'How much do you want to transfer?')} value={amount} onChange={setAmount} autoFocus />
      {overBalance && <p className="-mt-3 text-xs text-amber-600 dark:text-amber-400">{tr('O valor é maior que o seu saldo disponível.', 'The amount is higher than your available balance.')}</p>}
      <Field label={kind === 'pix' ? tr('Para quem (chave Pix)', 'To whom (Pix key)') : tr('Para quem', 'To whom')}>
        <div className="flex items-center rounded-xl border border-slate-300 bg-white px-3.5 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/30 dark:border-ink-600 dark:bg-ink-800">
          {kind === 'transfer' && <span className="mr-1 text-slate-400">@</span>}
          <input
            className="w-full bg-transparent py-2.5 text-sm outline-none placeholder:text-slate-500"
            required
            value={recipient}
            onChange={(e) => setRecipient(kind === 'transfer' ? e.target.value.replace(/^@/, '') : e.target.value)}
            placeholder={kind === 'pix' ? tr('CPF, e-mail, celular ou chave aleatória', 'CPF, email, mobile or random key') : tr('apelido', 'handle')}
          />
        </div>
      </Field>
      {kind === 'transfer' && <p className="-mt-3 text-xs text-slate-500">{tr('O apelido aparece no perfil de quem vai receber. Também aceita e-mail, CPF ou número da conta.', "The handle appears on the recipient's profile. Email, CPF or account number also work.")}</p>}
      <Field label={t('common.description')}>
        <input className="zp-input" maxLength={140} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={tr('Opcional', 'Optional')} />
      </Field>
      <ErrorBox error={error} />
      <button className="zp-btn w-full !py-3" disabled={busy || !recipient || !amount}>{busy ? <Spinner /> : tr('Continuar', 'Continue')}</button>
    </form>
  );
}
