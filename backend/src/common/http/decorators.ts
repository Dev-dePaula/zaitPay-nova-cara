import {
  BadRequestException,
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { Request } from 'express';

export interface AuthUser {
  id: string;
  email: string;
  role: 'CUSTOMER' | 'ADMIN';
  via: 'jwt' | 'apikey';
  /** Escopos da chave de API (somente quando via = 'apikey'). */
  scopes: string[];
}

export const IS_PUBLIC = 'isPublic';
export const ROLES = 'roles';
export const SCOPES = 'scopes';

/** Rota sem autenticação. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Exige papel específico (somente JWT). */
export const Roles = (...roles: Array<'CUSTOMER' | 'ADMIN'>) => SetMetadata(ROLES, roles);
/** Libera a rota também para chaves de API que tenham TODOS estes escopos. Sem este decorator a rota é só JWT. */
export const Scopes = (...scopes: string[]) => SetMetadata(SCOPES, scopes);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest<Request & { user: AuthUser }>().user;
});

export interface ClientInfo {
  ip: string;
  userAgent: string;
}

export const Client = createParamDecorator((_: unknown, ctx: ExecutionContext): ClientInfo => {
  const req = ctx.switchToHttp().getRequest<Request>();
  return { ip: req.ip ?? '', userAgent: String(req.headers['user-agent'] ?? '').slice(0, 255) };
});

const IDEM = /^[A-Za-z0-9_\-:.]{8,80}$/;

/** Lê e valida o header Idempotency-Key (obrigatório em operações que movimentam dinheiro). */
export const IdempotencyKey = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  const raw = ctx.switchToHttp().getRequest<Request>().headers['idempotency-key'];
  const key = Array.isArray(raw) ? raw[0] : raw;
  if (!key || !IDEM.test(key)) {
    throw new BadRequestException('Header Idempotency-Key obrigatório (8-80 caracteres: letras, números, _ - : .)');
  }
  return key;
});
