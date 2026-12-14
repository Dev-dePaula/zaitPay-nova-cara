import test from 'node:test';
import assert from 'node:assert/strict';
import { generateAccountNumber, isValidAccountNumber, accountDv } from '../src/common/account-number.ts';
import { isPrivateIp, assertSafeWebhookUrl, UnsafeUrlError } from '../src/common/ssrf.ts';
import { classifyPixKey, generateEndToEndId } from '../src/modules/pix/pix-key.ts';
import { isValidHandle, suggestHandle, isReservedHandle } from '../src/common/handle.ts';
import { periodRange } from '../src/common/period.ts';
import { loadEnv } from '../src/config/env.core.ts';

test('Número da conta: geração e dígito verificador', () => {
  for (let i = 0; i < 200; i++) assert.equal(isValidAccountNumber(generateAccountNumber()), true);
  const n = generateAccountNumber();
  const [base, dv] = n.split('-');
  const wrong = `${base}-${(Number(dv) + 1) % 10}`;
  assert.equal(isValidAccountNumber(wrong), false);
  assert.equal(isValidAccountNumber('1234'), false);
  assert.equal(typeof accountDv('12345678'), 'number');
});

test('SSRF: IPs privados bloqueados', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1']) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) {
    assert.equal(isPrivateIp(ip), false, ip);
  }
});

test('SSRF: validação de URL de webhook', async () => {
  const prod = { production: true, allowPrivate: false };
  await assert.rejects(assertSafeWebhookUrl('http://example.com/hook', prod), UnsafeUrlError);
  await assert.rejects(assertSafeWebhookUrl('https://user:pw@example.com/', prod), UnsafeUrlError);
  await assert.rejects(assertSafeWebhookUrl('https://127.0.0.1/hook', prod), UnsafeUrlError);
  await assert.rejects(assertSafeWebhookUrl('https://[::1]/hook', prod), UnsafeUrlError);
  await assert.rejects(assertSafeWebhookUrl('https://169.254.169.254/latest/meta-data', prod), UnsafeUrlError);
  await assert.rejects(assertSafeWebhookUrl('ftp://example.com', prod), UnsafeUrlError);
  await assert.rejects(assertSafeWebhookUrl('não é url', prod), UnsafeUrlError);
  // em desenvolvimento com allowPrivate, localhost é aceito; em produção nunca
  await assert.doesNotReject(assertSafeWebhookUrl('http://localhost:4000/hook', { production: false, allowPrivate: true }));
  await assert.rejects(assertSafeWebhookUrl('http://localhost:4000/hook', { production: true, allowPrivate: true }), UnsafeUrlError);
  await assert.doesNotReject(assertSafeWebhookUrl('https://8.8.8.8/hook', prod));
});

test('Chaves Pix: classificação', () => {
  assert.deepEqual(classifyPixKey(' Fulano@Mail.COM '), { type: 'EMAIL', value: 'fulano@mail.com' });
  assert.deepEqual(classifyPixKey('529.982.247-25'), { type: 'CPF', value: '52998224725' });
  assert.deepEqual(classifyPixKey('+55 (11) 91234-5678'), { type: 'PHONE', value: '+5511912345678' });
  assert.deepEqual(classifyPixKey('123E4567-E89B-12D3-A456-426614174000'), { type: 'EVP', value: '123e4567-e89b-12d3-a456-426614174000' });
  assert.equal(classifyPixKey('11912345678'.slice(0, 5)), null);
  assert.equal(classifyPixKey('+1 202 555 0100'), null);
  assert.equal(classifyPixKey('a@b'), null);
  assert.equal(classifyPixKey(''), null);
});

test('EndToEndId: 32 caracteres e formato do SPI', () => {
  const id = generateEndToEndId('12345678', new Date(Date.UTC(2026, 11, 14, 16, 5)));
  assert.equal(id.length, 32);
  assert.match(id, /^E12345678202612141605[A-Za-z0-9]{11}$/);
  assert.notEqual(id, generateEndToEndId('12345678'));
  assert.throws(() => generateEndToEndId('123'));
});

test('Env: falha rápido em configuração insegura', () => {
  const good = {
    DATABASE_URL: 'postgresql://x',
    JWT_SECRET: 'x'.repeat(32),
    ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    PSP_WEBHOOK_SECRET: 'secret',
  } as NodeJS.ProcessEnv;
  assert.equal(loadEnv(good).pspProvider, 'sandbox');
  assert.throws(() => loadEnv({ ...good, JWT_SECRET: 'curta' }), /JWT_SECRET/);
  assert.throws(() => loadEnv({ ...good, ENCRYPTION_KEY: 'abc' }), /ENCRYPTION_KEY/);
  assert.throws(() => loadEnv({ ...good, NODE_ENV: 'production' }), /sandbox/);
  assert.doesNotThrow(() => loadEnv({ ...good, NODE_ENV: 'production', PSP_PROVIDER: 'meupsp' }));
  assert.throws(() => loadEnv({} as NodeJS.ProcessEnv), /obrigatória/);
});

test('Apelido (@handle): validação e sugestão', () => {
  assert.equal(isValidHandle('ana_demo'), true);
  assert.equal(isValidHandle('Ana'), false);
  assert.equal(isValidHandle('ab'), false);
  assert.equal(isValidHandle('a'.repeat(21)), false);
  assert.equal(isValidHandle('com espaco'), false);
  assert.equal(suggestHandle('João da Silva'), 'joao_silva');
  assert.equal(suggestHandle('Maria'), 'maria');
  assert.equal(suggestHandle('Zé'), 'ze0');
  assert.ok(isValidHandle(suggestHandle('Ana Souza', true)));
  assert.equal(isValidHandle(suggestHandle('!!!')), true);
  assert.equal(isReservedHandle('admin'), true);
  assert.equal(isValidHandle(suggestHandle('Admin')), true);
  assert.equal(isReservedHandle(suggestHandle('Admin')), false);
});

test('Períodos 7d, 90d e all', () => {
  const now = Date.UTC(2026, 11, 14, 16, 0, 0);
  assert.equal(periodRange('7d', now).from.toISOString(), '2026-12-08T03:00:00.000Z');
  assert.equal(periodRange('90d', now).from.toISOString(), '2026-09-16T03:00:00.000Z');
  assert.equal(periodRange('all', now).from.getTime(), 0);
  assert.equal(periodRange('all', now).to.toISOString(), '2026-12-15T03:00:00.000Z');
});
