import { q } from './ports';
import type { Principal, Row, Storage, Tier } from './ports';
import { assessmentAt, atTier, compositeKey, entryAt, factAt, idsOf, inIds, keyValues, readPage, sourceAt } from './read-queries';
import { rechecks, watchTriggers } from './signal-queries';

const tiers: Tier[] = ['public', 'signed_in', 'owner'];
export const visible = (value: unknown, tier: Tier) => tiers.some((level, index) => value === level && index <= tiers.indexOf(tier));
const byId = (rows: Row[]) => new Map(rows.map(row => [row.id, row]));
const by = (rows: Row[], column: string) => {
  const groups = new Map<unknown, Row[]>();
  for (const row of rows) {
    const group = groups.get(row[column]) ?? [];
    group.push(row);
    groups.set(row[column], group);
  }
  return groups;
};
const omit = (row: Row, ...keys: string[]) => Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)));
const expose = (row: Row, keys: string) => Object.fromEntries(keys.split(' ').map(key => [key, row[key]]));

function memoryClass(facts: Row[]) {
  const measurements = facts.filter(row => row.verification === 'verified' && ['memory class', 'memory_gb', 'memory'].includes(String(row.key).toLowerCase()) && ['gb', 'gib'].includes(String(row.unit).toLowerCase()))
    .map(row => String(row.verified_value ?? row.value).trim()).filter(text => /^\d+(?:\.\d+)?$/.test(text)).map(Number);
  const required = Math.max(0, ...measurements);
  return required > 0 ? [4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 512, 1024].find(size => size >= required) ?? null : null;
}

export const workflowTables = [
  'runs', 'run_sources', 'run_entries', 'run_reports', 'seen', 'needs', 'entry_needs', 'leverage', 'proposals',
  'external_refs', 'dispositions', 'host_profiles', 'fit_assessments', 'tricks', 'measurements', 'unlocks', 'duplicate_suggestions',
] as const;
export type WorkflowTable = typeof workflowTables[number];
const workflowKeys: Partial<Record<WorkflowTable, string[]>> = {
  run_sources: ['run_id', 'source_id'], run_entries: ['run_id', 'entry_id'], seen: ['fingerprint'],
  entry_needs: ['entry_id', 'need_id'], tricks: ['entry_id'], unlocks: ['technique_id', 'model_id'],
  duplicate_suggestions: ['entry_id', 'other_id'],
};
export const personalTables = ['user_states', 'user_notes', 'watches', 'saved_presets', 'submissions'] as const;
export type PersonalTable = typeof personalTables[number];
export class Reader {
  constructor(private readonly storage: Storage, readonly principal: Principal, private readonly privateChips?: ReadonlySet<string>) {}

  static routedProposal(entry: Row, proposal: Row, run: unknown) {
    return { proposal_id: proposal.id, entry: expose(entry, 'id slug name'), proposal: expose(proposal, 'id entry_id destination disposition effort risk what_would_change_the_call'), run_id: run ?? null };
  }

  entrySelect(filter = q('1')) {
    return q(`SELECT e.* FROM entries e WHERE (${filter.sql}) AND ${entryAt(this.principal.tier, 'e')}`, ...filter.values);
  }

