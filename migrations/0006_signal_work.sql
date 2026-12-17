CREATE INDEX sightings_by_source ON sightings(source_id, entry_id);
CREATE INDEX sources_by_series ON sources(series_id);
CREATE INDEX entry_parent ON entries(parent_id);
CREATE INDEX event_recheck ON events(kind, entry_id, detail);
CREATE INDEX entries_stage_created ON entries(stage, created_at);

DELETE FROM entry_signals;
DELETE FROM source_signals;
DELETE FROM series_signals;
DELETE FROM entry_fts;

CREATE TABLE signal_resets (entry_id TEXT, source_id TEXT, series_id TEXT);
CREATE VIEW affected_signal_entries AS
SELECT entry_id AS id FROM signal_resets WHERE entry_id IS NOT NULL
UNION SELECT e.id FROM entries e JOIN signal_resets r ON r.entry_id = e.parent_id;
CREATE VIEW affected_signal_sources AS
SELECT source_id AS id FROM signal_resets WHERE source_id IS NOT NULL
UNION SELECT id FROM sources WHERE series_id IN (SELECT series_id FROM signal_resets)
UNION SELECT source_id FROM sightings WHERE entry_id IN (SELECT id FROM affected_signal_entries);

CREATE TRIGGER signal_reset AFTER INSERT ON signal_resets
BEGIN
  DELETE FROM entry_signals WHERE entry_id IN (SELECT id FROM affected_signal_entries UNION
    SELECT entry_id FROM sightings WHERE source_id IN (SELECT id FROM affected_signal_sources));
  DELETE FROM entry_fts WHERE entry_id IN (SELECT id FROM affected_signal_entries UNION
    SELECT entry_id FROM sightings WHERE source_id IN (SELECT id FROM affected_signal_sources) UNION
    SELECT entry_id FROM entry_facts WHERE source_id IN (SELECT id FROM affected_signal_sources));
  DELETE FROM source_signals WHERE source_id IN (SELECT id FROM affected_signal_sources);
  DELETE FROM series_signals WHERE series_id IN (SELECT series_id FROM signal_resets WHERE series_id IS NOT NULL UNION
    SELECT series_id FROM sources WHERE id IN (SELECT id FROM affected_signal_sources));
  DELETE FROM signal_resets WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER signal_entry_update AFTER UPDATE OF visibility, stage, ring, kind, parent_id, maturity, recheck_after, last_checked ON entries
WHEN NEW.visibility IS NOT OLD.visibility OR NEW.stage IS NOT OLD.stage OR NEW.ring IS NOT OLD.ring OR NEW.kind IS NOT OLD.kind
  OR NEW.parent_id IS NOT OLD.parent_id OR NEW.maturity IS NOT OLD.maturity OR NEW.recheck_after IS NOT OLD.recheck_after OR NEW.last_checked IS NOT OLD.last_checked
BEGIN
  INSERT INTO signal_resets (entry_id) VALUES (NEW.id);
END;
CREATE TRIGGER signal_source_update AFTER UPDATE OF visibility, kind, series_id, title ON sources
WHEN NEW.visibility IS NOT OLD.visibility OR NEW.kind IS NOT OLD.kind OR NEW.series_id IS NOT OLD.series_id OR NEW.title IS NOT OLD.title
BEGIN
  INSERT INTO signal_resets (source_id, series_id) VALUES (NEW.id, OLD.series_id);
END;
CREATE TRIGGER signal_series_update AFTER UPDATE OF visibility, shape ON source_series
WHEN NEW.visibility IS NOT OLD.visibility OR NEW.shape IS NOT OLD.shape
BEGIN
  INSERT INTO signal_resets (series_id) VALUES (NEW.id);
END;
CREATE TRIGGER signal_sighting_insert AFTER INSERT ON sightings
BEGIN
  INSERT INTO signal_resets (source_id) VALUES (NEW.source_id);
END;
CREATE TRIGGER signal_sighting_update AFTER UPDATE OF source_id, entry_id, visibility, seen_at ON sightings
BEGIN
  INSERT INTO signal_resets (entry_id, source_id) VALUES (OLD.entry_id, OLD.source_id), (NEW.entry_id, NEW.source_id);
END;
CREATE TRIGGER signal_sighting_delete AFTER DELETE ON sightings
BEGIN
  INSERT INTO signal_resets (entry_id, source_id) VALUES (OLD.entry_id, OLD.source_id);
END;

CREATE TRIGGER signal_fact_insert AFTER INSERT ON entry_facts
BEGIN
  DELETE FROM entry_fts WHERE entry_id = NEW.entry_id;
END;
CREATE TRIGGER signal_fact_update AFTER UPDATE ON entry_facts
BEGIN
  DELETE FROM entry_fts WHERE entry_id IN (OLD.entry_id, NEW.entry_id);
  DELETE FROM contradictions WHERE fact_a = OLD.id OR fact_b = OLD.id;
END;
CREATE TRIGGER signal_fact_delete BEFORE DELETE ON entry_facts
BEGIN
  DELETE FROM entry_fts WHERE entry_id = OLD.entry_id;
  DELETE FROM contradictions WHERE fact_a = OLD.id OR fact_b = OLD.id;
END;

CREATE TABLE entry_match_terms (
  entry_id TEXT NOT NULL REFERENCES entries(id), scope TEXT NOT NULL, term TEXT NOT NULL, PRIMARY KEY (entry_id, scope, term)
);
CREATE INDEX entry_match_lookup ON entry_match_terms(scope, term, entry_id);

ALTER TABLE notifier_queue ADD COLUMN claim_id TEXT;
ALTER TABLE notifier_queue ADD COLUMN lease_until INTEGER;
CREATE INDEX notifier_pending ON notifier_queue(delivered_at, id);
