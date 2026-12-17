ALTER TABLE source_series ADD COLUMN shape TEXT NOT NULL DEFAULT 'channel'
  CHECK (shape IN ('channel','feed','newsletter','mailbox'));
UPDATE source_series SET visibility = 'owner' WHERE shape IN ('newsletter','mailbox');

CREATE TRIGGER source_series_private_insert BEFORE INSERT ON source_series
WHEN NEW.shape IN ('newsletter','mailbox') AND NEW.visibility <> 'owner'
BEGIN
  SELECT RAISE(ABORT, 'Private series require owner visibility');
END;

CREATE TRIGGER source_series_private_update BEFORE UPDATE ON source_series
WHEN NEW.shape IN ('newsletter','mailbox') AND NEW.visibility <> 'owner'
BEGIN
  SELECT RAISE(ABORT, 'Private series require owner visibility');
END;

CREATE TRIGGER disposition_no_update BEFORE UPDATE ON dispositions
BEGIN
  SELECT RAISE(ABORT, 'Disposition decisions are append-only');
END;

CREATE TRIGGER disposition_no_delete BEFORE DELETE ON dispositions
BEGIN
  SELECT RAISE(ABORT, 'Disposition decisions are append-only');
END;
