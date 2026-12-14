# Arquitetura do ZaitPay

## 1. Entendimento do problema

Um banco digital que replica as funcionalidades de um produto de referência (conta, extrato, Pix, transferências, cobranças, API e webhooks), com identidade própria. A Fase 1 cobre o núcleo transacional; split, folha, cripto, crédito e investimentos ficam para a Fase 2.

O requisito dominante é **não perder, duplicar nem inventar dinheiro**. Tudo no desenho decorre disso.

## 2. Decisões arquiteturais

| Decisão | Alternativa | Por quê |
|---|---|---|
| **Monólito modular** (NestJS) | Microsserviços | Menos custo e menos pontos de falha numa Fase 1. Fronteiras por módulo (DDD) deixam a extração futura barata. Um ledger distribuído cedo demais é risco financeiro. |
| **PostgreSQL** como fonte única de verdade | Mongo/Dynamo | Precisamos de transações ACID, constraints e triggers para provar integridade. |
| **Ledger de partida dobrada** imutável | Coluna `saldo` editável | Auditável, reconciliável, estornos são lançamentos novos. |
| **Regras de integridade no banco** | Só na aplicação | Um bug na API não consegue criar saldo negativo nem lançamento desbalanceado. |
| **Arquitetura hexagonal para o PSP** | SDK do parceiro espalhado | Trocar/ter vários parceiros sem tocar no domínio. |
| **Outbox no Postgres** para webhooks e conciliação (`FOR UPDATE SKIP LOCKED`) | Redis/RabbitMQ | Atomicidade com o fato gerador e zero infraestrutura extra. Migrar para fila dedicada quando o volume exigir. |
| **Sem Redis na Fase 1** (YAGNI) | Redis para rate limit/cache | Rate limit em memória por instância. Ao escalar horizontalmente, trocar o storage do `ThrottlerModule` por Redis. |
| **scrypt** (nativo) para senhas | argon2/bcrypt | Sem dependência nativa para compilar; parâmetros fortes (N=2¹⁵). |
| **JWT curto (15 min) + refresh rotativo em cookie httpOnly** | JWT longo em localStorage | Mitiga XSS e roubo de token; reuso de refresh derruba a família inteira. |
| **Chaves de API nunca movimentam dinheiro** | Escopo de pagamento | Vazamento de uma chave não drena a conta. |

## 3. Fluxo geral

```mermaid
flowchart LR
  Web[Frontend Next.js] -->|JWT + cookie refresh| API
  Int[Integrador] -->|X-API-Key escopada| API
  subgraph API[API NestJS - monólito modular]
    Auth --> Accounts
    Transfers --> Ledger
    Pix --> Ledger
    Charges --> Pix
    Webhooks
    Admin
  end
  Ledger --> DB[(PostgreSQL)]
  Pix -->|PspPort| PSP[(Parceiro / PSP)]
  PSP -->|webhook assinado| Pix
  Webhooks -->|HMAC| Cliente[Servidor do cliente]
```

### Pix enviado para outro banco

```mermaid
sequenceDiagram
  participant U as Usuário
  participant A as API
  participant L as Ledger (Postgres)
  participant P as PSP
  U->>A: POST /pix/send (Idempotency-Key + TOTP)
  A->>P: resolveKey (nome/CPF mascarado)
  A->>L: TX: debita cliente / credita liquidação (PENDING) + cria PixPayment
  A->>P: sendPix(endToEndId)
  alt concluído
    A->>L: PixPayment=COMPLETED, ledger=POSTED, evento pix.sent
  else recusado
    A->>L: estorno (lançamento inverso), PixPayment=FAILED, evento pix.failed
  else timeout / desconhecido
    Note over A,P: NUNCA estorna. Job de conciliação consulta o PSP (e o webhook também resolve)
  end
```

O saldo é **reservado antes** de falar com o PSP, e só é devolvido quando há recusa **confirmada**. Em caso de dúvida (timeout) o dinheiro fica retido até a conciliação decidir — o erro seguro.

### Pix recebido / cobrança paga

