import { q } from './ports';

export const watchTriggers: Record<string, string> = {
  status_changed: 'status', ring_changed: 'ring', version_changed: 'version',
  rank_changed: 'rank', new_sighting: 'new_source', recheck_due: 'recheck', superseded: 'status',
};

const due = `e.stage = 'tracked' AND julianday(e.recheck_after) <= julianday(?)
  AND (e.last_checked IS NULL OR julianday(e.last_checked) < julianday(e.recheck_after))`;

export function rechecks(now: string) {
  return q(`SELECT e.id, e.slug, e.name, e.recheck_after, e.recheck_kind, count(*) OVER () AS total
    FROM entries e WHERE ${due} ORDER BY e.recheck_after, e.id LIMIT 100`, now);
}

export function updateHeat(ids: string, now: string) {
  return q(`WITH affected AS (
    SELECT * FROM visible_sightings WHERE entry_id IN (SELECT value FROM json_each(?))
  ), source_entries AS (
    SELECT DISTINCT s.source_id, s.tier, s.entry_id FROM visible_sightings s
    JOIN (SELECT DISTINCT source_id, tier FROM affected) a ON a.source_id = s.source_id AND a.tier = s.tier
  ), weights AS (
    SELECT s.source_id, s.tier, avg(e.ring IN ('adopt','trial')) AS weight
    FROM source_entries s JOIN entries e ON e.id = s.entry_id GROUP BY s.source_id, s.tier
  ), independent AS (
    SELECT a.entry_id, a.tier, max(exp(-max(0, julianday(?) - julianday(a.seen_at)) / 30) * (.25 + .75 * coalesce(w.weight,.5))) AS score
    FROM affected a JOIN sources s ON s.id = a.source_id LEFT JOIN weights w ON w.source_id = a.source_id AND w.tier = a.tier
    GROUP BY a.entry_id, a.tier, coalesce(s.series_id, a.source_id)
  ), heat AS (
    SELECT entry_id, tier, sum(score) AS score FROM independent GROUP BY entry_id, tier
  )
  INSERT INTO entry_signals (entry_id, heat_public, heat_signed_in, heat_owner, stale)
  SELECT e.id, coalesce(max(CASE h.tier WHEN 'public' THEN h.score END),0),
    coalesce(max(CASE h.tier WHEN 'signed_in' THEN h.score END),0), coalesce(max(CASE h.tier WHEN 'owner' THEN h.score END),0),
    CASE WHEN e.maturity = 'stable' AND ${due} THEN 1 ELSE 0 END
  FROM entries e LEFT JOIN heat h ON h.entry_id = e.id WHERE e.id IN (SELECT value FROM json_each(?)) GROUP BY e.id
  ON CONFLICT(entry_id) DO UPDATE SET heat_public = excluded.heat_public, heat_signed_in = excluded.heat_signed_in,
    heat_owner = excluded.heat_owner, stale = excluded.stale`, ids, now, now, ids);
}

export function updateRates(ids: string, type: 'source' | 'series') {
  const key = type + '_id';
  const group = type === 'source' ? 'vs.source_id' : 's.series_id';
  return q(`WITH hits AS (
    SELECT DISTINCT ${group} AS group_id, vs.tier, e.id, e.ring FROM visible_sightings vs
    JOIN entries e ON e.id = vs.entry_id JOIN sources s ON s.id = vs.source_id WHERE ${group} IN (SELECT value FROM json_each(?))
  )
  INSERT INTO ${type}_signals (${key}, hit_public, hit_signed_in, hit_owner)
  SELECT j.value, avg(CASE h.tier WHEN 'public' THEN h.ring IN ('adopt','trial') END),
    avg(CASE h.tier WHEN 'signed_in' THEN h.ring IN ('adopt','trial') END), avg(CASE h.tier WHEN 'owner' THEN h.ring IN ('adopt','trial') END)
  FROM json_each(?) j LEFT JOIN hits h ON h.group_id = j.value GROUP BY j.value
  ON CONFLICT(${key}) DO UPDATE SET hit_public = excluded.hit_public, hit_signed_in = excluded.hit_signed_in, hit_owner = excluded.hit_owner`, ids, ids);
}

