-- Guards that Drizzle cannot express: the database itself refuses to rewrite money history,
-- whatever the application (any version of it) tries to do.

CREATE FUNCTION kv_refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation', CONSTRAINT = TG_NAME;
END $$;
--> statement-breakpoint
CREATE TRIGGER payments_append_only BEFORE UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION kv_refuse_change();
--> statement-breakpoint
CREATE TRIGGER payments_no_truncate BEFORE TRUNCATE ON payments
  FOR EACH STATEMENT EXECUTE FUNCTION kv_refuse_change();
--> statement-breakpoint
CREATE TRIGGER payment_allocations_append_only BEFORE UPDATE OR DELETE ON payment_allocations
  FOR EACH ROW EXECUTE FUNCTION kv_refuse_change();
--> statement-breakpoint
CREATE TRIGGER payment_allocations_no_truncate BEFORE TRUNCATE ON payment_allocations
  FOR EACH STATEMENT EXECUTE FUNCTION kv_refuse_change();
--> statement-breakpoint
CREATE TRIGGER receipts_frozen BEFORE UPDATE OR DELETE ON receipts
  FOR EACH ROW EXECUTE FUNCTION kv_refuse_change();
--> statement-breakpoint
CREATE TRIGGER receipts_no_truncate BEFORE TRUNCATE ON receipts
  FOR EACH STATEMENT EXECUTE FUNCTION kv_refuse_change();
--> statement-breakpoint
CREATE TRIGGER receipt_payments_frozen BEFORE UPDATE OR DELETE ON receipt_payments
  FOR EACH ROW EXECUTE FUNCTION kv_refuse_change();
--> statement-breakpoint
CREATE TRIGGER receipt_payments_no_truncate BEFORE TRUNCATE ON receipt_payments
  FOR EACH STATEMENT EXECUTE FUNCTION kv_refuse_change();
--> statement-breakpoint

-- A receipt can only be written while its period is open. The period row is locked, so a
-- concurrent close cannot slip in between the check and the insert.
CREATE FUNCTION kv_receipt_needs_open_period() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
BEGIN
  SELECT status INTO state FROM periods WHERE month = NEW.month FOR SHARE;
  IF state IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION 'period % is not open', NEW.month
      USING ERRCODE = 'restrict_violation', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER receipts_open_period BEFORE INSERT ON receipts
  FOR EACH ROW EXECUTE FUNCTION kv_receipt_needs_open_period();
--> statement-breakpoint
CREATE FUNCTION kv_receipt_payment_needs_open_period() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
BEGIN
  SELECT p.status INTO state FROM receipts r JOIN periods p ON p.month = r.month
    WHERE r.id = NEW.receipt_id FOR SHARE OF p;
  IF state IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION 'the receipt is closed'
      USING ERRCODE = 'restrict_violation', CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER receipt_payments_open_period BEFORE INSERT ON receipt_payments
  FOR EACH ROW EXECUTE FUNCTION kv_receipt_payment_needs_open_period();
--> statement-breakpoint

-- A closed period is never reopened or removed, otherwise its receipts could be added to.
CREATE FUNCTION kv_keep_closed_period() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'period % is closed', OLD.month
      USING ERRCODE = 'restrict_violation', CONSTRAINT = TG_NAME;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER periods_stay_closed BEFORE UPDATE OR DELETE ON periods
  FOR EACH ROW EXECUTE FUNCTION kv_keep_closed_period();
--> statement-breakpoint
CREATE TRIGGER periods_no_truncate BEFORE TRUNCATE ON periods
  FOR EACH STATEMENT EXECUTE FUNCTION kv_refuse_change();
--> statement-breakpoint

-- Allocations of one payment never exceed it, and a reversal mirrors the row it undoes. The
-- payment row is locked so that two concurrent splits are checked one after the other.
CREATE FUNCTION kv_check_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  paid bigint;
  used bigint;
  original payment_allocations%ROWTYPE;
