-- The rules in force from 01.10.2027 as data, and what applied to billing before them. A database
-- that already runs gets them here, a new one before its seed.

-- A change of billing rules outdates drafts like any other input.
CREATE TRIGGER billing_rules_noted AFTER INSERT OR UPDATE OR DELETE ON billing_rules
  FOR EACH ROW EXECUTE FUNCTION kv_note_change();
--> statement-breakpoint

INSERT INTO billing_rules (valid_from, min_maintenance_area, individual_heat, required_engine)
VALUES ('1970-01-01', 0, false, 1), ('2027-10-01', 3000, true, 2);
--> statement-breakpoint

-- 0.1 % a day, and no more than the debt itself for one period. Its `required_engine` also keeps
-- a copy of the previous version, which knows no billing rules, from calculating these months.
INSERT INTO penalty_rules (valid_from, daily_rate, overdue_day, cap_percent, required_engine)
VALUES ('2027-10-01', 1000, 21, 100, 2);
--> statement-breakpoint

-- The next heating season; the previous version bills heat by it the way it always did.
INSERT INTO heating_seasons (starts_on, ends_on) VALUES ('2027-10-15', '2028-04-10');
