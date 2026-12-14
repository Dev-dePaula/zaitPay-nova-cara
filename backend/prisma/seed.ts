/**
 * Seed de DESENVOLVIMENTO: cria carteira de liquidação e dois clientes de demonstração.
 * Não cria saldo: use POST /sandbox/topup (PSP sandbox) para simular entrada de dinheiro.
 * Recusa rodar em produção.
 */
import { PrismaClient } from '@prisma/client';
import { generateAccountNumber } from '../src/common/account-number';
import { hashPassword } from '../src/common/security/crypto';

const prisma = new PrismaClient();

const DEMO_PASSWORD = process.env.SEED_PASSWORD ?? 'Demo#12345678';

const customers = [
  { name: 'Ana Demonstração', email: 'ana@demo.zaitpay.test', document: '52998224725', phone: '+5511912345678' },
  { name: 'Bruno Demonstração', email: 'bruno@demo.zaitpay.test', document: '11144477735', phone: '+5521987654321' },
];

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('Seed não pode rodar em produção');

  if (!(await prisma.wallet.findFirst({ where: { kind: 'SETTLEMENT' } }))) {
    await prisma.wallet.create({ data: { kind: 'SETTLEMENT', accountNumber: 'SETTLEMENT' } });
  }
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  for (const c of customers) {
    if (await prisma.user.findUnique({ where: { email: c.email } })) continue;
    await prisma.user.create({
      data: { ...c, passwordHash, wallet: { create: { kind: 'CUSTOMER', accountNumber: generateAccountNumber() } } },
    });
    console.log(`[seed] ${c.email} criado`);
  }
  console.log(`[seed] pronto. Senha dos clientes demo: ${DEMO_PASSWORD}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