  catalogSelect(filter: ReturnType<typeof q>, sort: string, terms: string[], exclusions: boolean, memory: boolean) {
    const tier = this.principal.tier;
    const latestArenaNames = `SELECT group_concat(ar.name, ' ') FROM arenas ar WHERE ${atTier(tier, 'ar')}
      AND EXISTS (SELECT 1 FROM assessment_scores score WHERE score.entry_id = e.id AND score.assessment_id = (
        SELECT a.id FROM assessments a WHERE a.arena_id = ar.id AND a.status = 'published' AND ${assessmentAt(tier, 'a')}
        ORDER BY a.run_at DESC, a.id DESC LIMIT 1))`;
    const basic = "concat_ws(' ', e.name, e.summary, e.body_md, e.vendor, e.kind, e.ring, e.maturity, e.license_class, e.modality)";
    const extended = `concat_ws(' ', ${basic},
      (SELECT group_concat(tag, ' ') FROM entry_tags WHERE entry_id = e.id),
      (SELECT group_concat(concat_ws(' ', f.key, f.value, f.unit, f.claimed_value, f.verified_value), ' ') FROM entry_facts f
        WHERE f.entry_id = e.id AND ${factAt(tier, 'f')}),
      (SELECT group_concat(concat_ws(' ', src.title, s.paraphrase), ' ') FROM sightings s JOIN sources src ON src.id = s.source_id
        WHERE s.entry_id = e.id AND ${atTier(tier, 's')} AND ${sourceAt(tier, 'src')}),
      (${latestArenaNames}))`;
    const shortcut = terms.length > 0 && !exclusions;
    const search = shortcut ? `, CASE WHEN NOT EXISTS (SELECT 1 FROM json_each(?) term WHERE instr(lower(${basic}),term.value) = 0)
      THEN ${basic} ELSE ${extended} END AS search_text` : exclusions ? ', ' + extended + ' AS search_text' : '';
    const fit = !memory ? '' : tier === 'owner' ? ', e.memory_gb' : `, (SELECT json_group_array(json_object('key', f.key,
      'unit', f.unit, 'value', f.value, 'verified_value', f.verified_value, 'verification', f.verification))
      FROM entry_facts f WHERE f.entry_id = e.id AND f.verification = 'verified' AND lower(f.key) IN ('memory class','memory_gb','memory')
      AND ${factAt(tier, 'f')}) AS memory_facts`;
    const heat = `(SELECT heat_${tier} FROM entry_signals WHERE entry_id = e.id)`;
    const sortValue = sort === 'name' ? 'e.name' : sort === 'heat' ? `coalesce(${heat}, 0)` : `coalesce(e.${sort}, '')`;
    return q(`SELECT e.id, e.slug, e.name, e.kind, e.ring, e.summary, e.visibility, ${heat} AS heat, ${sortValue} AS sort_value${search}${fit}
      FROM entries e WHERE (${filter.sql}) AND ${entryAt(tier, 'e')}`, ...(shortcut ? [JSON.stringify(terms)] : []), ...filter.values);
  }

  memory(row: Row) {
    return this.principal.tier === 'owner' ? row.memory_gb : memoryClass(JSON.parse(String(row.memory_facts)) as Row[]);
  }

  async entryDetails(keys: string[]) {
    if (!keys.length) return [];
    const args = JSON.stringify(keys);
    const rows = await this.storage.all(q(`SELECT e.* FROM (SELECT id FROM entries WHERE id ${inIds}
      UNION SELECT id FROM entries WHERE slug ${inIds}) keys CROSS JOIN entries e ON e.id = keys.id WHERE ${entryAt(this.principal.tier, 'e')}`, args, args));
    return this.entries(rows);
  }

  async entryLabels(ids: string[]) {
    if (!ids.length) return [];
    return this.storage.all(q(`SELECT e.id, e.name, e.slug, e.ring FROM (SELECT DISTINCT value FROM json_each(?)) keys
      CROSS JOIN entries e ON e.id = keys.value WHERE ${entryAt(this.principal.tier, 'e')}`, JSON.stringify(ids)));
  }

  async stats() {
    const tier = this.principal.tier;
    const [[entries], [sources], [arenas]] = await Promise.all([
      this.storage.all(q(`SELECT count(*) AS total FROM entries e WHERE e.stage = 'tracked' AND e.kind <> 'release' AND ${entryAt(tier, 'e')}`)),
      this.storage.all(q(`SELECT count(*) AS total FROM sources s WHERE ${sourceAt(tier, 's')} OR nullif(s.public_stub, '') IS NOT NULL`)),
      this.storage.all(q(`SELECT count(*) AS total FROM arenas a WHERE ${atTier(tier, 'a')}`)),
    ]);
    return { entries: entries.total, sources: sources.total, arenas: arenas.total };
  }

  sourceSelect(filter = q('1')) {
    const allowed = sourceAt(this.principal.tier, 's');
    return q(`SELECT s.*, (${allowed}) AS allowed FROM sources s
      WHERE (${filter.sql}) AND ((${allowed}) OR nullif(s.public_stub, '') IS NOT NULL)`, ...filter.values);
  }

  arenaSelect(filter = q('1')) {
    return q(`SELECT a.* FROM arenas a WHERE (${filter.sql}) AND ${atTier(this.principal.tier, 'a')}`, ...filter.values);
  }

