import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma, User } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../config/prisma.service';
import { EnvService } from '../../config/env';
import { AuditService } from '../audit/audit.service';
import { isValidCpf, maskDocument, normalizePhone, onlyDigits } from '../../common/br';
import { generateAccountNumber } from '../../common/account-number';
import { isReservedHandle, isValidHandle, suggestHandle } from '../../common/handle';
import {
  decrypt,
  encrypt,
  hashPassword,
  randomToken,
  sha256Hex,
  verifyPassword,
} from '../../common/security/crypto';
import { generateTotpSecret, otpauthUrl, verifyTotp } from '../../common/security/totp';
import { DomainError, StepUpRequiredError } from '../../common/http/errors';
import type { ClientInfo } from '../../common/http/decorators';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
export interface RegisterInput {
  name: string;
  email: string;
  document: string;
  password: string;
  phone?: string;
  /** Apelido opcional (@usuario). Se ausente, é gerado a partir do nome. */
  handle?: string;
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: PublicUser;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  handle?: string;
  documentMasked: string;
  role: string;
  totpEnabled: boolean;
  accountNumber?: string;
}

@Injectable()
export class AuthService {
  /** Hash descartável: gasta o mesmo tempo de CPU quando o e-mail não existe (evita enumeração por timing). */
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly envService: EnvService,
    private readonly audit: AuditService,
  ) {}

  private get env() {
    return this.envService.env;
  }

  toPublic(user: User, accountNumber?: string): PublicUser {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      handle: user.handle ?? undefined,
      documentMasked: maskDocument(user.document),
      role: user.role,
      totpEnabled: user.totpEnabled,
      accountNumber,
    };
  }

  // ---------- Cadastro ----------

  async register(input: RegisterInput, client: ClientInfo): Promise<PublicUser> {
    const document = onlyDigits(input.document);
    if (!isValidCpf(document)) throw new BadRequestException('CPF inválido');
    const phone = input.phone ? normalizePhone(input.phone) : null;
    if (input.phone && !phone) throw new BadRequestException('Telefone inválido');
    const email = input.email.trim().toLowerCase();

    const requested = input.handle?.trim().replace(/^@/, '').toLowerCase();
    if (requested && (!isValidHandle(requested) || isReservedHandle(requested))) {
      throw new BadRequestException('Apelido inválido: use 3 a 20 letras minúsculas, números ou _');
    }

    const passwordHash = await hashPassword(input.password);
    for (let attempt = 0; attempt < 8; attempt++) {
      // Apelido escolhido: se já existir, avisa. Gerado: tenta de novo com sufixo numérico.
      const handle = requested ?? suggestHandle(input.name, attempt > 0);
      try {
        const user = await this.prisma.user.create({
          data: {
            name: input.name.trim(),
            email,
            document,
            handle,
            phone,
            passwordHash,
            wallet: { create: { kind: 'CUSTOMER', accountNumber: generateAccountNumber() } },
          },
          include: { wallet: true },
        });
        await this.audit.log({ userId: user.id, action: 'auth.register', entity: 'User', entityId: user.id, ip: client.ip, userAgent: client.userAgent });
        return this.toPublic(user, user.wallet?.accountNumber);
      } catch (e) {
        const err = e as Prisma.PrismaClientKnownRequestError;
        if (err.code !== 'P2002') throw e;
        const target = String(err.meta?.target ?? '');
        if (target.includes('accountNumber')) continue; // colisão rara: gera outro número
        if (target.includes('handle')) {
          if (requested) throw new ConflictException('Este apelido já está em uso');
          continue; // gerado automaticamente: tenta outro sufixo
        }
        // Mesma resposta para e-mail ou CPF já cadastrados (não revela qual).
        throw new ConflictException('Já existe uma conta com estes dados');
      }
    }
    throw new ConflictException('Não foi possível criar a conta, tente novamente');
  }

  // ---------- Login / sessão ----------

  async login(email: string, password: string, totpCode: string | undefined, client: ClientInfo): Promise<Session> {
    const user = await this.prisma.user.findUnique({ where: { email: email.trim().toLowerCase() }, include: { wallet: true } });
    this.dummyHash ??= hashPassword(randomToken(16));
    const passwordOk = await verifyPassword(password, user?.passwordHash ?? (await this.dummyHash));

    if (!user || user.status !== 'ACTIVE') {
      await this.audit.log({ action: 'auth.login.failed', ip: client.ip, userAgent: client.userAgent, metadata: { reason: 'unknown_or_blocked' } });
      throw new UnauthorizedException('E-mail ou senha inválidos');
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new DomainError('ACCOUNT_LOCKED', 'Muitas tentativas. Tente novamente em alguns minutos.', 429);
    }
    if (!passwordOk) {
      await this.registerFailedLogin(user, client, 'bad_password');
      throw new UnauthorizedException('E-mail ou senha inválidos');
    }

    if (user.totpEnabled) {
      if (!totpCode) throw new DomainError('TWO_FACTOR_CODE_REQUIRED', 'Informe o código do autenticador', 401);
      try {
        await this.consumeTotp(user, totpCode, 401);
      } catch (e) {
        await this.registerFailedLogin(user, client, 'bad_totp');
        throw e;
      }
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null } });
    await this.audit.log({ userId: user.id, action: 'auth.login', ip: client.ip, userAgent: client.userAgent });
    return this.issueSession(user, user.wallet?.accountNumber, randomUUID(), client);
  }

  /** Conta a tentativa errada e bloqueia a conta por LOCK_MINUTES ao atingir o limite. */
  private async registerFailedLogin(user: User, client: ClientInfo, reason: string): Promise<void> {
    const failed = user.failedLogins + 1;
    await this.prisma.user.update({
      where: { id: user.id },
      data: failed >= MAX_FAILED_LOGINS
        ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) }
        : { failedLogins: failed },
    });
    await this.audit.log({ userId: user.id, action: 'auth.login.failed', ip: client.ip, userAgent: client.userAgent, metadata: { reason } });
  }

  async refresh(rawToken: string | undefined, client: ClientInfo): Promise<Session> {
    if (!rawToken) throw new UnauthorizedException();
    const token = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256Hex(rawToken) }, include: { user: { include: { wallet: true } } } });
    if (!token) throw new UnauthorizedException();

    if (token.revokedAt) {
      // Reuso de token já rotacionado = possível roubo: derruba a família inteira.
      await this.prisma.refreshToken.updateMany({ where: { familyId: token.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log({ userId: token.userId, action: 'auth.refresh.reuse_detected', ip: client.ip, userAgent: client.userAgent });
      throw new UnauthorizedException();
    }
    if (token.expiresAt < new Date() || token.user.status !== 'ACTIVE') throw new UnauthorizedException();

    // Rotação atômica: só uma requisição consegue revogar o token.
    const revoked = await this.prisma.refreshToken.updateMany({ where: { id: token.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (revoked.count !== 1) throw new UnauthorizedException();
    return this.issueSession(token.user, token.user.wallet?.accountNumber, token.familyId, client);
  }

  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    await this.prisma.refreshToken.updateMany({ where: { tokenHash: sha256Hex(rawToken), revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async revokeAllSessions(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private async issueSession(user: User, accountNumber: string | undefined, familyId: string, client: ClientInfo): Promise<Session> {
    const accessToken = await this.jwt.signAsync({ sub: user.id, role: user.role }, { expiresIn: this.env.accessTtlSeconds });
    const refreshToken = randomToken(48);
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: sha256Hex(refreshToken),
        familyId,
        expiresAt: new Date(Date.now() + this.env.refreshTtlDays * 86_400_000),
        userAgent: client.userAgent,
        ip: client.ip,
      },
    });
    return { accessToken, refreshToken, expiresIn: this.env.accessTtlSeconds, user: this.toPublic(user, accountNumber) };
  }

  async me(userId: string): Promise<PublicUser> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { wallet: true } });
    return this.toPublic(user, user.wallet?.accountNumber);
  }

  // ---------- 2FA (TOTP) ----------

  async setupTotp(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.totpEnabled) throw new ConflictException('2FA já está ativo');
    const secret = generateTotpSecret();
    await this.prisma.user.update({ where: { id: userId }, data: { totpSecretEnc: encrypt(secret, this.env.encryptionKey) } });
    return { secret, otpauthUrl: otpauthUrl(secret, user.email) };
  }

  async enableTotp(userId: string, code: string, client: ClientInfo): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.totpEnabled || !user.totpSecretEnc) throw new BadRequestException('Inicie a configuração do 2FA primeiro');
    await this.consumeTotp(user, code, 400, true);
    await this.prisma.user.update({ where: { id: userId }, data: { totpEnabled: true } });
    await this.audit.log({ userId, action: 'auth.2fa.enable', ip: client.ip, userAgent: client.userAgent });
  }

  async disableTotp(userId: string, password: string, code: string, client: ClientInfo): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.totpEnabled) throw new BadRequestException('2FA não está ativo');
    if (!(await verifyPassword(password, user.passwordHash))) throw new UnauthorizedException('Senha incorreta');
    await this.consumeTotp(user, code, 400);
    await this.prisma.user.update({ where: { id: userId }, data: { totpEnabled: false, totpSecretEnc: null, totpLastStep: null } });
    await this.audit.log({ userId, action: 'auth.2fa.disable', ip: client.ip, userAgent: client.userAgent });
  }

  /**
   * Autorização reforçada para movimentar dinheiro: exige 2FA ativo e um código válido, de uso único.
   * Desative com REQUIRE_2FA_FOR_PAYMENTS=false apenas em desenvolvimento.
   */
  async assertStepUp(userId: string, code: string | undefined): Promise<void> {
    if (!this.env.require2faForPayments) return;
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.totpEnabled || !user.totpSecretEnc) throw new StepUpRequiredError('TWO_FACTOR_SETUP_REQUIRED');
    if (!code) throw new StepUpRequiredError('TWO_FACTOR_CODE_REQUIRED');
    await this.consumeTotp(user, code, 403);
  }

  /** Valida o código e grava o passo usado (anti-replay, atômico). */
  private async consumeTotp(user: User, code: string, _status: number, allowPending = false): Promise<void> {
    if (!user.totpSecretEnc || (!user.totpEnabled && !allowPending)) throw new StepUpRequiredError('TWO_FACTOR_CODE_INVALID');
    const step = verifyTotp(decrypt(user.totpSecretEnc, this.env.encryptionKey), code);
    if (step === null) throw new StepUpRequiredError('TWO_FACTOR_CODE_INVALID');
    const res = await this.prisma.user.updateMany({
      where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: BigInt(step) } }] },
      data: { totpLastStep: BigInt(step) },
    });
    if (res.count !== 1) throw new StepUpRequiredError('TWO_FACTOR_CODE_INVALID');
  }
}
