-- ZaitPay - regras de integridade do ledger aplicadas no banco.
-- Cada bloco é separado por "-- @@" e é idempotente (pode rodar várias vezes).
-- Aplicado por: node prisma/apply-sql.mjs

-- @@
ALTER TABLE "Wallet" DROP CONSTRAINT IF EXISTS wallet_customer_balance_nonneg;

-- @@
ALTER TABLE "Wallet" ADD CONSTRAINT wallet_customer_balance_nonneg
  CHECK (kind <> 'CUSTOMER' OR balance >= 0);

-- @@
ALTER TABLE "LedgerEntry" DROP CONSTRAINT IF EXISTS ledger_entry_amount_positive;

-- @@
ALTER TABLE "LedgerEntry" ADD CONSTRAINT ledger_entry_amount_positive CHECK (amount > 0);

-- @@
ALTER TABLE "PixPayment" DROP CONSTRAINT IF EXISTS pix_payment_amount_positive;

-- @@
ALTER TABLE "PixPayment" ADD CONSTRAINT pix_payment_amount_positive CHECK (amount > 0);

-- @@
ALTER TABLE "Charge" DROP CONSTRAINT IF EXISTS charge_amount_positive;

-- @@
ALTER TABLE "Charge" ADD CONSTRAINT charge_amount_positive CHECK (amount > 0);

-- Lançamentos e auditoria são append-only.
-- @@
CREATE OR REPLACE FUNCTION zp_forbid_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% not allowed)', TG_TABLE_NAME, TG_OP USING ERRCODE = '23000';
END;
$$ LANGUAGE plpgsql;

-- @@
DROP TRIGGER IF EXISTS ledger_entry_immutable ON "LedgerEntry";

-- @@
CREATE TRIGGER ledger_entry_immutable BEFORE UPDATE OR DELETE ON "LedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION zp_forbid_mutation();

-- @@
DROP TRIGGER IF EXISTS audit_log_immutable ON "AuditLog";

-- @@
CREATE TRIGGER audit_log_immutable BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION zp_forbid_mutation();

-- LedgerTransaction: nunca apagar; só o campo status pode mudar.
-- @@
CREATE OR REPLACE FUNCTION zp_ledger_tx_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'LedgerTransaction cannot be deleted' USING ERRCODE = '23000';
  END IF;
  IF NEW.id <> OLD.id OR NEW.type <> OLD.type
     OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
     OR NEW."requestHash" IS DISTINCT FROM OLD."requestHash"
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.metadata IS DISTINCT FROM OLD.metadata
     OR NEW."createdAt" <> OLD."createdAt" THEN
    RAISE EXCEPTION 'LedgerTransaction is immutable except status' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- @@
DROP TRIGGER IF EXISTS ledger_tx_guard ON "LedgerTransaction";

-- @@
CREATE TRIGGER ledger_tx_guard BEFORE UPDATE OR DELETE ON "LedgerTransaction"
  FOR EACH ROW EXECUTE FUNCTION zp_ledger_tx_guard();

-- Partida dobrada: ao fechar a transação, débitos = créditos em cada LedgerTransaction.
-- @@
CREATE OR REPLACE FUNCTION zp_check_tx_balanced() RETURNS trigger AS $$
DECLARE
  d numeric;
  c numeric;
BEGIN
  SELECT COALESCE(SUM(amount) FILTER (WHERE direction = 'DEBIT'), 0),
         COALESCE(SUM(amount) FILTER (WHERE direction = 'CREDIT'), 0)
    INTO d, c
    FROM "LedgerEntry" WHERE "transactionId" = NEW."transactionId";
  IF d <> c THEN
    RAISE EXCEPTION 'Unbalanced ledger transaction %: debit % credit %', NEW."transactionId", d, c
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- @@
DROP TRIGGER IF EXISTS ledger_entry_balanced ON "LedgerEntry";

-- @@
CREATE CONSTRAINT TRIGGER ledger_entry_balanced
  AFTER INSERT ON "LedgerEntry"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION zp_check_tx_balanced();