PSP → `POST /psp/webhooks/:provider` (assinatura HMAC verificada sobre o corpo bruto) → deduplicação por `(provider, eventId)` → crédito idempotente por `endToEndId` → cobrança vira `PAID` → evento `charge.paid` ou `pix.received` na outbox. Pix sem destinatário identificável é registrado como `pix.unmatched` e aparece na conciliação do admin (dinheiro que chegou ao PSP e precisa de tratamento manual).

## 4. Modelo de dados

```mermaid
erDiagram
  User ||--o| Wallet : possui
  User ||--o{ PixKey : registra
  User ||--o{ Charge : emite
  User ||--o{ ApiKey : tem
  User ||--o{ WebhookEndpoint : configura
  User ||--o{ RefreshToken : sessoes
  Wallet ||--o{ LedgerEntry : movimenta
  LedgerTransaction ||--|{ LedgerEntry : "2+ pernas, soma zero"
  WebhookEndpoint ||--o{ WebhookDelivery : entregas
  User ||--o{ PixPayment : envia
```

Tabelas e propósito:

- **Wallet** — uma por cliente (`CUSTOMER`) + uma `SETTLEMENT`, que espelha o dinheiro dos clientes mantido no PSP (pode ficar negativa). `balance` em centavos, `version` incrementa a cada movimento.
- **LedgerTransaction / LedgerEntry** — cabeçalho e pernas (`DEBIT`/`CREDIT`). `balanceAfter` grava o saldo após cada perna (extrato sem recálculo). `idempotencyKey` único.
- **PixKey** — chaves registradas (`value` único e normalizado). **PixPayment** — Pix enviados a outros bancos (estado, `endToEndId`, estorno).
- **Charge** — cobranças (`txid` único, `brcode`, `externalRef` único por usuário → idempotência para integradores).
- **ApiKey** — só o hash SHA-256 e o prefixo; **WebhookEndpoint** — segredo cifrado com AES-256-GCM; **WebhookDelivery** — outbox com tentativas e próximo agendamento.
- **PspEvent** — deduplicação de eventos do parceiro. **AuditLog** — trilha append-only. **RefreshToken** — só o hash, com `familyId` para detectar reuso.

### Garantias no banco (`prisma/constraints.sql`)

| Garantia | Mecanismo |
|---|---|
| Saldo de cliente nunca negativo | `CHECK (kind <> 'CUSTOMER' OR balance >= 0)` |
| Toda transação soma zero | *constraint trigger* deferido na `LedgerEntry` |
| Lançamentos não podem ser alterados/apagados | trigger `BEFORE UPDATE OR DELETE` |
| `LedgerTransaction` só muda o `status` | trigger de guarda |
| Auditoria append-only | trigger |
| Valores positivos | `CHECK (amount > 0)` |

Estas regras foram **executadas e verificadas** num PostgreSQL 16 real, incluindo um teste de dois débitos concorrentes sobre o mesmo saldo (um passa, o outro é recusado).

## 5. Regras de negócio

1. Valores em centavos inteiros; máximo de R$ 10.000.000,00 por operação.
2. Enviar dinheiro (Pix, transferência) exige **2FA ativo** e um código **de uso único** (anti-replay). Reenvio com a mesma `Idempotency-Key` não exige novo código.
3. Limite diário de saídas (`DAILY_OUT_LIMIT_CENTS`, padrão R$ 50.000), checado **dentro** da transação com a carteira travada.
4. Conta bloqueada: não loga, sessões revogadas, carteira congelada (não envia; ainda pode receber).
5. Chave Pix só pode ser do próprio titular (CPF e e-mail da conta; celular cadastrado; aleatória). Máx. 5 por conta.
6. Cobrança: `PENDING → PAID | EXPIRED | CANCELED`. Pagamento de cobrança vencida/valor divergente é creditado como Pix comum (o dinheiro já chegou) e sinalizado.
7. Estorno só ocorre por recusa confirmada; é um novo lançamento inverso e a original vira `REVERSED`.
8. Login: 5 senhas erradas → bloqueio de 15 min; resposta igual para e-mail inexistente (anti-enumeração).

## 6. Casos de uso

Abrir conta · Entrar (com 2FA) · Ativar 2FA · Ver saldo e resumo · Consultar extrato / exportar CSV · Registrar chave Pix · Enviar Pix · Transferir entre contas · Criar cobrança e receber · Gerar chave de API · Cadastrar webhook e acompanhar entregas · (Admin) bloquear usuário, auditar, conciliar.

