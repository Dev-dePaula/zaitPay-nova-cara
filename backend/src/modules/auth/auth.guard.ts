import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { PrismaService } from '../../config/prisma.service';
import { ApiKeysService } from '../api-keys/api-keys.service';
import { AuthUser, IS_PUBLIC, ROLES, SCOPES } from '../../common/http/decorators';

/**
 * Guard global. Autentica por:
 *  - Authorization: Bearer <JWT>   (usuário logado: acesso total às suas rotas)
 *  - X-API-Key: zp_...             (integração: somente rotas com @Scopes e com todos os escopos exigidos)
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly apiKeys: ApiKeysService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const apiKeyHeader = req.headers['x-api-key'];
    const header = req.headers.authorization;

    if (typeof apiKeyHeader === 'string') {
      const user = await this.apiKeys.authenticate(apiKeyHeader);
      if (!user) throw new UnauthorizedException();
      const required = this.reflector.getAllAndOverride<string[] | undefined>(SCOPES, targets);
      if (!required || required.length === 0) throw new ForbiddenException('Rota não disponível para chaves de API');
      if (!required.every((s) => user.scopes.includes(s))) throw new ForbiddenException('Escopo insuficiente');
      req.user = user;
      return true;
    }

    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException();
    let payload: { sub: string };
    try {
      payload = await this.jwt.verifyAsync<{ sub: string }>(header.slice(7));
    } catch {
      throw new UnauthorizedException();
    }
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, role: true, status: true },
    });
    if (!user || user.status !== 'ACTIVE') throw new UnauthorizedException();

    const roles = this.reflector.getAllAndOverride<string[] | undefined>(ROLES, targets);
    if (roles && !roles.includes(user.role)) throw new ForbiddenException();

    req.user = { id: user.id, email: user.email, role: user.role, via: 'jwt', scopes: [] };
    return true;
  }
}
