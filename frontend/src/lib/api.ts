/** Cliente HTTP da API. O access token fica só em memória; o refresh token é cookie httpOnly. */

export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

let accessToken: string | null = null;
let refreshing: Promise<AuthResult | null> | null = null;

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  handle?: string;
  documentMasked: string;
  role: 'CUSTOMER' | 'ADMIN';
  totpEnabled: boolean;
  accountNumber?: string;
}

export interface AuthResult {
  accessToken: string;
  expiresIn: number;
  user: SessionUser;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

async function parseError(res: Response): Promise<ApiError> {
  let body: { message?: string | string[]; code?: string } = {};
  try {
    body = await res.json();
  } catch {
    /* corpo vazio */
  }
  const msg = Array.isArray(body.message) ? body.message.join(', ') : body.message;
  return new ApiError(res.status, body.code, msg || `Erro ${res.status}`);
}

/** Renova o access token usando o cookie de refresh. Chamadas simultâneas compartilham a mesma requisição. */
export function refreshSession(): Promise<AuthResult | null> {
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, { method: 'POST', credentials: 'include' });
      if (!res.ok) {
        accessToken = null;
        return null;
      }
      const data = (await res.json()) as AuthResult;
      accessToken = data.accessToken;
      return data;
    } catch {
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

interface Options {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
  auth?: boolean;
}

export async function api<T>(path: string, opts: Options = {}): Promise<T> {
  const { method = 'GET', body, idempotencyKey, auth = true } = opts;
  const doFetch = () =>
    fetch(`${API_URL}${path}`, {
      method,
      credentials: 'include',
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(auth && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  let res = await doFetch();
  if (res.status === 401 && auth && (await refreshSession())) res = await doFetch();
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  return (res.headers.get('content-type') ?? '').includes('application/json') ? ((await res.json()) as T) : ((await res.text()) as T);
}

/** Baixa um arquivo autenticado (ex.: CSV do extrato). */
export async function download(path: string, filename: string): Promise<void> {
  const text = await api<string>(path);
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Chave de idempotência nova para cada operação financeira (reaproveite em reenvios da MESMA operação). */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