## 7. Segurança implementada

JWT HS256 (15 min) com issuer · refresh rotativo httpOnly/SameSite=Strict · scrypt · TOTP RFC 6238 verificado contra os vetores da RFC · AES-256-GCM para segredos · RBAC (`@Roles`) e escopos de API · Helmet + CORS restrito · rate limit global e por rota sensível · validação com `class-validator` (`whitelist` + `forbidNonWhitelisted`) · Prisma parametrizado (sem SQL injection; as consultas brutas usam `Prisma.sql`) · CSV com neutralização de fórmulas · **proteção SSRF** nos webhooks (bloqueia IPs privados/metadata, sem redirecionamento, revalidação a cada entrega) · assinatura HMAC nas entregas e nos eventos do PSP (comparação em tempo constante) · CSP e cabeçalhos no frontend · auditoria de ações sensíveis · dados pessoais mascarados nas respostas (CPF).

**LGPD:** minimização (CPF só em dígitos, mascarado nas respostas), trilha de auditoria, segredos cifrados. Pendentes para produção: política de retenção, canal do titular (acesso/exclusão), DPO e RIPD — veja `PRODUCAO.md`.

## 8. Riscos conhecidos

| Risco | Mitigação / pendência |
|---|---|
| Nenhum PSP real implementado | Obrigatório antes de dinheiro real. A API se recusa a subir em produção com o sandbox. |
| E-mail e celular não verificados | Chaves Pix de e-mail/celular dependem de verificação por código (Fase 2). |
| Sem KYC/antifraude/PLD | Requisitos regulatórios para operar; ver `PRODUCAO.md`. |
| Rate limit em memória | Com 2+ instâncias, usar Redis no `ThrottlerModule`. |
| DNS rebinding em webhooks | Reduzido por revalidação a cada entrega e sem redirects; para eliminar, fixar o IP resolvido na conexão ou usar um proxy de saída. |
| Segredos em variáveis de ambiente | Em produção, usar gerenciador de segredos (AWS/GCP Secret Manager) e rotação. |
| `prisma db push` no container | Em produção, usar `prisma migrate` com migrations versionadas (ver `PRODUCAO.md`). |

## 9. Boas práticas adotadas

Clean Architecture (domínio puro em `ledger.rules.ts`, adapters nas bordas) · SOLID · idempotência em tudo que move dinheiro · erros de domínio com códigos estáveis (`INSUFFICIENT_FUNDS`, `DAILY_LIMIT_EXCEEDED`, `TWO_FACTOR_CODE_INVALID`, …) · logs estruturados do Nest · falha rápida na configuração (`loadEnv`).

## 10. Deploy, monitoramento e escalabilidade

- **Deploy:** `docker compose` para um servidor único; para escala, imagens `api` e `web` atrás de um load balancer (ECS/Cloud Run/Kubernetes) com PostgreSQL gerenciado (RDS/Cloud SQL), backups diários + PITR. TLS no proxy (Nginx/Cloudflare). A API já confia em `X-Forwarded-For` (1 salto).
- **Monitoramento:** `/health` para probes; recomendado Prometheus/OpenTelemetry + Sentry; alertas em `/admin/reconciliation` (`healthy=false`, `stalePendingPix>0`, `unmatchedPix>0`) — esse endpoint deve ser consultado por um job a cada poucos minutos.
- **Escalabilidade:** a API é stateless (sessões no banco), então escala horizontalmente; os workers (`webhooks`, `reconciliação`, `expiração`) usam `SKIP LOCKED` e podem rodar em várias instâncias. Gargalo previsto: escrita no `Wallet` da carteira de liquidação (linha quente, atualizada a cada entrada/saída externa). Soluções quando necessário: fragmentar a liquidação em N sub-carteiras ou processar em lote.
- **Próximo gargalo de leitura:** extrato → réplica de leitura.

## 11. Próximos passos (Fase 2)

Adapter do PSP real · KYC/antifraude/PLD · verificação de e-mail/celular · recuperação de senha · Split · Folha de pagamento · Criptomoedas · Limite de crédito e empréstimos · Investimentos, Consórcio, Cofrinhos, Subcontas · notificações push/e-mail · testes de integração e e2e em CI · migrations versionadas.
