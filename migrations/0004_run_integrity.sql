CREATE TABLE proposal_runs (
  proposal_id TEXT NOT NULL REFERENCES proposals(id), run_id TEXT NOT NULL REFERENCES runs(id),
  PRIMARY KEY (proposal_id, run_id)
);
CREATE INDEX proposal_runs_by_run ON proposal_runs(run_id, proposal_id);

CREATE VIEW current_dispositions AS
SELECT d.* FROM dispositions d
WHERE d.rowid = (SELECT x.rowid FROM dispositions x WHERE x.entry_id = d.entry_id ORDER BY x.decided_at DESC, x.rowid DESC LIMIT 1);

CREATE VIEW run_unresolved AS
SELECT r.run_id, r.entry_id FROM run_entries r
LEFT JOIN current_dispositions d ON d.entry_id = r.entry_id
WHERE NOT coalesce(d.disposition = 'declined'
  OR (d.disposition = 'watching' AND d.trigger_at IS NOT NULL)
  OR (d.disposition IN ('picked','done') AND EXISTS (
    SELECT 1 FROM proposal_runs pr JOIN proposals p ON p.id = pr.proposal_id WHERE pr.run_id = r.run_id AND p.entry_id = r.entry_id
  )), 0);

CREATE TRIGGER run_close BEFORE UPDATE OF status ON runs
WHEN (OLD.status = 'closed' AND NEW.status <> 'closed')
  OR (NEW.status = 'closed' AND OLD.status <> 'closed' AND (
    EXISTS (SELECT 1 FROM run_unresolved WHERE run_id = NEW.id)
    OR EXISTS (SELECT 1 FROM run_reports r WHERE r.run_id = NEW.id AND r.parts > (SELECT count(*) FROM run_report_chunks WHERE report_id = r.id))
  ))
BEGIN
  SELECT RAISE(ABORT, 'Invalid run closure');
END;

CREATE TRIGGER run_entry_insert BEFORE INSERT ON run_entries
WHEN (SELECT status FROM runs WHERE id = NEW.run_id) = 'closed'
BEGIN
  SELECT RAISE(ABORT, 'The run is closed');
END;
CREATE TRIGGER run_entry_update BEFORE UPDATE ON run_entries
WHEN EXISTS (SELECT 1 FROM runs WHERE id IN (OLD.run_id, NEW.run_id) AND status = 'closed')
BEGIN
  SELECT RAISE(ABORT, 'The run is closed');
END;
CREATE TRIGGER run_source_insert BEFORE INSERT ON run_sources
WHEN (SELECT status FROM runs WHERE id = NEW.run_id) = 'closed'
BEGIN
  SELECT RAISE(ABORT, 'The run is closed');
END;
CREATE TRIGGER run_source_update BEFORE UPDATE ON run_sources
WHEN EXISTS (SELECT 1 FROM runs WHERE id IN (OLD.run_id, NEW.run_id) AND status = 'closed')
BEGIN
  SELECT RAISE(ABORT, 'The run is closed');
END;
CREATE TRIGGER proposal_run_insert BEFORE INSERT ON proposal_runs
WHEN (SELECT status FROM runs WHERE id = NEW.run_id) = 'closed'
BEGIN
  SELECT RAISE(ABORT, 'The run is closed');
END;

ALTER TABLE run_reports ADD COLUMN parts INTEGER CHECK (parts BETWEEN 1 AND 16);
CREATE TABLE run_report_chunks (
  report_id TEXT NOT NULL REFERENCES run_reports(id), part INTEGER NOT NULL CHECK (part BETWEEN 1 AND 16),
  body TEXT NOT NULL, PRIMARY KEY (report_id, part)
);
CREATE TRIGGER run_report_insert BEFORE INSERT ON run_reports
WHEN (SELECT status FROM runs WHERE id = NEW.run_id) = 'closed'
BEGIN
  SELECT RAISE(ABORT, 'The run is closed');
END;
CREATE TRIGGER run_report_update BEFORE UPDATE ON run_reports
WHEN EXISTS (SELECT 1 FROM runs WHERE id IN (OLD.run_id, NEW.run_id) AND status = 'closed')
  OR OLD.parts IS NOT NEW.parts OR (NEW.parts IS NOT NULL AND NEW.body <> '')
BEGIN
  SELECT RAISE(ABORT, 'The run is closed or report format changed');
END;
CREATE TRIGGER run_report_chunk_insert BEFORE INSERT ON run_report_chunks
WHEN NOT EXISTS (SELECT 1 FROM run_reports r JOIN runs ON runs.id = r.run_id
  WHERE r.id = NEW.report_id AND r.parts >= NEW.part AND runs.status <> 'closed')
BEGIN
  SELECT RAISE(ABORT, 'The report does not accept this part');
END;

ALTER TABLE entries ADD COLUMN recheck_kind TEXT CHECK (recheck_kind IN ('deadline','price','release'));
