// Testes unitários das regras puras. Rodam sem dependências: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { crc16, buildBrCode } from '../src/common/brcode.ts';
import { isValidCpf, maskDocument, normalizePhone } from '../src/common/br.ts';
import { base32Encode, totpAt, verifyTotp, generateTotpSecret } from '../src/common/security/totp.ts';
import {
  hashPassword,
  verifyPassword,
  encrypt,
  decrypt,
  hmacSha256Hex,
  randomAlnum,
} from '../src/common/security/crypto.ts';
import { toCents, formatBRL } from '../src/common/money.ts';
import { periodRange } from '../src/common/period.ts';
import {
  assertBalancedLegs,
  reverseLegs,
  signedDelta,
  sortLegsForLocking,
} from '../src/modules/ledger/ledger.rules.ts';

test('CRC16/CCITT-FALSE vetor padrão', () => {
  assert.equal(crc16('123456789'), '29B1');
});

test('BR Code: estrutura, valor e CRC consistentes', () => {
  const code = buildBrCode({
    key: 'a1b2c3d4-0000-4000-8000-000000000000',
    amountCents: 1050n,
    merchantName: 'ZaitPay Ltda',
    merchantCity: 'São Paulo',
    txid: 'ABC123xyz',
  });
  assert.ok(code.startsWith('000201010212'));
  assert.ok(code.includes('540510.50'));
  assert.ok(code.includes('br.gov.bcb.pix'));
  assert.ok(code.includes('6009Sao Paulo'));
  const body = code.slice(0, -4);
  assert.equal(code.slice(-4), crc16(body));
  assert.throws(() => buildBrCode({ key: 'k', merchantName: 'x', merchantCity: 'y', txid: 'bad txid!' }));
});

test('CPF', () => {
  assert.equal(isValidCpf('529.982.247-25'), true);
  assert.equal(isValidCpf('111.111.111-11'), false);
  assert.equal(isValidCpf('529.982.247-26'), false);
  assert.equal(maskDocument('52998224725'), '***.982.247-**');
  assert.equal(normalizePhone('(11) 91234-5678'), '+5511912345678');
  assert.equal(normalizePhone('123'), null);
});

test('TOTP: vetores da RFC 6238 (SHA1)', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(totpAt(secret, 59_000), '287082');
  assert.equal(totpAt(secret, 1_111_111_109_000), '081804');
  assert.equal(totpAt(secret, 2_000_000_000_000), '279037');
});

test('TOTP: janela de tolerância e rejeição', () => {
  const secret = generateTotpSecret();
  const now = 1_700_000_000_000;
  const code = totpAt(secret, now);
  assert.notEqual(verifyTotp(secret, code, now), null);
  assert.notEqual(verifyTotp(secret, code, now + 30_000), null); // 1 passo depois
  assert.equal(verifyTotp(secret, code, now + 120_000), null); // 4 passos depois
  assert.equal(verifyTotp(secret, '12345', now), null);
  assert.equal(verifyTotp(secret, 'abcdef', now), null);
});

test('Senha scrypt e criptografia AES-GCM', async () => {
  const h = await hashPassword('Segredo#123');
  assert.equal(await verifyPassword('Segredo#123', h), true);
  assert.equal(await verifyPassword('errada', h), false);
  assert.equal(await verifyPassword('x', 'lixo'), false);

  const key = Buffer.alloc(32, 7);
  const enc = encrypt('JBSWY3DPEHPK3PXP', key);
  assert.equal(decrypt(enc, key), 'JBSWY3DPEHPK3PXP');
  assert.throws(() => decrypt(enc, Buffer.alloc(32, 8)));
  const tampered = enc.slice(0, -2) + (enc.endsWith('A') ? 'B' : 'A') + enc.slice(-1);
  assert.throws(() => decrypt(tampered, key));
});

test('HMAC e tokens aleatórios', () => {
  assert.equal(
    hmacSha256Hex('key', 'The quick brown fox jumps over the lazy dog'),
    'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8',
  );
  const a = randomAlnum(25);
  assert.match(a, /^[A-Za-z0-9]{25}$/);
  assert.notEqual(a, randomAlnum(25));
});

test('Dinheiro', () => {
  assert.equal(toCents(1050), 1050n);
  assert.throws(() => toCents(0));
  assert.throws(() => toCents(10.5));
  assert.throws(() => toCents(-1));
  assert.throws(() => toCents('12a'));
  assert.equal(formatBRL(123456789n), 'R$ 1.234.567,89');
  assert.equal(formatBRL(5n), 'R$ 0,05');
});

test('Períodos em UTC-3', () => {
  // 2026-12-14 13:00 em São Paulo = 16:00 UTC
  const now = Date.UTC(2026, 11, 14, 16, 0, 0);
  const today = periodRange('today', now);
  assert.equal(today.from.toISOString(), '2026-12-14T03:00:00.000Z');
  assert.equal(today.to.toISOString(), '2026-12-15T03:00:00.000Z');
  assert.equal(periodRange('yesterday', now).from.toISOString(), '2026-12-13T03:00:00.000Z');
  assert.equal(periodRange('month', now).from.toISOString(), '2026-12-01T03:00:00.000Z');
  assert.equal(periodRange('last_month', now).from.toISOString(), '2026-11-01T03:00:00.000Z');
  assert.equal(periodRange('last_month', now).to.toISOString(), '2026-12-01T03:00:00.000Z');
  assert.equal(periodRange('30d', now).from.toISOString(), '2026-11-15T03:00:00.000Z');
  // 01:00 UTC de 15/12 ainda é dia 14 em São Paulo (22:00)
  const late = Date.UTC(2026, 11, 15, 1, 0, 0);
  assert.equal(periodRange('today', late).from.toISOString(), '2026-12-14T03:00:00.000Z');
});

test('Ledger: validação de pernas', () => {
  const ok = [
    { walletId: 'a', direction: 'DEBIT' as const, amount: 100n },
    { walletId: 'b', direction: 'CREDIT' as const, amount: 100n },
  ];
  assert.doesNotThrow(() => assertBalancedLegs(ok));
  assert.throws(() => assertBalancedLegs([ok[0]]));
  assert.throws(() => assertBalancedLegs([ok[0], { ...ok[1], amount: 99n }]));
  assert.throws(() => assertBalancedLegs([ok[0], { ...ok[1], walletId: 'a' }]));
  assert.throws(() => assertBalancedLegs([{ ...ok[0], amount: 0n }, { ...ok[1], amount: 0n }]));
  assert.equal(signedDelta(ok[0]), -100n);
  assert.equal(signedDelta(ok[1]), 100n);
  const rev = reverseLegs(ok);
  assert.equal(rev[0].direction, 'CREDIT');
  assert.doesNotThrow(() => assertBalancedLegs(rev));
  assert.deepEqual(
    sortLegsForLocking([ok[1], ok[0]]).map((l) => l.walletId),
    ['a', 'b'],
  );
});
