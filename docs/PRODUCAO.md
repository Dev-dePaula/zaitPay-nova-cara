# Rumo ao dinheiro real

O ZaitPay Fase 1 é software completo, mas **operar dinheiro de clientes no Brasil exige autorização e parceiros regulados**. Nada neste repositório substitui isso.

## 1. Pré-requisitos regulatórios (fora do código)

- **Estrutura autorizada.** Em geral há dois caminhos: (a) ser **instituição de pagamento** ou SCD autorizada pelo Banco Central; ou (b) operar como **fintech sobre um parceiro BaaS** (banco/IP autorizada) que detém as contas e o acesso ao Pix. O caminho (b) é o usual para começar. Confirme os requisitos atuais com o BCB e com um advogado especializado.
- **KYC/PLD-FT:** verificação de identidade (documento + selfie/prova de vida), triagem de listas restritivas e PEP, monitoramento de transações e comunicação ao COAF, conforme exigido pelo parceiro e pela regulação.
- **LGPD:** base legal, política de privacidade, RIPD, DPO, canal do titular, política de retenção e plano de resposta a incidentes.
- **Contratos e Pix:** termos de uso, tarifas, MED (mecanismo especial de devolução) e regras de limites noturnos do Pix definidas pelo parceiro.

## 2. Implementar o adapter do PSP

1. Contrate o parceiro e leia a documentação **dele**. O formato de API, autenticação (mTLS, OAuth), assinatura de webhooks e códigos de erro variam por provedor — **não presuma**; implemente conforme a documentação oficial do contrato.
2. Crie `backend/src/psp/<provedor>.psp.ts` implementando `PspPort` (`psp.port.ts`):
   - `createCharge`, `registerPixKey`, `removePixKey`, `resolveKey`
   - `sendPix` (use `endToEndId` como chave de idempotência junto ao parceiro) e `getPixPayment`
   - `verifyWebhook` (validar a assinatura **do provedor** sobre o corpo bruto) e `parseWebhook` (converter para `NormalizedPspEvent`)
3. Registre no `switch` de `psp.module.ts` e defina `PSP_PROVIDER=<provedor>`.
4. Rode a bateria no ambiente de homologação do parceiro: Pix enviado concluído, recusado, **timeout** (deve ficar `PENDING` e ser resolvido pela conciliação), Pix recebido, evento duplicado, cobrança vencida.
5. Compare o saldo de liquidação (`Wallet` tipo `SETTLEMENT`) com o saldo real no parceiro **todo dia**. Eles devem espelhar um ao outro.

## 3. Checklist técnico de go-live

**Configuração**
- [ ] `NODE_ENV=production`, `PSP_PROVIDER` real, `COOKIE_SECURE=true`, `WEBHOOK_ALLOW_PRIVATE=false`, `NEXT_PUBLIC_SANDBOX=false`
- [ ] `JWT_SECRET` (≥ 48 caracteres aleatórios) e `ENCRYPTION_KEY` em gerenciador de segredos, com plano de rotação
- [ ] `ADMIN_PASSWORD` removida do ambiente após o primeiro login; 2FA do admin ativo
- [ ] HTTPS ponta a ponta; frontend e API no mesmo domínio-pai (cookie `SameSite=Strict`); `CORS_ORIGINS` só com o domínio real
- [ ] Banco **não exposto** à internet (remova o `ports` do `db` no compose); PostgreSQL gerenciado com backups + PITR testados

**Banco**
- [ ] Trocar `prisma db push` por **migrations versionadas**: `npx prisma migrate dev --name init` (gera `prisma/migrations`), commitar, e usar `npm run db:migrate` no deploy. O `constraints.sql` continua sendo aplicado em seguida (é idempotente).
- [ ] Usuário do app **sem** `SUPERUSER` e sem permissão de `DROP`/`TRUNCATE`; usuário separado para migrations
- [ ] Verificar após o deploy que as triggers existem: `SELECT tgname FROM pg_trigger WHERE tgname LIKE 'ledger_%' OR tgname LIKE 'audit_%';`

**Operação**
- [ ] Job externo consultando `GET /admin/reconciliation` a cada 5 min, com alerta se `healthy=false`, `stalePendingPix>0` ou `unmatchedPix>0`
- [ ] Logs centralizados e métricas (taxa de 5xx, latência, fila de webhooks pendentes)
- [ ] Rate limit em Redis se houver mais de uma instância da API
- [ ] Teste de carga no fluxo de Pix e no ledger; teste de restauração de backup
- [ ] Teste de invasão (pentest) antes de abrir ao público
- [ ] Rotina de resposta a incidentes e contato com o parceiro 24×7

## 4. Lacunas conhecidas da Fase 1 (a tratar antes de escalar)

| Lacuna | Impacto |
|---|---|
| Sem verificação de e-mail e celular | Chaves Pix de e-mail/celular precisam de prova de posse |
| Sem recuperação de senha | Necessário antes de abrir ao público (com fluxo seguro e verificação) |
| Sem KYC/antifraude | Obrigatório para operar |
| Sem códigos de recuperação do 2FA | Perda do celular exige intervenção do suporte |
| Limites por usuário fixos por ambiente | Ideal: limites por perfil/KYC e horário noturno |
| Testes de integração com banco/PSP | Hoje há testes unitários das regras puras; adicione e2e em CI |
