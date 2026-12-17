import { q } from './ports';
import type { Value } from './ports';
import type { Writer } from './write';

export async function rankChanges(writer: Writer, assessment: string, arena: string, visibility: Value) {
  const revision = await writer.find('arenas', 'id', arena);
  const options = await writer.storage.all(q(`WITH eligible AS (
    SELECT v.*, a.status, old_tier.level AS old_level, new_tier.level AS new_level
    FROM visible_assessments v JOIN assessments a ON a.id = v.id
    JOIN visibility_tiers old_tier ON old_tier.tier = a.visibility
    CROSS JOIN visibility_tiers new_tier WHERE v.arena_id = ? AND new_tier.tier = ?
  ), versions AS (
    SELECT id, arena_id, tier, level, run_at, 0 AS phase FROM eligible WHERE status = 'published' AND level >= old_level
    UNION ALL
    SELECT id, arena_id, tier, level, run_at, 1 FROM eligible WHERE (id = ? AND level >= new_level)
      OR (id <> ? AND status = 'published' AND level >= old_level)
  ), ordered AS (
    SELECT *, row_number() OVER (PARTITION BY tier, phase ORDER BY run_at DESC, id DESC) AS position FROM versions
  ), raw_ranks AS (
    SELECT o.phase, o.tier, s.entry_id, min(s.rank) AS raw_rank FROM ordered o
    JOIN assessment_scores s ON s.assessment_id = o.id JOIN visible_entries ve ON ve.id = s.entry_id AND ve.tier = o.tier
    JOIN arena_criteria c ON c.id = s.criterion_id AND c.arena_id = o.arena_id
    WHERE o.position = 1 GROUP BY o.phase, o.tier, s.entry_id
  ), ranks AS (
    SELECT *, rank() OVER (PARTITION BY phase, tier ORDER BY raw_rank) AS rank FROM raw_ranks
  ), keys AS (
    SELECT DISTINCT entry_id, tier FROM ranks
  )
  SELECT k.entry_id, min(o.level) AS level FROM keys k
  JOIN ordered o ON o.tier = k.tier AND o.phase = 1 AND o.position = 1 AND o.id = ?
  LEFT JOIN ranks b ON b.entry_id = k.entry_id AND b.tier = k.tier AND b.phase = 0
  LEFT JOIN ranks a ON a.entry_id = k.entry_id AND a.tier = k.tier AND a.phase = 1
  WHERE b.rank IS NOT a.rank GROUP BY k.entry_id`, arena, visibility, assessment, assessment, assessment));
  guardRanking(writer, arena, revision?.ranking_revision as Value);
  const tiers = ['public', 'signed_in', 'owner'];
  if (options.length) {
    const changes = options.map(row => ({ id: writer.id(), entry_id: row.entry_id, visibility: tiers[Number(row.level)] }));
    writer.add(q(`INSERT INTO events (id, kind, entry_id, arena_id, assessment_id, occurred_at, actor, visibility)
      SELECT value ->> 'id', 'rank_changed', value ->> 'entry_id', ?, ?, ?, ?, value ->> 'visibility' FROM json_each(?)`,
    arena, assessment, writer.now, writer.scope.principal.actor ?? null, JSON.stringify(changes)));
  }
}

export function guardRanking(writer: Writer, arena: string, revision: Value) {
  writer.add(q('UPDATE arenas SET ranking_revision = CASE WHEN ranking_revision = ? THEN ranking_revision + 1 ELSE NULL END WHERE id = ?', revision, arena));
}
