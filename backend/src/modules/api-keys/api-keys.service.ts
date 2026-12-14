import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../config/prisma.service';
import { EnvService } from '../../config/env';
import { randomToken, sha256Hex } from '../../common/security/crypto';
import type { AuthUser } from '../../common/http/decorators';

export const API_SCOPES = ['balance:read', 'statement:read', 'charges:read', 'charges:write'] as const;
const MAX_ACTIVE_KEYS = 10;

@Injectable()
export class ApiKeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly envService: EnvService,
  ) {}

  async create(userId: string, name: string, scopes: string[]) {
    const invalid = scopes.filter((s) => !(API_SCOPES as readonly string[]).includes(s));
    if (invalid.length) throw new BadRequestException(`Escopos inválidos: ${invalid.join(', ')}`);
    const active = await this.prisma.apiKey.count({ where: { userId, revokedAt: null } });
    if (active >= MAX_ACTIVE_KEYS) throw new BadRequestException(`Limite de ${MAX_ACTIVE_KEYS} chaves ativas`);

    const mode = this.envService.env.pspProvider === 'sandbox' ? 'test' : 'live';
    const raw = `zp_${mode}_${randomToken(32)}`;
    const created = await this.prisma.apiKey.create({
      data: { userId, name, scopes, prefix: raw.slice(0, 12), keyHash: sha256Hex(raw) },
    });
    // A chave completa só é exibida agora; no banco fica apenas o hash.
    return { id: created.id, name, scopes, prefix: created.prefix, key: raw, createdAt: created.createdAt };
  }

  list(userId: string) {
    return this.prisma.apiKey.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, prefix: true, scopes: true, lastUsedAt: true, revokedAt: true, createdAt: true },
    });
  }

  async revoke(userId: string, id: string): Promise<void> {
    const res = await this.prisma.apiKey.updateMany({ where: { id, userId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (res.count === 0) throw new NotFoundException();
  }

  /** Autentica uma chave de API. Retorna null se inválida/revogada/usuário bloqueado. */
  async authenticate(raw: string): Promise<AuthUser | null> {
    if (!/^zp_(live|test)_[A-Za-z0-9_-]{40,}$/.test(raw)) return null;
    const key = await this.prisma.apiKey.findUnique({ where: { keyHash: sha256Hex(raw) }, include: { user: true } });
    if (!key || key.revokedAt || key.user.status !== 'ACTIVE') return null;
    if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000) {
      void this.prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
    }
    return { id: key.userId, email: key.user.email, role: key.user.role, via: 'apikey', scopes: key.scopes };
  }
}
