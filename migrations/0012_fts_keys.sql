CREATE TABLE entry_fts_keys (
  id INTEGER PRIMARY KEY, entry_id TEXT NOT NULL UNIQUE REFERENCES entries(id)
);
DELETE FROM entry_fts;

DROP TRIGGER signal_reset;
CREATE TRIGGER signal_reset AFTER INSERT ON signal_resets
BEGIN
  DELETE FROM entry_signals WHERE entry_id IN (SELECT id FROM affected_signal_entries UNION
    SELECT entry_id FROM sightings WHERE source_id IN (SELECT id FROM affected_signal_sources));
  DELETE FROM entry_fts WHERE rowid IN (SELECT id FROM entry_fts_keys WHERE entry_id IN (
    SELECT id FROM affected_signal_entries UNION
    SELECT entry_id FROM sightings WHERE source_id IN (SELECT id FROM affected_signal_sources) UNION
    SELECT entry_id FROM entry_facts WHERE source_id IN (SELECT id FROM affected_signal_sources)));
  DELETE FROM source_signals WHERE source_id IN (SELECT id FROM affected_signal_sources);
  DELETE FROM series_signals WHERE series_id IN (SELECT series_id FROM signal_resets WHERE series_id IS NOT NULL UNION
    SELECT series_id FROM sources WHERE id IN (SELECT id FROM affected_signal_sources));
  DELETE FROM signal_resets WHERE rowid = NEW.rowid;
END;

DROP TRIGGER signal_fact_insert;
CREATE TRIGGER signal_fact_insert AFTER INSERT ON entry_facts
BEGIN
  DELETE FROM entry_fts WHERE rowid = (SELECT id FROM entry_fts_keys WHERE entry_id = NEW.entry_id);
END;

DROP TRIGGER signal_fact_update;
CREATE TRIGGER signal_fact_update AFTER UPDATE ON entry_facts
BEGIN
  DELETE FROM entry_fts WHERE rowid IN (SELECT id FROM entry_fts_keys WHERE entry_id IN (OLD.entry_id, NEW.entry_id));
  DELETE FROM contradictions WHERE fact_a = OLD.id OR fact_b = OLD.id;
END;

DROP TRIGGER signal_fact_delete;
CREATE TRIGGER signal_fact_delete BEFORE DELETE ON entry_facts
BEGIN
  DELETE FROM entry_fts WHERE rowid = (SELECT id FROM entry_fts_keys WHERE entry_id = OLD.entry_id);
  DELETE FROM contradictions WHERE fact_a = OLD.id OR fact_b = OLD.id;
END;
