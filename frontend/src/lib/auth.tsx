'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, refreshSession, setAccessToken, type AuthResult, type SessionUser } from './api';

interface AuthState {
  status: 'loading' | 'authed' | 'anon';
  user: SessionUser | null;
  login: (email: string, password: string, totpCode?: string) => Promise<void>;
  logout: () => Promise<void>;
  reload: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthState['status']>('loading');
  const [user, setUser] = useState<SessionUser | null>(null);

  useEffect(() => {
    let alive = true;
    refreshSession().then((s) => {
      if (!alive) return;
      setUser(s?.user ?? null);
      setStatus(s ? 'authed' : 'anon');
    });
    return () => {
      alive = false;
    };
  }, []);

  const login = useCallback(async (email: string, password: string, totpCode?: string) => {
    const res = await api<AuthResult>('/auth/login', { method: 'POST', body: { email, password, totpCode }, auth: false });
    setAccessToken(res.accessToken);
    setUser(res.user);
    setStatus('authed');
  }, []);

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST', auth: false }).catch(() => undefined);
    setAccessToken(null);
    setUser(null);
    setStatus('anon');
  }, []);

  const reload = useCallback(async () => {
    setUser(await api<SessionUser>('/auth/me'));
  }, []);

  const value = useMemo(() => ({ status, user, login, logout, reload }), [status, user, login, logout, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth fora do AuthProvider');
  return v;
}