  async preview(resource: 'entries' | 'arenas', key?: string) {
    const tier = this.principal.tier;
    const visibility = resource === 'entries' ? entryAt(tier, 'item') : atTier(tier, 'item');
    const condition = key ? 'item.slug = ?' : resource === 'entries' ? "item.kind <> 'release'" : '1';
    const columns = key ? resource === 'entries' ? 'id, slug, name, summary, kind' : 'id, slug, name, description' : 'slug';
    return this.storage.all(q(`SELECT ${columns} FROM ${resource} item WHERE ${condition} AND ${visibility} ORDER BY slug`, ...(key ? [key] : [])));
  }

  sightingSelect(filter = q('1'), entryLabels = false) {
    const tier = this.principal.tier;
    const labels = entryLabels ? ', e.summary AS entry_summary, e.ring AS entry_ring' : '';
    return q(`SELECT s.id, s.source_id, s.entry_id, s.seen_at, s.locator, s.paraphrase, s.stance, s.visibility,
      src.title AS source_title, e.slug AS entry_slug, e.name AS entry_name${labels}
      FROM sightings s CROSS JOIN entries e ON e.id = s.entry_id CROSS JOIN sources src ON src.id = s.source_id
      WHERE (${filter.sql}) AND ${atTier(tier, 's')} AND ${entryAt(tier, 'e')} AND ${sourceAt(tier, 'src')}`, ...filter.values);
  }

  sightings(rows: Row[]) {
    return rows.map(row => expose(row, 'id source_id entry_id seen_at locator paraphrase stance visibility'));
  }

  async sources(rows: Row[], entryLabels = false) {
    if (!rows.length) return [];
    const tier = this.principal.tier;
    const ids = idsOf(rows.filter(row => row.allowed));
    const [sightings, series, links, rates] = await Promise.all([
      this.storage.all(this.sightingSelect(q('s.source_id ' + inIds, ids), entryLabels)),
      this.storage.all(q(`SELECT sr.*, rates.hit_${tier} AS hit_rate FROM source_series sr
        LEFT JOIN series_signals rates ON rates.series_id = sr.id
        WHERE sr.id IN (SELECT series_id FROM sources WHERE id ${inIds}) AND ${atTier(tier, 'sr')}`, ids)),
      tier === 'owner' ? this.storage.all(q('SELECT * FROM source_links WHERE source_id ' + inIds, ids)) : [],
      this.storage.all(q(`SELECT source_id, hit_${tier} AS hit_rate FROM source_signals WHERE source_id ${inIds}`, ids)),
    ]);
    const seriesById = byId(series);
    const linksBySource = by(links, 'source_id');
    const sightingsBySource = by(sightings, 'source_id');
    const ratesBySource = new Map(rates.map(row => [row.source_id, row.hit_rate]));
    return rows.map(row => row.allowed ? {
      ...expose(row, 'id kind title url channel_or_author published_at summary reliability_note visibility duration_seconds language extraction_method reach_state'),
      series: seriesById.has(row.series_id) ? omit(seriesById.get(row.series_id)!, 'reliability') : null,
      hit_rate: ratesBySource.get(row.id) ?? null,
      links: linksBySource.get(row.id) ?? [],
      sightings: (sightingsBySource.get(row.id) ?? []).map(item => ({
        ...this.sightings([item])[0], ...(entryLabels ? expose(item, 'entry_slug entry_name entry_summary entry_ring') : {}),
      })),
    } : { id: row.id, kind: 'other', title: 'Private source', summary: row.public_stub, visibility: 'public', is_stub: true, sightings: [] });
  }

  eventSelect(filter = q('1')) {
    const { tier, user } = this.principal;
    const replacement = tier === 'owner' ? '1' : `(ev.kind <> 'superseded' OR EXISTS
      (SELECT 1 FROM entries replacement WHERE replacement.id = ev.replacement_id AND ${entryAt(tier, 'replacement')}))`;
    return q(`SELECT ev.* FROM events ev WHERE (${filter.sql}) AND ${atTier(tier, 'ev')}
      AND (ev.user_id IS NULL OR ev.user_id = ?) AND ${replacement}
      AND (ev.entry_id IS NULL OR EXISTS (SELECT 1 FROM entries e WHERE e.id = ev.entry_id AND ${entryAt(tier, 'e')}))
      AND (ev.source_id IS NULL OR EXISTS (SELECT 1 FROM sources s WHERE s.id = ev.source_id AND ${sourceAt(tier, 's')}))
      AND (ev.arena_id IS NULL OR EXISTS (SELECT 1 FROM arenas ar WHERE ar.id = ev.arena_id AND ${atTier(tier, 'ar')}))
      AND (ev.kind <> 'rank_changed' OR EXISTS (SELECT 1 FROM assessments a JOIN arenas ar ON ar.id = a.arena_id
        WHERE a.id = ev.assessment_id AND a.status = 'published' AND ${atTier(tier, 'ar')} AND ${assessmentAt(tier, 'a')}))`, ...filter.values, user ?? null);
  }

