# Manual da API ZaitPay

Base URL (dev): `http://localhost:3001` · Swagger interativo (somente fora de produção): `/docs`

## Autenticação

| Método | Como | Uso |
|---|---|---|
| **JWT** | `Authorization: Bearer <accessToken>` (15 min). Renove em `POST /auth/refresh` (cookie `zp_rt` httpOnly). | Aplicação web; acesso a todas as rotas do usuário. |
| **Chave de API** | `X-API-Key: zp_test_…` / `zp_live_…` | Integrações. Somente rotas com escopo; **nunca** envia dinheiro nem gerencia chaves. |

Escopos: `balance:read` · `statement:read` · `charges:read` · `charges:write`.

## Convenções

- **Valores**: inteiros em **centavos** (`"amountCents": 1050` = R$ 10,50).
- **Idempotência**: `POST /pix/send` e `POST /transfers` exigem `Idempotency-Key` (8–80 caracteres). Reenviar a mesma chave devolve o resultado original (`replayed: true`). Mesma chave com dados diferentes → `409 IDEMPOTENCY_KEY_REUSED`.
- **Erros**: `{ "statusCode": 422, "code": "INSUFFICIENT_FUNDS", "message": "Saldo insuficiente" }`. Códigos: `INSUFFICIENT_FUNDS`, `DAILY_LIMIT_EXCEEDED`, `IDEMPOTENCY_KEY_REUSED`, `TWO_FACTOR_SETUP_REQUIRED`, `TWO_FACTOR_CODE_REQUIRED`, `TWO_FACTOR_CODE_INVALID`, `ACCOUNT_LOCKED`.
- **Paginação**: `?limit=` (máx. 100) e `?cursor=`; a resposta traz `nextCursor` (ou `null`).
- **Rate limit**: 120 req/min por IP; rotas sensíveis têm limites menores (`429`).

## Endpoints

### Auth
| | Rota | Descrição |
|---|---|---|
| POST | `/auth/register` | `{ name, email, document(CPF), password, phone? }` |
| POST | `/auth/login` | `{ email, password, totpCode? }` → `{ accessToken, expiresIn, user }` + cookie. Com 2FA ativo sem código → `401 TWO_FACTOR_CODE_REQUIRED` |
| POST | `/auth/refresh` | Rotaciona o refresh token (cookie). Reuso de token antigo derruba todas as sessões da família. |
| POST | `/auth/logout` | |
| GET | `/auth/me` | |
| POST | `/auth/2fa/setup` · `/auth/2fa/enable` `{code}` · `/auth/2fa/disable` `{code,password}` | |

### Conta
| | Rota | Escopo API |
|---|---|---|
| GET | `/accounts/me` → `{ accountNumber, balanceCents, status }` | `balance:read` |
| GET | `/accounts/me/summary?period=today\|yesterday\|7d\|30d\|90d\|month\|last_month\|all` ou `?from=&to=` (ISO) | Retorna entradas, saídas, resultado, `inflowCount` e `averageInflowCents` (ticket médio) |
| GET | `/accounts/me/statement?limit&cursor&from&to&direction=DEBIT\|CREDIT` | `statement:read` |
| GET | `/accounts/me/statement.csv?from&to` | — |

### Pix
| | Rota | Descrição |
|---|---|---|
| GET/POST/DELETE | `/pix/keys` · `/pix/keys/:id` | `POST { type: CPF\|EMAIL\|PHONE\|EVP }` |
| POST | `/pix/resolve` | `{ key }` → nome e CPF mascarado do destinatário |
| POST | `/pix/send` | `{ key, amountCents, description?, totpCode }` + `Idempotency-Key`. Resposta: `status` `COMPLETED` \| `PENDING` \| `FAILED` |
| GET | `/pix/payments` | Pix enviados a outros bancos |

### Transferências
| | Rota | Descrição |
|---|---|---|
| POST | `/transfers/resolve` | `{ recipient }` (nº da conta `12345678-9`, e-mail ou CPF) |
| POST | `/transfers` | `{ recipient, amountCents, description?, totpCode }` + `Idempotency-Key` |

