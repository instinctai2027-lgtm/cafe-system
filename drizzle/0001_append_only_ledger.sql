-- Append-only enforcement for the inventory ledger.
--
-- The ledger is the audit trail of every stock movement; if a row could be
-- updated or deleted, the balance and the history could disagree and no
-- investigation could be trusted. Corrections are made by appending a
-- compensating entry (reason REVERSAL or MANUAL_ADJUSTMENT), never by editing.
--
-- The `app.allow_ledger_mutation` escape hatch exists for maintenance and for
-- the test suite's TRUNCATE-based reset. It is off unless a session explicitly
-- turns it on, and the application never sets it.
CREATE OR REPLACE FUNCTION inventory_ledger_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('app.allow_ledger_mutation', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
      RETURN NEW;
    END IF;
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'inventory_ledger is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

DROP TRIGGER IF EXISTS inventory_ledger_no_update_delete ON inventory_ledger;
CREATE TRIGGER inventory_ledger_no_update_delete
  BEFORE UPDATE OR DELETE ON inventory_ledger
  FOR EACH ROW
  EXECUTE FUNCTION inventory_ledger_append_only();

DROP TRIGGER IF EXISTS inventory_ledger_no_truncate ON inventory_ledger;
CREATE TRIGGER inventory_ledger_no_truncate
  BEFORE TRUNCATE ON inventory_ledger
  FOR EACH STATEMENT
  EXECUTE FUNCTION inventory_ledger_append_only();