  events(rows: Row[]) {
    return rows.map(row => this.principal.tier === 'owner' ? omit(row, 'user_id') :
      expose(row, 'id kind entry_id source_id arena_id assessment_id occurred_at visibility'));
  }

  async rankings(arenaRows: Row[], history = true) {
    const standings = new Map<unknown, Row[]>();
    if (!arenaRows.length) return { arenas: [], standings };
    const tier = this.principal.tier;
    const ids = idsOf(arenaRows);
    const eligible = `FROM assessments a WHERE a.arena_id ${inIds} AND ${assessmentAt(tier, 'a')}`;
    const [criteria, members, assessments] = await Promise.all([
      this.storage.all(q('SELECT * FROM arena_criteria WHERE arena_id ' + inIds, ids)),
      history ? this.storage.all(q(`SELECT m.* FROM arena_members m JOIN entries e ON e.id = m.entry_id
        WHERE m.arena_id ${inIds} AND ${atTier(tier, 'm')} AND ${entryAt(tier, 'e')}`, ids)) : [],
      this.storage.all(history ? q('SELECT a.* ' + eligible, ids) : q(`SELECT picked.* FROM json_each(?) arena
        CROSS JOIN assessments picked ON picked.id IN (SELECT a.id FROM assessments a
          WHERE a.arena_id = arena.value AND a.status = 'published' AND ${assessmentAt(tier, 'a')}
          ORDER BY a.run_at DESC, a.id DESC LIMIT 2)`, ids)),
    ]);
    const assessmentIds = idsOf(assessments);
    const [scores, entryEvidence, sourceEvidence] = assessments.length ? await Promise.all([
      this.storage.all(q(`SELECT s.*, e.name AS entry_name, e.slug AS entry_slug FROM assessment_scores s
        JOIN entries e ON e.id = s.entry_id WHERE s.assessment_id ${inIds} AND ${entryAt(tier, 'e')}`, assessmentIds)),
      history ? this.storage.all(q('SELECT * FROM assessment_entry_evidence WHERE assessment_id ' + inIds, assessmentIds)) : [],
      history ? this.storage.all(q('SELECT * FROM assessment_source_evidence WHERE assessment_id ' + inIds, assessmentIds)) : [],
    ]) : [[], [], []];
    const criteriaByArena = by(criteria, 'arena_id');
    const membersByArena = by(members, 'arena_id');
    const assessmentsByArena = by(assessments, 'arena_id');
    const scoresByAssessment = by(scores, 'assessment_id');
    const evidenceEntries = by(entryEvidence, 'assessment_id');
    const evidenceSources = by(sourceEvidence, 'assessment_id');
    const arenas = arenaRows.map(arena => {
      const arenaCriteria = criteriaByArena.get(arena.id) ?? [];
      const criterionIds = byId(arenaCriteria);
      const runs = (assessmentsByArena.get(arena.id) ?? [])
        .sort((a, b) => String(b.run_at).localeCompare(String(a.run_at)) || String(b.id).localeCompare(String(a.id)))
        .map(assessment => {
          const scoreRows = (scoresByAssessment.get(assessment.id) ?? []).filter(score => criterionIds.has(score.criterion_id));
          const ranks = new Map<unknown, number>();
          for (const score of scoreRows) ranks.set(score.entry_id, Math.min(ranks.get(score.entry_id) ?? Infinity, Number(score.rank)));
          const order = new Map<number, number>();
          [...ranks.values()].sort((a, b) => a - b).forEach((rank, index) => { if (!order.has(rank)) order.set(rank, index + 1); });
          const ranked: Row[] = scoreRows.map(score => ({ ...score, rank: order.get(ranks.get(score.entry_id)!), criterion: score.criterion_name ?? criterionIds.get(score.criterion_id)?.name }));
          return { ...assessment, status: assessment.status, scores: ranked,
            evidence_entries: (evidenceEntries.get(assessment.id) ?? []).map(row => row.entry_id),
            evidence_sources: (evidenceSources.get(assessment.id) ?? []).map(row => row.source_id) };
        });
      const [latest = null, prior] = runs.filter(item => item.status === 'published');
      const latestScores = by(latest?.scores ?? [], 'entry_id');
      const priorRanks = new Map(prior?.scores.map(score => [score.entry_id, score.rank]));
      for (const [id, ranked] of latestScores) {
        const group = standings.get(id) ?? [];
        group.push({ arena: arena.name, slug: arena.slug, rank: ranked[0].rank, of: latestScores.size, prior_rank: priorRanks.get(id), scores: ranked });
        standings.set(id, group);
      }
      return { ...omit(arena, 'ranking_revision'), criteria: arenaCriteria.filter(row => row.active === 1).map(row => omit(row, 'active')),
        members: (membersByArena.get(arena.id) ?? []).map(row => row.entry_id), latest, history: runs };
    });
    return { arenas, standings };
  }

