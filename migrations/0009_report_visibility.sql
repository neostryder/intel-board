DROP TRIGGER run_report_update;

CREATE TRIGGER run_report_update BEFORE UPDATE ON run_reports
WHEN OLD.parts IS NOT NEW.parts OR (NEW.parts IS NOT NULL AND NEW.body <> '')
  OR (EXISTS (SELECT 1 FROM runs WHERE id IN (OLD.run_id, NEW.run_id) AND status = 'closed') AND (
    OLD.id IS NOT NEW.id OR OLD.run_id IS NOT NEW.run_id OR OLD.kind IS NOT NEW.kind OR OLD.body IS NOT NEW.body
    OR (SELECT level FROM visibility_tiers WHERE tier = NEW.visibility) < (SELECT level FROM visibility_tiers WHERE tier = OLD.visibility)
  ))
BEGIN
  SELECT RAISE(ABORT, 'A closed run report only permits a visibility restriction');
END;
