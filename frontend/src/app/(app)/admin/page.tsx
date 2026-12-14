'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Empty, ErrorBox, PageTitle } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/prefs';

interface Recon {
  healthy: boolean; ledgerSumCents: number; mismatchedWallets: number; unbalancedTransactions: number;
  pendingPix: number; stalePendingPix: number; unmatchedPix: number; checkedAt: string;
}
interface AdminUser { id: string; name: string; email: string; role: string; status: 'ACTIVE' | 'BLOCKED'; totpEnabled: boolean; accountNumber?: string; balanceCents: number }

export default function AdminPage() {
  const { user } = useAuth();
  const { t, money } = usePrefs();
  const [recon, setRecon] = useState<Recon | null>(null);
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState<unknown>(null);

  const loadUsers = useCallback((query: string) => api<{ items: AdminUser[] }>(`/admin/users?limit=50${query ? `&q=${encodeURIComponent(query)}` : ''}`).then((r) => setUsers(r.items)).catch(setError), []);
  useEffect(() => {
    if (user?.role !== 'ADMIN') return;
    api<Recon>('/admin/reconciliation').then(setRecon).catch(setError);
    void loadUsers('');
  }, [user?.role, loadUsers]);

  async function setStatus(id: string, status: 'ACTIVE' | 'BLOCKED') {
    setError(null);
    try { await api(`/admin/users/${id}/status`, { method: 'PATCH', body: { status } }); await loadUsers(q); } catch (e) { setError(e); }
  }

  if (user?.role !== 'ADMIN') return <Empty>Acesso restrito.</Empty>;

  const metric = (label: string, value: string | number, bad = false) => (
    <div className="rounded-xl border border-slate-200 p-3 dark:border-ink-600">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`text-lg font-bold tabular-nums ${bad ? 'text-red-500' : ''}`}>{value}</p>
    </div>
  );

  return (
    <>
      <PageTitle>{t('admin.title')}</PageTitle>
      <ErrorBox error={error} />
      <section className="zp-card mb-5">
        <div className="mb-3 flex items-center gap-3">
          <h2 className="font-semibold">Conciliação do ledger</h2>
          {recon && <Badge status={recon.healthy ? 'ACTIVE' : 'FAILED'} label={recon.healthy ? 'Íntegro' : 'DIVERGENTE'} />}
        </div>
        {recon && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {metric('Soma dos saldos (deve ser 0)', money(recon.ledgerSumCents), recon.ledgerSumCents !== 0)}
            {metric('Carteiras divergentes', recon.mismatchedWallets, recon.mismatchedWallets > 0)}
            {metric('Transações desbalanceadas', recon.unbalancedTransactions, recon.unbalancedTransactions > 0)}
            {metric('Pix pendentes', recon.pendingPix)}
            {metric('Pix pendentes > 1h', recon.stalePendingPix, recon.stalePendingPix > 0)}
            {metric('Pix sem dono', recon.unmatchedPix, recon.unmatchedPix > 0)}
          </div>
        )}
      </section>

      <section className="zp-card">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-semibold">Usuários</h2>
          <input className="zp-input max-w-xs" placeholder="Buscar nome ou e-mail" value={q} onChange={(e) => { setQ(e.target.value); void loadUsers(e.target.value); }} />
        </div>
        {users === null ? <Empty>{t('common.loading')}</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2 pr-3">Nome</th><th className="pr-3">Conta</th><th className="pr-3">2FA</th><th className="pr-3">Status</th><th className="pr-3 text-right">Saldo</th><th /></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-ink-700">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 pr-3"><p className="font-medium">{u.name}</p><p className="text-xs text-slate-500">{u.email}</p></td>
                    <td className="pr-3">{u.accountNumber ?? '—'}</td>
                    <td className="pr-3">{u.totpEnabled ? 'Sim' : 'Não'}</td>
                    <td className="pr-3"><Badge status={u.status} /></td>
                    <td className="pr-3 text-right tabular-nums">{money(u.balanceCents)}</td>
                    <td className="text-right">{u.id !== user.id && (u.status === 'ACTIVE'
                      ? <button className="zp-btn-danger" onClick={() => setStatus(u.id, 'BLOCKED')}>Bloquear</button>
                      : <button className="zp-btn-ghost !py-1.5 text-xs" onClick={() => setStatus(u.id, 'ACTIVE')}>Desbloquear</button>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