  async entries(core: Row[], standings?: Map<unknown, Row[]>, activity?: Row[]): Promise<Row[]> {
    if (!core.length) return [];
    const tier = this.principal.tier;
    const chipFields = this.privateChips;
    const ids = idsOf(core);
    const references = JSON.stringify([...new Set(core.flatMap(row => [row.parent_id, row.superseded_by]).filter(Boolean))]);
    const rows = (table: string, column = 'entry_id') => this.storage.all(q('SELECT * FROM ' + table + ' WHERE ' + column + ' ' + inIds, ids));
    const [facts, sightings, tags, links, privateFields, children, related, signals, validReferences, events, ranks, contradictions] = await Promise.all([
      this.storage.all(q(`SELECT f.* FROM entry_facts f WHERE f.entry_id ${inIds} AND ${factAt(tier, 'f')}`, ids)),
      this.storage.all(this.sightingSelect(q('s.entry_id ' + inIds, ids))),
      rows('entry_tags'), rows('entry_links'),
      tier === 'owner' ? rows('entry_fields_private') : [],
      this.storage.all(q(`SELECT e.id, e.parent_id, e.slug, e.name, e.version, e.summary FROM json_each(?) keys
        CROSS JOIN entries e INDEXED BY entry_parent ON e.parent_id = keys.value WHERE e.kind = 'release' AND ${entryAt(tier, 'e')}`, ids)),
      this.storage.all(q(`SELECT s.older AS entry_id, e.id, e.slug, e.name, e.version, 'newer' AS relation, s.decided_at
        FROM supersessions s CROSS JOIN entries e ON e.id = s.newer WHERE s.older ${inIds} AND ${entryAt(tier, 'e')}
        UNION ALL SELECT s.newer, e.id, e.slug, e.name, e.version, 'older', s.decided_at
        FROM supersessions s CROSS JOIN entries e ON e.id = s.older WHERE s.newer ${inIds} AND ${entryAt(tier, 'e')}`, ids, ids)),
      rows('entry_signals'),
      references === '[]' ? [] : this.entryLabels(JSON.parse(references) as string[]),
      activity ?? this.storage.all(this.eventSelect(q('ev.entry_id ' + inIds, ids))).then(rows => this.events(rows)),
      standings ?? this.storage.all(this.arenaSelect(q(`a.id IN (SELECT r.arena_id FROM assessment_scores s
        JOIN assessments r ON r.id = s.assessment_id WHERE s.entry_id ${inIds})`, ids))).then(rows => this.rankings(rows, false)).then(result => result.standings),
      this.storage.all(q(`SELECT c.* FROM contradictions c JOIN entry_facts a ON a.id = c.fact_a JOIN entry_facts b ON b.id = c.fact_b
        WHERE c.entry_id ${inIds} AND a.entry_id = c.entry_id AND b.entry_id = c.entry_id AND ${factAt(tier, 'a')} AND ${factAt(tier, 'b')}`, ids)),
    ]);
    const groups = [facts, sightings, tags, links, privateFields, related, events, contradictions].map(items => by(items, 'entry_id'));
    const releases = by(children, 'parent_id');
    const signalsById = new Map(signals.map(row => [row.entry_id, row]));
    const visibleRefs = byId(validReferences);
    return core.map(row => {
      const [entryFacts, entrySightings, entryTags, entryLinks, fields, related, events, contradictions] = groups.map(group => group.get(row.id) ?? []);
      const signal = signalsById.get(row.id);
      return {
        ...expose(row, 'id slug name kind summary body_md hosting license_class modality size_label active_params vendor maturity cost_class ring house_status first_seen last_checked recheck_after recheck_kind visibility stage family version created_at updated_at'),
        memory_gb: tier === 'owner' ? row.memory_gb : memoryClass(entryFacts),
        superseded_by: visibleRefs.has(row.superseded_by) ? row.superseded_by : null,
        parent_id: visibleRefs.has(row.parent_id) ? row.parent_id : null,
        releases: (releases.get(row.id) ?? []).map(item => omit(item, 'parent_id')),
        tags: entryTags.map(tag => tag.tag), facts: entryFacts, links: entryLinks,
        sightings: entrySightings.map(item => omit(item, 'entry_slug', 'entry_name')),
        events, standings: ranks.get(row.id) ?? [], related: related.map(item => omit(item, 'entry_id')), contradictions,
        heat: signal?.['heat_' + tier] ?? null, stale: Boolean(signal?.stale),
        ...(tier === 'owner' ? { ...expose(row, 'canonical_url'), private_fields: chipFields ?
          fields.map(field => ({ ...field, chip: chipFields.has(String(field.field)) })) : fields } : {}),
      };
    });
  }

