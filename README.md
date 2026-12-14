# ZaitPay — Banco digital (Fase 1)

Conta digital com **Pix, transferências, cobranças, extrato, chaves de API e webhooks**, painel administrativo e ledger de partida dobrada.

> **Status:** a Fase 1 roda por padrão contra um **PSP sandbox** (dinheiro de mentira). Para movimentar dinheiro real é preciso contratar um parceiro regulado e implementar o adapter — veja [`docs/PRODUCAO.md`](docs/PRODUCAO.md). Em produção a API **recusa subir** com o sandbox.

## O que a Fase 1 entrega

| Menu | Funcionalidade |
|---|---|
| Início | Saldo (ocultável), atalhos, últimos lançamentos, resumo por período (hoje, ontem, mês, mês passado, 30 dias) |
| Extrato | Filtros, paginação, exportação CSV |
| Pix | Chaves (CPF, e-mail, celular, aleatória), consulta de destino, envio, histórico, recebimento via PSP |
| Transferir | Entre contas ZaitPay por nº da conta, e-mail ou CPF |
| Cobrar | Cobranças Pix com QR Code e copia-e-cola, expiração, cancelamento |
| Chaves API | Chaves com escopos (somente leitura/cobranças; **nunca enviam dinheiro**) |
| Webhooks | Endpoints com assinatura HMAC, reentrega com backoff, log de entregas |
| Segurança | 2FA (TOTP) — obrigatório para enviar dinheiro |
| Administração | Conciliação do ledger, usuários (bloquear/desbloquear), auditoria |
| Split, Folha, Criptomoedas, Limite de crédito, Empréstimos, Investimentos, Consórcio, Cofrinhos, Subcontas | **Fase 2** (aparecem no menu como "Em breve") |

Também: tema claro/escuro, PT/EN, menu recolhível, busca de páginas, layout responsivo.

## Subir com Docker

```bash
cp .env.example .env
# edite .env: gere JWT_SECRET e ENCRYPTION_KEY (comandos no próprio arquivo)
docker compose up --build
```

- Frontend: http://localhost:3000
- API: http://localhost:3001 — Swagger (somente fora de produção): http://localhost:3001/docs
- Health: http://localhost:3001/health

Primeiro uso (sandbox):
1. Abra a conta em **/cadastro** (CPF válido, senha com 10+ caracteres, letras e números).
2. Ative o 2FA em **Segurança** (Google Authenticator, Authy etc.).
3. No Início, use **+ R$ 1.000 (teste)** para simular entrada de dinheiro.
4. Crie uma segunda conta e teste **Transferir**, **Pix** (chave aleatória da outra conta) e **Cobrar** → *Simular pagamento*.

Administrador: defina `ADMIN_EMAIL` e `ADMIN_PASSWORD` no `.env`, suba a API, faça login, ative o 2FA e **remova a senha do `.env`**.

### Valores do sandbox para testar fluxos do Pix externo
Pix para uma chave que não é ZaitPay, pelo valor em centavos: termina em **13** → recusado (estorno automático); termina em **77** → fica pendente e conclui na conciliação; demais → concluído.

## Desenvolvimento local

```bash
# banco
docker compose up -d db

# backend
cd backend
cp ../.env.example .env            # ajuste DATABASE_URL=postgresql://zaitpay:...@localhost:5432/zaitpay?schema=public
npm install
npm run db:push                    # cria tabelas + regras de integridade (constraints.sql)
npm run seed                       # opcional: 2 clientes demo
npm run start:dev

# frontend
cd ../frontend
npm install
npm run dev
```

Verificações antes de qualquer deploy:

```bash
cd backend  && npm run typecheck && npm test
cd frontend && npm run typecheck && npm run build
```

## Estrutura do projeto

```
zaitpay/
├── docker-compose.yml
├── .env.example
├── docs/
│   ├── ARQUITETURA.md      decisões, fluxos, modelo de dados, regras de negócio, riscos
│   ├── API.md              endpoints, webhooks, exemplos
│   └── PRODUCAO.md         checklist para dinheiro real, adapter do PSP, conformidade
├── backend/                NestJS + TypeScript + Prisma + PostgreSQL
│   ├── prisma/
│   │   ├── schema.prisma   modelo de dados
│   │   ├── constraints.sql regras no banco: saldo ≥ 0, partida dobrada, imutabilidade
│   │   ├── apply-sql.mjs   aplica constraints.sql (idempotente)
│   │   └── seed.ts
│   ├── src/
│   │   ├── common/         dinheiro, CPF, BR Code (Pix), TOTP, criptografia, SSRF, decorators
│   │   ├── config/         env validado, PrismaService
│   │   ├── psp/            porta + adapter sandbox (troque aqui pelo parceiro real)
│   │   └── modules/        auth · accounts · ledger · transfers · pix · charges
│   │                       api-keys · webhooks · admin · audit · sandbox · health
│   └── test/               testes unitários (node:test, sem dependências)
└── frontend/               Next.js 14 (App Router) + Tailwind
    └── src/{app,components,lib}
```

## Manual do desenvolvedor

- **Dinheiro** é sempre `bigint` em centavos no backend e inteiro em centavos na API. Nunca use `float`.
- **Toda movimentação** passa por `LedgerService.execute()`. Não atualize `Wallet.balance` em nenhum outro lugar.
- **Operações financeiras exigem** o header `Idempotency-Key` (8–80 caracteres). Reenviar a mesma chave devolve o resultado original sem duplicar.
- **Eventos de webhook** são gravados na mesma transação do fato gerador (outbox): nunca se perdem.
- **Novo parceiro de pagamentos:** implemente `PspPort` (`src/psp/psp.port.ts`) e registre em `psp.module.ts`.
- **Novo módulo:** crie a pasta em `src/modules/<nome>`, exponha só o necessário e importe em `app.module.ts`.
- Rotas são **JWT-only** por padrão; para liberar a chaves de API use `@Scopes('...')`. Papel de administrador: `@Roles('ADMIN')`. Rota pública: `@Public()`.
- Testes: `npm test` roda as regras puras (ledger, TOTP, CPF, BR Code, SSRF, período, env).

Manual da API: [`docs/API.md`](docs/API.md) · Arquitetura: [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md)