### Cobranças
| | Rota | Escopo API |
|---|---|---|
| POST | `/charges` `{ amountCents, description?, expiresInMinutes?(1–10080), externalRef? }` | `charges:write` |
| GET | `/charges?status=&limit&cursor` · `/charges/:id` | `charges:read` |
| POST | `/charges/:id/cancel` | `charges:write` |

`externalRef` torna a criação **idempotente por integrador**: repetir a mesma referência devolve a cobrança existente (valor diferente → `409`). A cobrança traz `brcode` (Pix copia-e-cola) para gerar o QR Code.

### Chaves de API e Webhooks (somente JWT)
`GET/POST /api-keys` · `DELETE /api-keys/:id` · `GET /api-keys/scopes`
`GET/POST /webhook-endpoints` · `PATCH/DELETE /webhook-endpoints/:id` · `POST /webhook-endpoints/:id/test` · `GET /webhook-endpoints/:id/deliveries` · `GET /webhook-deliveries?status=&q=&limit=` (extrato de envios + contadores) · `POST /webhook-deliveries/:id/retry` (reenvia entrega FAILED) · `GET /webhook-endpoints/events`

A chave de API e o segredo do webhook são exibidos **uma única vez**, na criação.

### Administração (papel ADMIN)
`GET /admin/users` · `PATCH /admin/users/:id/status` `{ status: ACTIVE\|BLOCKED }` · `GET /admin/reconciliation` · `GET /admin/audit-logs`

### Sandbox (somente com `PSP_PROVIDER=sandbox`)
`POST /sandbox/topup { amountCents }` · `POST /sandbox/charges/:id/simulate-payment`

## Webhooks

Eventos: `pix.received` · `pix.sent` · `pix.failed` · `charge.paid` · `charge.expired` · `transfer.sent` · `transfer.received` · `webhook.test`

Corpo:
```json
{
  "id": "uuid-da-entrega",
  "event": "charge.paid",
  "createdAt": "2026-12-14T16:00:00.000Z",
  "data": { "chargeId": "…", "txid": "…", "externalRef": "pedido-123", "amountCents": 1050, "endToEndId": "E…", "payerName": "Fulano" }
}
```

Cabeçalhos: `X-ZaitPay-Event`, `X-ZaitPay-Delivery`, `X-ZaitPay-Timestamp` (segundos), `X-ZaitPay-Signature: v1=<hex>`.

**Validação** (Node.js):
```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(rawBody, headers, secret) {
  const ts = headers['x-zaitpay-timestamp'];
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;           // anti-replay
  const expected = createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  const given = String(headers['x-zaitpay-signature']).replace(/^v1=/, '');
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
```
Use o **corpo bruto** (antes de fazer `JSON.parse`). Responda `2xx` em até 5 s. Falhas são reenviadas após 1 min, 5 min, 30 min, 2 h, 6 h e 24 h (máx. 7 tentativas); a mesma entrega pode chegar mais de uma vez — use o campo `id` para deduplicar. Em produção a URL precisa ser **https** e não pode resolver para IP privado; redirecionamentos não são seguidos.

## Exemplo: criar e consultar uma cobrança com chave de API

```bash
curl -X POST http://localhost:3001/charges \
  -H "X-API-Key: zp_test_..." -H "Content-Type: application/json" \
  -d '{"amountCents": 4990, "description": "Pedido 123", "externalRef": "pedido-123", "expiresInMinutes": 30}'
```

## Eventos do parceiro (PSP → ZaitPay)

`POST /psp/webhooks/:provider` autenticado por assinatura HMAC sobre o corpo bruto. Eventos normalizados pelo adapter: `pix.received`, `pix.sent.completed`, `pix.sent.failed`. Duplicatas são descartadas por `(provider, eventId)`; se o processamento falhar a API responde `500` para o parceiro reenviar.


## Apelido (@handle)
`POST /auth/register` aceita `handle` opcional (3–20, `[a-z0-9_]`); sem ele é gerado. `/accounts/me` retorna `handle`, `dailyOutLimitCents` e `usedTodayCents`. `POST /transfers/resolve` e `POST /transfers` aceitam `@apelido`, e-mail, CPF ou nº da conta.