  async board() {
    const tier = this.principal.tier;
    const [core, sourceRows, arenaRows, activity, supersessions] = await Promise.all([
      this.storage.all(this.entrySelect()), this.storage.all(this.sourceSelect()), this.storage.all(this.arenaSelect()),
      this.storage.all(this.eventSelect()).then(rows => this.events(rows)),
      this.storage.all(q(`SELECT s.* FROM supersessions s JOIN entries older ON older.id = s.older JOIN entries newer ON newer.id = s.newer
        WHERE ${entryAt(tier, 'older')} AND ${entryAt(tier, 'newer')}`)),
    ]);
    const [{ arenas, standings }, sources] = await Promise.all([this.rankings(arenaRows), this.sources(sourceRows)]);
    const entries = await this.entries(core, standings, activity);
    return { entries, sources, arenas, events: activity,
      sightings: entries.flatMap(row => this.sightings(row.sightings as Row[])),
      supersessions: tier === 'owner' ? supersessions : supersessions.map(row => omit(row, 'reason')),
      contradictions: entries.flatMap(row => row.contradictions as Row[]),
    };
  }

  reportSelect(filter = q('1')) {
    return q(`SELECT r.id, r.run_id, r.kind, r.visibility,
      CASE WHEN r.parts IS NULL THEN r.body ELSE (SELECT group_concat(body, '') FROM
        (SELECT body FROM run_report_chunks WHERE report_id = r.id ORDER BY part)) END AS body
      FROM run_reports r WHERE (${filter.sql}) AND ${atTier(this.principal.tier, 'r')}
        AND (r.parts IS NULL OR r.parts = (SELECT count(*) FROM run_report_chunks WHERE report_id = r.id))`, ...filter.values);
  }

  reportRows(rows: Row[], includeRun = false) {
    return rows.map(row => includeRun && this.principal.tier === 'owner' ? row : omit(row, 'run_id'));
  }

  async reports(includeRun = false) {
    const query = this.reportSelect();
    return this.reportRows(await this.storage.all(q(query.sql + ' ORDER BY r.id', ...query.values)), includeRun);
  }

  private workflowSelect(table: WorkflowTable, filter = q('1'), paged = false) {
    if (table === 'run_reports') return this.reportSelect(filter);
    if (table === 'runs') return q(`SELECT r.*,
      (SELECT count(*) FROM proposal_runs WHERE run_id = r.id) AS proposals_routed,
      ${paged ? '(SELECT count(*) FROM run_entries WHERE run_id = r.id) AS entry_count,' : ''}
      (SELECT count(*) FROM run_sources WHERE run_id = r.id) AS source_count FROM runs r WHERE ${filter.sql}`, ...filter.values);
    return q('SELECT r.* FROM ' + table + ' r WHERE ' + filter.sql, ...filter.values);
  }

  async workflow(table: WorkflowTable, filter = q('1')) {
    if (this.principal.tier !== 'owner' || !workflowTables.includes(table)) return [];
    const query = this.workflowSelect(table, filter);
    return this.storage.all(q(query.sql + ' ORDER BY ' + (workflowKeys[table] ?? ['id']).join(', '), ...query.values));
  }

