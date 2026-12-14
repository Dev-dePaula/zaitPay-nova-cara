// Aplica prisma/constraints.sql (blocos separados por "-- @@").
// Uso: node prisma/apply-sql.mjs
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const sql = readFileSync(join(here, 'constraints.sql'), 'utf8');
const blocks = sql
  .split(/^-- @@\s*$/m)
  .map((b) => b.trim())
  .filter(Boolean);

const prisma = new PrismaClient();
try {
  for (const block of blocks) {
    await prisma.$executeRawUnsafe(block);
  }
  console.log(`[apply-sql] ${blocks.length} blocos aplicados.`);
} finally {
  await prisma.$disconnect();
}
