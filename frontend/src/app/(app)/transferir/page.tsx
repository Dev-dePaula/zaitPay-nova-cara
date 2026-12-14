'use client';

import { useEffect, useState } from 'react';
import { AsideSteps, BigMoney, PageTitle, TwoCol } from '@/components/ui';
import { SendFlow } from '@/components/SendFlow';
import { api } from '@/lib/api';
import { usePrefs } from '@/lib/prefs';

interface Summary { recipient?: { name: string; documentMasked: string; handle?: string }; amountCents?: number; description?: string }

export default function TransferPage() {
  const { t, tr, money } = usePrefs();
  const [balance, setBalance] = useState<number | undefined>();
  const [summary, setSummary] = useState<Summary>({});
  const refresh = () => api<{ balanceCents: number }>('/accounts/me').then((a) => setBalance(a.balanceCents)).catch(() => undefined);
  useEffect(() => { void refresh(); }, []);

  return (
    <>
      <PageTitle>{t('transfer.title')}</PageTitle>
      <TwoCol
        aside={
          <>
            <section className="zp-card">
              <h2 className="mb-4 font-semibold">{tr('Resumo da transferência', 'Transfer summary')}</h2>
              <dl className="space-y-4 text-sm">
                <div><dt className="text-xs text-slate-500">{tr('Saldo disponível', 'Available balance')}</dt><dd>{balance !== undefined ? <BigMoney cents={balance} className="text-2xl" /> : '…'}</dd></div>
                <div><dt className="text-xs text-slate-500">{tr('Destinatário', 'Recipient')}</dt><dd className="font-semibold">{summary.recipient ? `${summary.recipient.name}${summary.recipient.handle ? ` (@${summary.recipient.handle})` : ''}` : tr('Informe o apelido da conta', 'Enter the account handle')}</dd></div>
                <div><dt className="text-xs text-slate-500">{tr('Valor', 'Amount')}</dt><dd className="font-semibold">{summary.amountCents ? money(summary.amountCents) : '—'}</dd></div>
                <div><dt className="text-xs text-slate-500">{tr('Descrição', 'Description')}</dt><dd className="font-semibold">{summary.description ?? tr('Não informada', 'None')}</dd></div>
                <div><dt className="text-xs text-slate-500">{tr('Tarifa', 'Fee')}</dt><dd className="font-semibold">{tr('Sem tarifa', 'No fee')}</dd></div>
              </dl>
              <p className="mt-5 border-t border-slate-100 pt-4 text-xs text-slate-500 dark:border-ink-700">{tr('Confira os dados do destinatário na próxima etapa.', 'Review the recipient details in the next step.')}</p>
            </section>
          </>
        }
      >
        <section className="zp-card !p-0">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3 text-sm dark:border-ink-700">
            <span className="text-slate-500">{tr('Saldo disponível', 'Available balance')}</span>
            <span className="font-semibold tabular-nums">{balance !== undefined ? money(balance) : '…'}</span>
          </div>
          <div className="p-5">
            <SendFlow kind="transfer" balanceCents={balance} onSummary={setSummary} onDone={refresh} />
          </div>
        </section>
        <p className="rounded-xl border border-brand-500/30 bg-brand-500/5 px-4 py-3 text-sm text-slate-600 dark:text-slate-300">
          {tr('Entre contas ZaitPay a transferência cai na hora e sem tarifa. Para outros bancos, use o Pix.', 'Between ZaitPay accounts transfers arrive instantly and free of charge. For other banks, use Pix.')}
        </p>
      </TwoCol>
    </>
  );
}