  async workflowPage(table: WorkflowTable, url: URL, filter = q('1')) {
    if (this.principal.tier !== 'owner' || !workflowTables.includes(table)) return { items: [], total: 0, next_cursor: null };
    const keys = workflowKeys[table];
    const keyColumns = keys ?? ['id'];
    const page = await readPage(this.storage, url, this.workflowSelect(table, filter, true), keyColumns.map(column => ({ column })), keyColumns, Boolean(keys));
    return { ...page, items: page.items.map(row => keys ? { ...row, key: compositeKey(row, keys) } : row) };
  }

  async workflowItem(table: WorkflowTable, key: string) {
    const keys = workflowKeys[table];
    const columns = keys ?? ['id'];
    const values = keyValues(key, columns, Boolean(keys));
    if (!values) return undefined;
    const [row] = await this.workflow(table, q(columns.map(column => 'r.' + column + ' = ?').join(' AND '), ...values));
    return row && keys ? { ...row, key: compositeKey(row, keys) } : row;
  }

  async unresolvedRuns() {
    if (this.principal.tier !== 'owner') return [];
    return this.storage.all(q("SELECT u.run_id, u.entry_id FROM run_unresolved u JOIN runs r ON r.id = u.run_id WHERE r.status IN ('open','partial') ORDER BY u.run_id, u.entry_id"));
  }

  async digest(since: string, until: string) {
    if (this.principal.tier !== 'owner') return null;
    const [headlines, due, [changes]] = await Promise.all([
      this.storage.all(q(`SELECT id, slug, name, summary, count(*) OVER () AS total FROM entries
        WHERE stage = 'candidate' AND created_at >= ? ORDER BY id LIMIT 100`, since)),
      this.storage.all(rechecks(until)),
      this.storage.all(q(`SELECT count(*) AS total FROM events WHERE occurred_at >= ?
        AND kind IN ('rank_changed','ring_changed','status_changed','superseded')`, since)),
    ]);
    if (!headlines.length && !due.length && !changes.total) return null;
    return {
      candidates: headlines.map(row => omit(row, 'total')), candidate_total: headlines[0]?.total ?? 0,
      due: due.map(row => omit(row, 'total')), due_total: due[0]?.total ?? 0, changes: changes.total,
    };
  }

  async runProposals(run: string) {
    if (this.principal.tier !== 'owner') return [];
    const rows = await this.storage.all(q('SELECT p.*, pr.snapshot FROM proposals p JOIN proposal_runs pr ON p.id = pr.proposal_id WHERE pr.run_id = ? ORDER BY p.id', run));
    return rows.map(row => row.snapshot ? JSON.parse(String(row.snapshot)) as Row : omit(row, 'snapshot'));
  }

  async runEntryIds(run: string) {
    if (this.principal.tier !== 'owner') return [];
    return this.storage.all(q('SELECT entry_id FROM run_entries WHERE run_id = ? ORDER BY entry_id', run));
  }

  async runsByNumber(number: number) {
    if (this.principal.role !== 'ingest') return [];
    return this.storage.all(q('SELECT id, number, status FROM runs WHERE number = ?', number));
  }

  async personal(table: PersonalTable, url: URL, key?: string) {
    const { user, tier } = this.principal;
    if (!user || !personalTables.includes(table)) return { items: [], total: 0, next_cursor: null };
    const linked = table !== 'submissions' && table !== 'saved_presets';
    const filters = [q('p.user_id = ?', user)];
    const entry = url.searchParams.get('entry');
    const state = url.searchParams.get('state');
    if (linked && entry) filters.push(q('p.entry_id = ?', entry));
    if (table === 'submissions' && key) filters.push(q('p.id = ?', key));
    if (table === 'submissions' && state) filters.push(q('p.state = ?', state));
    const source = linked ? `SELECT p.*, e.name AS entry_name, e.slug AS entry_slug FROM ${table} p
      CROSS JOIN entries e ON e.id = p.entry_id WHERE ${entryAt(tier, 'e')} AND ` : 'SELECT p.* FROM ' + table + ' p WHERE ';
    const select = q(source + filters.map(filter => filter.sql).join(' AND '), ...filters.flatMap(filter => filter.values));
    const column = linked ? 'entry_id' : 'id';
    const result = await readPage(this.storage, url, select, [{ column }], [column]);
    const targetIds = table === 'submissions' ? result.items.flatMap(row => typeof row.resulting_entry_id === 'string' ? [row.resulting_entry_id] : []) : [];
    const targets = targetIds.length ? await this.storage.all(this.entrySelect(q('e.id ' + inIds, JSON.stringify(targetIds)))) : [];
    const ids = byId(targets);
    const items = result.items.map(row => table === 'submissions' ? {
      ...omit(row, 'user_id', 'decided_by', 'duplicate_of', 'duplicate_entry_id'),
      resulting_entry_id: ids.has(row.resulting_entry_id) ? row.resulting_entry_id : null,
    } : {
      ...omit(row, 'user_id', 'entry_slug', 'entry_name'),
      ...(linked ? { entry: { id: row.entry_id, slug: row.entry_slug, name: row.entry_name } } : {}),
    });
    return { ...result, items };
  }

