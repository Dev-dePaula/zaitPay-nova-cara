export interface Env {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  databaseUrl: string;
  jwtSecret: string;
  accessTtlSeconds: number;
  refreshTtlDays: number;
  encryptionKey: Buffer;
  corsOrigins: string[];
  cookieSecure: boolean;
  require2faForPayments: boolean;
  dailyOutLimitCents: bigint;
  pspProvider: string;
  pspWebhookSecret: string;
  pspIspb: string;
  merchantName: string;
  merchantCity: string;
  webhookAllowPrivate: boolean;
  adminEmail?: string;
  adminPassword?: string;
}

function bool(v: string | undefined, def: boolean): boolean {
  return v === undefined ? def : ['1', 'true', 'yes'].includes(v.toLowerCase());
}

/** Lê e valida as variáveis de ambiente. Falha rápido (na subida) se algo crítico estiver errado. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const nodeEnv = source.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';
  const errors: string[] = [];
  const need = (key: string): string => {
    const v = source[key];
    if (!v) errors.push(`${key} é obrigatória`);
    return v ?? '';
  };

  const jwtSecret = need('JWT_SECRET');
  if (jwtSecret && jwtSecret.length < 32) errors.push('JWT_SECRET deve ter ao menos 32 caracteres');

  const encryptionKey = Buffer.from(need('ENCRYPTION_KEY'), 'base64');
  if (encryptionKey.length !== 32) errors.push('ENCRYPTION_KEY deve ser 32 bytes em base64 (openssl rand -base64 32)');

  const pspProvider = source.PSP_PROVIDER ?? 'sandbox';
  if (isProduction && pspProvider === 'sandbox' && !bool(source.ALLOW_SANDBOX_IN_PRODUCTION, false)) {
    errors.push('PSP_PROVIDER=sandbox não é permitido em produção (defina um PSP real)');
  }
  const pspWebhookSecret = need('PSP_WEBHOOK_SECRET');

  if (errors.length) {
    throw new Error(`Configuração inválida:\n - ${errors.join('\n - ')}`);
  }

  return {
    nodeEnv,
    isProduction,
    port: Number(source.PORT ?? 3001),
    databaseUrl: need('DATABASE_URL'),
    jwtSecret,
    accessTtlSeconds: Number(source.JWT_ACCESS_TTL_SECONDS ?? 900),
    refreshTtlDays: Number(source.REFRESH_TTL_DAYS ?? 30),
    encryptionKey,
    corsOrigins: (source.CORS_ORIGINS ?? 'http://localhost:3000').split(',').map((s) => s.trim()),
    cookieSecure: bool(source.COOKIE_SECURE, isProduction),
    require2faForPayments: bool(source.REQUIRE_2FA_FOR_PAYMENTS, true),
    dailyOutLimitCents: BigInt(source.DAILY_OUT_LIMIT_CENTS ?? '5000000'),
    pspProvider,
    pspWebhookSecret,
    pspIspb: source.PSP_ISPB ?? '00000000',
    merchantName: source.MERCHANT_NAME ?? 'ZAITPAY',
    merchantCity: source.MERCHANT_CITY ?? 'SAO PAULO',
    webhookAllowPrivate: bool(source.WEBHOOK_ALLOW_PRIVATE, false),
    adminEmail: source.ADMIN_EMAIL,
    adminPassword: source.ADMIN_PASSWORD,
  };
}
