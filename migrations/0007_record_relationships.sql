ALTER TABLE submissions ADD COLUMN duplicate_entry_id TEXT REFERENCES entries(id);
CREATE INDEX submissions_by_url ON submissions(canonical_url, created_at, id);
ALTER TABLE events ADD COLUMN replacement_id TEXT REFERENCES entries(id);

CREATE TRIGGER supersession_edge BEFORE INSERT ON supersessions
WHEN EXISTS (SELECT 1 FROM entries WHERE id = NEW.older AND superseded_by IS NOT NULL AND superseded_by <> NEW.newer)
  OR EXISTS (WITH RECURSIVE chain(id) AS (SELECT NEW.newer UNION
      SELECT e.superseded_by FROM entries e JOIN chain c ON e.id = c.id WHERE e.superseded_by IS NOT NULL)
    SELECT 1 FROM chain WHERE id = NEW.older)
BEGIN
  SELECT RAISE(ABORT, 'A supersession needs an acyclic replacement');
END;
CREATE TRIGGER supersession_apply AFTER INSERT ON supersessions
BEGIN
  UPDATE entries SET superseded_by = NEW.newer, house_status = 'superseded' WHERE id = NEW.older;
END;
CREATE TRIGGER supersession_no_delete BEFORE DELETE ON supersessions
BEGIN
  SELECT RAISE(ABORT, 'A supersession edge is historical');
END;
CREATE TRIGGER supersession_no_retarget BEFORE UPDATE OF older, newer ON supersessions
BEGIN
  SELECT RAISE(ABORT, 'A supersession edge is historical');
END;
CREATE TRIGGER supersession_pointer_insert BEFORE INSERT ON entries
WHEN NEW.superseded_by IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'A supersession must have a recorded edge');
END;
CREATE TRIGGER supersession_pointer_update BEFORE UPDATE OF superseded_by, house_status ON entries
WHEN (OLD.superseded_by IS NOT NEW.superseded_by AND NOT EXISTS (
    SELECT 1 FROM supersessions WHERE older = NEW.id AND newer = NEW.superseded_by
  )) OR (NEW.superseded_by IS NOT NULL AND NEW.house_status <> 'superseded')
BEGIN
  SELECT RAISE(ABORT, 'A supersession must have a recorded edge and status');
END;

CREATE TRIGGER release_parent_insert BEFORE INSERT ON entries
WHEN NEW.kind = 'release' AND NOT EXISTS (SELECT 1 FROM entries p
  JOIN visibility_tiers t ON t.tier = NEW.visibility JOIN visibility_tiers pt ON pt.tier = p.visibility
  WHERE p.id = NEW.parent_id AND p.id <> NEW.id AND p.kind <> 'release'
  AND (t.level = 2 OR (p.stage = 'tracked' AND t.level >= pt.level)))
BEGIN
  SELECT RAISE(ABORT, 'A release needs a parent at least as visible');
END;
CREATE TRIGGER release_parent_update BEFORE UPDATE OF kind, parent_id, visibility, stage ON entries
WHEN NEW.kind = 'release' AND (EXISTS (SELECT 1 FROM entries WHERE parent_id = NEW.id AND kind = 'release')
  OR NOT EXISTS (SELECT 1 FROM entries p
    JOIN visibility_tiers t ON t.tier = NEW.visibility JOIN visibility_tiers pt ON pt.tier = p.visibility
    WHERE p.id = NEW.parent_id AND p.id <> NEW.id AND p.kind <> 'release'
    AND (t.level = 2 OR (p.stage = 'tracked' AND t.level >= pt.level))))
BEGIN
  SELECT RAISE(ABORT, 'A release needs a parent at least as visible');
END;