  async changes(url: URL, since: string, watched = false, service = false) {
    const filter = watched && this.principal.user ? q(`ev.occurred_at > ? AND EXISTS (SELECT 1 FROM watches w
      JOIN json_each(CASE WHEN json_valid(w.triggers) THEN w.triggers ELSE '[]' END) trigger
        ON trigger.value = json_extract(?, '$.' || ev.kind)
      WHERE w.user_id = ? AND w.entry_id = ev.entry_id)`, since, JSON.stringify(watchTriggers), this.principal.user) : q('ev.occurred_at > ?', since);
    const order = service ? [{ column: 'id' }] : [{ column: 'occurred_at', descending: true }, { column: 'id', descending: true }];
    const activity = !service && url.searchParams.get('activity') === 'true';
    const selection = activity ? q(filter.sql + " AND ev.kind NOT GLOB 'write_*' AND ev.kind NOT GLOB 'submission_*'", ...filter.values) : filter;
    const page = await readPage(this.storage, url, this.eventSelect(selection), order);
    const items = this.events(page.items);
    if (service || !items.length) return { ...page, items };
    const entryIds = items.flatMap(row => typeof row.entry_id === 'string' ? [row.entry_id] : []);
    const arenaIds = items.flatMap(row => typeof row.arena_id === 'string' ? [row.arena_id] : []);
    const [entries, arenas] = await Promise.all([
      this.entryLabels(entryIds),
      arenaIds.length ? this.storage.all(this.arenaSelect(q('a.id ' + inIds, JSON.stringify(arenaIds)))) : [],
    ]);
    const entriesById = byId(entries);
    const arenasById = byId(arenas);
    return { ...page, items: items.map(row => {
      const entry = entriesById.get(row.entry_id);
      const arena = arenasById.get(row.arena_id);
      return { ...row, ...(entry ? { entry: expose(entry, 'slug name ring') } : {}), ...(arena ? { arena: expose(arena, 'slug name') } : {}) };
    }) };
  }

  async ownerEvents(url: URL) {
    if (this.principal.tier !== 'owner' || !this.principal.user || this.principal.role) return { items: [], total: 0, next_cursor: null };
    const page = await readPage(this.storage, url, q('SELECT * FROM events'), [{ column: 'occurred_at', descending: true }, { column: 'id', descending: true }]);
    return { ...page, items: page.items.map(row => row.user_id ? expose(row, 'id kind entry_id source_id arena_id occurred_at visibility') : omit(row, 'user_id')) };
  }

  async submissionQueue(url: URL, approved = false) {
    if (approved ? this.principal.role !== 'ingest' : this.principal.tier !== 'owner') return { items: [], total: 0, next_cursor: null };
    const pending = url.searchParams.get('pending') === 'true';
    const select = approved ? q("SELECT id, url, canonical_url, note, state, created_at FROM submissions WHERE state = 'approved'") :
      q('SELECT * FROM submissions' + (pending ? " WHERE state IN ('queued','awaiting_approval','flagged')" : ''));
    const page = await readPage(this.storage, url, select, [{ column: 'created_at', descending: true }, { column: 'id', descending: true }]);
    return { ...page, items: page.items.map(row => omit(row, 'user_id')) };
  }

  async supersessionRefs(entry: string) {
    if (this.principal.tier !== 'owner') return [];
    return this.storage.all(q('SELECT r.* FROM external_refs r LEFT JOIN proposals p ON p.id = r.proposal_id WHERE r.entry_id = ? OR p.entry_id = ? ORDER BY r.id', entry, entry));
  }

  async account() {
    if (!this.principal.user) return null;
    const [row] = await this.storage.all(q('SELECT display_name, prefs_json, last_visit FROM users WHERE id = ?', this.principal.user));
    return row ?? null;
  }
}