export function updateEntryData(ids: string, now: string, dueEvents: string) {
  return [
    q(`INSERT INTO events (id, kind, entry_id, occurred_at, visibility, detail)
      SELECT j.value, 'recheck_due', e.id, ?, e.visibility, e.recheck_after FROM json_each(?) j JOIN entries e ON e.id = j.key
      WHERE ${due} AND NOT EXISTS (SELECT 1 FROM events WHERE kind = 'recheck_due' AND entry_id = e.id AND detail = e.recheck_after)`, now, dueEvents, now),
    q('DELETE FROM contradictions WHERE entry_id IN (SELECT value FROM json_each(?))', ids),
    q(`INSERT INTO contradictions (entry_id, fact_key, fact_a, fact_b)
      SELECT a.entry_id, a.key, a.id, b.id FROM entry_facts a JOIN entry_facts b ON a.entry_id = b.entry_id AND a.key = b.key AND a.id < b.id
      WHERE a.entry_id IN (SELECT value FROM json_each(?)) AND a.source_id <> b.source_id
      AND lower(trim(coalesce(a.verified_value,a.value))) <> lower(trim(coalesce(b.verified_value,b.value)))`, ids),
    q(`INSERT OR IGNORE INTO entry_fts_keys (entry_id) SELECT value FROM json_each(?)`, ids),
    q('DELETE FROM entry_fts WHERE rowid IN (SELECT id FROM entry_fts_keys WHERE entry_id IN (SELECT value FROM json_each(?)))', ids),
    q(`INSERT INTO entry_fts (rowid, entry_id, name, summary, tags, facts, source_titles)
      SELECT k.id, e.id, e.name, e.summary, (SELECT group_concat(tag,' ') FROM entry_tags WHERE entry_id = e.id),
        (SELECT group_concat(f.key || ' ' || f.value,' ') FROM entry_facts f WHERE f.entry_id = e.id AND f.visibility = 'public'
          AND (f.source_id IS NULL OR EXISTS (SELECT 1 FROM visible_sources vs WHERE vs.id = f.source_id AND vs.tier = 'public'))),
        (SELECT group_concat(s.title,' ') FROM visible_sightings vs JOIN sources s ON s.id = vs.source_id WHERE vs.entry_id = e.id AND vs.tier = 'public')
      FROM json_each(?) page CROSS JOIN entries e ON e.id = page.value JOIN entry_fts_keys k ON k.entry_id = e.id
      JOIN visible_entries ve ON ve.id = e.id AND ve.tier = 'public'`, ids),
  ];
}

export function updateDuplicates(ids: string, terms: string) {
  return [
    q('DELETE FROM entry_match_terms WHERE entry_id IN (SELECT value FROM json_each(?))', ids),
    q(`INSERT INTO entry_match_terms (entry_id, scope, term)
      SELECT value ->> 0, value ->> 1, value ->> 2 FROM json_each(?)`, terms),
    q('DELETE FROM duplicate_suggestions WHERE entry_id IN (SELECT value FROM json_each(?))', ids),
    q(`WITH seeds AS (
      SELECT DISTINCT a.scope, a.term FROM entry_match_terms a WHERE a.entry_id IN (SELECT value FROM json_each(?))
    ), useful AS (
      SELECT seeds.* FROM seeds WHERE (SELECT count(*) FROM (SELECT 1 FROM entry_match_terms b
        WHERE b.scope = seeds.scope AND b.term = seeds.term LIMIT 65)) <= 64
    ), shared AS (
      SELECT a.entry_id, b.entry_id AS other_id, a.scope, count(*) AS overlap FROM entry_match_terms a
      JOIN useful u ON u.scope = a.scope AND u.term = a.term
      JOIN entry_match_terms b ON b.scope = a.scope AND b.term = a.term AND b.entry_id <> a.entry_id
      JOIN entries e ON e.id = a.entry_id AND e.stage = 'candidate' JOIN entries peer ON peer.id = b.entry_id AND peer.stage <> 'archived'
      WHERE a.entry_id IN (SELECT value FROM json_each(?)) GROUP BY a.entry_id, b.entry_id, a.scope
    ), similarity AS (
      SELECT entry_id, other_id, max(1.0 * overlap / ((SELECT count(*) FROM entry_match_terms a WHERE a.entry_id = s.entry_id AND a.scope = s.scope)
        + (SELECT count(*) FROM entry_match_terms b WHERE b.entry_id = s.other_id AND b.scope = s.scope) - overlap)) AS score
      FROM shared s GROUP BY entry_id, other_id
    ), ordered AS (
      SELECT *, row_number() OVER (PARTITION BY entry_id ORDER BY score DESC, other_id) AS position FROM similarity WHERE score >= .5
    )
    INSERT INTO duplicate_suggestions (entry_id, other_id, score) SELECT entry_id, other_id, score FROM ordered WHERE position <= 5`, ids, ids),
  ];
}
