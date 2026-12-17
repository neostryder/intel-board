CREATE VIEW visibility_tiers AS SELECT 'public' AS tier, 0 AS level UNION ALL SELECT 'signed_in', 1 UNION ALL SELECT 'owner', 2;

CREATE VIEW visible_entries AS
SELECT e.id, t.tier FROM entries e CROSS JOIN visibility_tiers t
LEFT JOIN entries p ON p.id = e.parent_id AND p.kind <> 'release'
WHERE t.level = 2 OR (e.stage = 'tracked'
  AND (e.visibility = 'public' OR (t.level = 1 AND e.visibility = 'signed_in'))
  AND (e.kind <> 'release' OR (p.stage = 'tracked' AND (p.visibility = 'public' OR (t.level = 1 AND p.visibility = 'signed_in')))));

CREATE VIEW visible_sources AS
SELECT s.id, t.tier FROM sources s CROSS JOIN visibility_tiers t LEFT JOIN source_series ss ON ss.id = s.series_id
WHERE t.level = 2 OR ((s.visibility = 'public' OR (t.level = 1 AND s.visibility = 'signed_in'))
  AND s.kind NOT IN ('email','conversation') AND (s.series_id IS NULL OR (ss.shape NOT IN ('newsletter','mailbox')
  AND (ss.visibility = 'public' OR (t.level = 1 AND ss.visibility = 'signed_in')))));

CREATE VIEW visible_sightings AS
SELECT s.id, s.entry_id, s.source_id, s.seen_at, t.tier FROM sightings s CROSS JOIN visibility_tiers t
JOIN visible_entries e ON e.id = s.entry_id AND e.tier = t.tier
JOIN visible_sources src ON src.id = s.source_id AND src.tier = t.tier
WHERE t.level = 2 OR s.visibility = 'public' OR (t.level = 1 AND s.visibility = 'signed_in');

CREATE VIEW visible_assessments AS
SELECT a.id, a.arena_id, a.run_at, t.tier, t.level FROM assessments a JOIN arenas ar ON ar.id = a.arena_id CROSS JOIN visibility_tiers t
WHERE (t.level = 2 OR ar.visibility = 'public' OR (t.level = 1 AND ar.visibility = 'signed_in'))
  AND (t.level = 2 OR (
    NOT EXISTS (SELECT 1 FROM assessment_entry_evidence ae WHERE ae.assessment_id = a.id
      AND NOT EXISTS (SELECT 1 FROM visible_entries ve WHERE ve.id = ae.entry_id AND ve.tier = t.tier))
    AND NOT EXISTS (SELECT 1 FROM assessment_source_evidence ae WHERE ae.assessment_id = a.id
      AND NOT EXISTS (SELECT 1 FROM visible_sources vs WHERE vs.id = ae.source_id AND vs.tier = t.tier))
  ));

ALTER TABLE events ADD COLUMN assessment_id TEXT REFERENCES assessments(id);
ALTER TABLE arenas ADD COLUMN ranking_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE proposal_runs ADD COLUMN snapshot TEXT;
ALTER TABLE arena_criteria ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1));
UPDATE arena_criteria SET active = 0 WHERE id <> (
  SELECT min(c.id) FROM arena_criteria c WHERE c.arena_id = arena_criteria.arena_id AND c.name = arena_criteria.name
);
CREATE UNIQUE INDEX active_criteria_name ON arena_criteria(arena_id, name) WHERE active = 1;

ALTER TABLE assessment_scores ADD COLUMN criterion_name TEXT;
ALTER TABLE assessment_scores ADD COLUMN criterion_meaning TEXT;
ALTER TABLE assessment_scores ADD COLUMN criterion_weight REAL;
UPDATE assessment_scores SET (criterion_name, criterion_meaning, criterion_weight) = (
  SELECT name, meaning, weight FROM arena_criteria WHERE id = criterion_id
);

CREATE TRIGGER assessment_score_validate BEFORE INSERT ON assessment_scores
WHEN NOT EXISTS (SELECT 1 FROM assessments a JOIN arena_criteria c ON c.arena_id = a.arena_id AND c.id = NEW.criterion_id
  JOIN arena_members m ON m.arena_id = a.arena_id AND m.entry_id = NEW.entry_id WHERE a.id = NEW.assessment_id AND c.active = 1)
  OR EXISTS (SELECT 1 FROM assessment_scores s WHERE s.assessment_id = NEW.assessment_id AND s.entry_id = NEW.entry_id AND s.rank <> NEW.rank)
BEGIN
  SELECT RAISE(ABORT, 'Scores require a consistent rank and arena membership');
END;

CREATE TRIGGER assessment_score_snapshot AFTER INSERT ON assessment_scores
BEGIN
  UPDATE assessment_scores SET (criterion_name, criterion_meaning, criterion_weight) = (
    SELECT name, meaning, weight FROM arena_criteria WHERE id = NEW.criterion_id
  ) WHERE assessment_id = NEW.assessment_id AND entry_id = NEW.entry_id AND criterion_id = NEW.criterion_id;
END;