BEGIN
  SELECT amount INTO paid FROM payments WHERE id = NEW.payment_id FOR NO KEY UPDATE;
  IF NEW.reverses_id IS NOT NULL THEN
    SELECT * INTO original FROM payment_allocations WHERE id = NEW.reverses_id;
    IF original.reverses_id IS NOT NULL
      OR original.payment_id IS DISTINCT FROM NEW.payment_id
      OR original.account_id IS DISTINCT FROM NEW.account_id
      OR original.amount IS DISTINCT FROM -NEW.amount THEN
      RAISE EXCEPTION 'a reversal must mirror an allocation'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_allocations_mirror';
    END IF;
  END IF;
  SELECT coalesce(sum(amount), 0) INTO used FROM payment_allocations
    WHERE payment_id = NEW.payment_id;
  IF used + NEW.amount > paid THEN
    RAISE EXCEPTION 'allocations exceed the payment'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_allocations_within_payment';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payment_allocations_checked BEFORE INSERT ON payment_allocations
  FOR EACH ROW EXECUTE FUNCTION kv_check_allocation();
--> statement-breakpoint

-- Every change of something a receipt is made from leaves a row, whoever makes it. Rows are only
-- added, so writers never wait for each other; a draft compares how many concern its month.
CREATE FUNCTION kv_note_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
  affected date;
BEGIN
  IF changed ? 'month' THEN
    affected := (changed ->> 'month')::date;
  ELSIF changed ? 'paid_on' THEN
    affected := date_trunc('month', (changed ->> 'paid_on')::date)::date;
  ELSIF changed ? 'payment_id' THEN
    SELECT date_trunc('month', paid_on)::date INTO affected FROM payments
      WHERE id = (changed ->> 'payment_id')::uuid;
  END IF;
  INSERT INTO input_changes (month) VALUES (affected);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER apartments_noted AFTER INSERT OR UPDATE OR DELETE ON apartments
  FOR EACH ROW EXECUTE FUNCTION kv_note_change();
--> statement-breakpoint
CREATE TRIGGER apartment_facts_noted AFTER INSERT OR UPDATE OR DELETE ON apartment_facts
  FOR EACH ROW EXECUTE FUNCTION kv_note_change();
--> statement-breakpoint
CREATE TRIGGER accounts_noted AFTER INSERT OR UPDATE OR DELETE ON accounts
  FOR EACH ROW EXECUTE FUNCTION kv_note_change();
--> statement-breakpoint
CREATE TRIGGER water_meters_noted AFTER INSERT OR UPDATE OR DELETE ON water_meters
  FOR EACH ROW EXECUTE FUNCTION kv_note_change();
--> statement-breakpoint
CREATE TRIGGER tariffs_noted AFTER INSERT OR UPDATE OR DELETE ON tariffs
  FOR EACH ROW EXECUTE FUNCTION kv_note_change();
--> statement-breakpoint
CREATE TRIGGER reading_rules_noted AFTER INSERT OR UPDATE OR DELETE ON reading_rules
  FOR EACH ROW EXECUTE FUNCTION kv_note_change();
--> statement-breakpoint
CREATE TRIGGER penalty_rules_noted AFTER INSERT OR UPDATE OR DELETE ON penalty_rules
  FOR EACH ROW EXECUTE FUNCTION kv_note_change();
--> statement-breakpoint
CREATE TRIGGER heating_seasons_noted AFTER INSERT OR UPDATE OR DELETE ON heating_seasons
  FOR EACH ROW EXECUTE FUNCTION kv_note_change();
--> statement-breakpoint
CREATE TRIGGER corrections_noted AFTER INSERT OR UPDATE OR DELETE ON corrections
  FOR EACH ROW EXECUTE FUNCTION kv_note_change();
--> statement-breakpoint
CREATE TRIGGER water_readings_noted AFTER INSERT OR UPDATE OR DELETE ON water_readings
  FOR EACH ROW EXECUTE FUNCTION kv_note_change();
--> statement-breakpoint
CREATE TRIGGER heat_readings_noted AFTER INSERT OR UPDATE OR DELETE ON heat_readings
  FOR EACH ROW EXECUTE FUNCTION kv_note_change();
--> statement-breakpoint
CREATE TRIGGER payments_noted AFTER INSERT OR UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION kv_note_change();
--> statement-breakpoint
CREATE TRIGGER payment_allocations_noted AFTER INSERT OR UPDATE OR DELETE ON payment_allocations
  FOR EACH ROW EXECUTE FUNCTION kv_note_change();
