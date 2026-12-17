import { base64url, q } from './ports';
import type { Principal, Row, Storage, Tier } from './ports';
import { rechecks, watchTriggers } from './signal-queries';

const tiers: Tier[] = ['public', 'signed_in', 'owner'];
export const visible = (value: unknown, tier: Tier) => tiers.some((level, index) => value === level && index <= tiers.indexOf(tier));
export const recheckDue = (row: Row, now: string) => row.stage === 'tracked' && Date.parse(String(row.recheck_after)) <= Date.parse(now) &&
  (row.last_checked == null || Date.parse(String(row.last_checked)) < Date.parse(String(row.recheck_after)));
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
const boardTables = [
  'entries', 'entry_tags', 'entry_links', 'entry_facts', 'sources', 'source_series', 'source_links', 'sightings', 'arenas',
  'arena_criteria', 'arena_members', 'assessments', 'assessment_scores', 'assessment_entry_evidence',
  'assessment_source_evidence', 'events', 'supersessions', 'contradictions', 'entry_signals', 'source_signals', 'series_signals',
] as const;

export class Reader {
  constructor(private readonly storage: Storage, readonly principal: Principal) {}

  static routedProposal(entry: Row, proposal: Row, run: unknown) {
    return { proposal_id: proposal.id, entry: expose(entry, 'id slug name'), proposal: expose(proposal, 'id entry_id destination disposition effort risk what_would_change_the_call'), run_id: run ?? null };
  }

  async board() {
    const tier = this.principal.tier;
    const owner = tier === 'owner';
    const results = await Promise.all(boardTables.map(table => this.storage.all(q('SELECT * FROM ' + table))));
    const raw = Object.fromEntries(boardTables.map((table, index) => [table, results[index]])) as Record<typeof boardTables[number], Row[]>;
    const rows = (items: Row[]) => items.filter(item => visible(item.visibility, tier));
    const visibleCore = rows(raw.entries).filter(row => owner || row.stage === 'tracked');
    const parents = byId(visibleCore.filter(row => row.kind !== 'release'));
    const core = visibleCore.filter(row => owner || row.kind !== 'release' || parents.has(row.parent_id));
    const entries = byId(core);
    const series = byId(rows(raw.source_series));
    const privateSeries = new Set(raw.source_series.filter(row => ['newsletter', 'mailbox'].includes(String(row.shape))).map(row => row.id));
    const sourceRows = rows(raw.sources).filter(row => owner || (!['email', 'conversation'].includes(String(row.kind)) && (row.series_id == null || (series.has(row.series_id) && !privateSeries.has(row.series_id)))));
    const sourceIds = byId(sourceRows);
    const seriesSignals = new Map(raw.series_signals.map(row => [row.series_id, row]));
    const sightings = rows(raw.sightings).filter(row => entries.has(row.entry_id) && sourceIds.has(row.source_id))
      .map(row => expose(row, 'id source_id entry_id seen_at locator paraphrase stance visibility'));
    const sightingGroups = by(sightings, 'source_id');
    const sourceLinks = by(raw.source_links, 'source_id');
    const sourceSignals = new Map(raw.source_signals.map(row => [row.source_id, row]));
    const sources: Row[] = sourceRows.map(row => ({
      ...expose(row, 'id kind title url channel_or_author published_at summary reliability_note visibility duration_seconds language extraction_method reach_state'),
      series: series.has(row.series_id) ? { ...omit(series.get(row.series_id)!, 'reliability'), hit_rate: seriesSignals.get(row.series_id)?.['hit_' + tier] ?? null } : null,
      hit_rate: sourceSignals.get(row.id)?.['hit_' + tier] ?? null,
      links: owner ? sourceLinks.get(row.id) ?? [] : [],
      sightings: sightingGroups.get(row.id) ?? [],
    }));
    if (!owner) {
      for (const source of raw.sources.filter(row => typeof row.public_stub === 'string' && row.public_stub && !sourceIds.has(row.id))) {
        sources.push({ id: source.id, kind: 'other', title: 'Private source', summary: source.public_stub, visibility: 'public', is_stub: true, sightings: [] });
      }
    }
    const facts = rows(raw.entry_facts).filter(row => entries.has(row.entry_id) && (row.source_id == null || sourceIds.has(row.source_id)));
    const factIds = byId(facts);
    const factGroups = by(facts, 'entry_id');
    const contradictions = raw.contradictions.filter(row => factIds.has(row.fact_a) && factIds.has(row.fact_b));
    const contradictionGroups = by(contradictions, 'entry_id');
    const tags = by(raw.entry_tags, 'entry_id');
    const links = by(raw.entry_links, 'entry_id');
    const privateFields = by(owner ? await this.storage.all(q('SELECT entry_id, field, value FROM entry_fields_private')) : [], 'entry_id');
    const arenaRows = rows(raw.arenas);
    const arenaIds = byId(arenaRows);
    const criteria = by(raw.arena_criteria, 'arena_id');
    const members = by(rows(raw.arena_members).filter(row => entries.has(row.entry_id)), 'arena_id');
    const scores = by(raw.assessment_scores, 'assessment_id');
    const evidenceEntries = by(raw.assessment_entry_evidence, 'assessment_id');
    const evidenceSources = by(raw.assessment_source_evidence, 'assessment_id');
    const assessments = by(rows(raw.assessments).filter(row => (owner || row.status === 'published') && arenaIds.has(row.arena_id)), 'arena_id');
    const standings = new Map<unknown, Row[]>();
    const published = new Set<unknown>();
    const arenas: Row[] = arenaRows.map(arena => {
      const arenaCriteria = criteria.get(arena.id) ?? [];
      const criterionIds = byId(arenaCriteria);
      const history = (assessments.get(arena.id) ?? []).sort((a, b) => String(b.run_at).localeCompare(String(a.run_at)) || String(b.id).localeCompare(String(a.id)))
        .flatMap(assessment => {
          const entryEvidence = evidenceEntries.get(assessment.id) ?? [];
          const sourceEvidence = evidenceSources.get(assessment.id) ?? [];
          if (!owner && (entryEvidence.some(item => !entries.has(item.entry_id)) || sourceEvidence.some(item => !sourceIds.has(item.source_id)))) return [];
          if (assessment.status === 'published') published.add(assessment.id);
          const scoreRows = (scores.get(assessment.id) ?? []).filter(score => entries.has(score.entry_id) && criterionIds.has(score.criterion_id));
          const minimumRanks = new Map<unknown, number>();
          for (const score of scoreRows) minimumRanks.set(score.entry_id, Math.min(minimumRanks.get(score.entry_id) ?? Infinity, Number(score.rank)));
          const order = [...minimumRanks.values()].sort((a, b) => a - b);
          const ranked = scoreRows.map(score => ({ ...score, entry_id: score.entry_id, rank: order.indexOf(minimumRanks.get(score.entry_id)!) + 1, entry_slug: entries.get(score.entry_id)?.slug, entry_name: entries.get(score.entry_id)?.name, criterion: score.criterion_name ?? criterionIds.get(score.criterion_id)?.name }));
          return [{ ...assessment, status: assessment.status, scores: ranked, evidence_entries: entryEvidence.map(row => row.entry_id), evidence_sources: sourceEvidence.map(row => row.source_id) }];
        });
      const latest = history.find(item => item.status === 'published') ?? null;
      const prior = history.filter(item => item.status === 'published')[1];
      const latestScores = by(latest?.scores ?? [], 'entry_id');
      for (const [id, ranked] of latestScores) {
        const group = standings.get(id) ?? [];
        const oldRank = prior?.scores.find(score => score.entry_id === id)?.rank;
        group.push({ arena: arena.name, slug: arena.slug, rank: ranked[0].rank, of: latestScores.size, prior_rank: oldRank, scores: ranked });
        standings.set(id, group);
      }
      return { ...omit(arena, 'ranking_revision'), criteria: arenaCriteria.filter(row => row.active === 1).map(row => omit(row, 'active')), members: (members.get(arena.id) ?? []).map(row => row.entry_id), latest, history };
    });
    const supersessions = raw.supersessions.filter(row => entries.has(row.older) && entries.has(row.newer));
    const events = rows(raw.events).filter(row =>
      (row.entry_id == null || entries.has(row.entry_id)) && (row.source_id == null || sourceIds.has(row.source_id)) &&
      (row.arena_id == null || arenaIds.has(row.arena_id)) && (row.user_id == null || row.user_id === this.principal.user) &&
      (owner || row.kind !== 'superseded' || entries.has(row.replacement_id)) &&
      (row.kind !== 'rank_changed' || published.has(row.assessment_id)),
    ).map(row => owner ? omit(row, 'user_id') : expose(row, 'id kind entry_id source_id arena_id assessment_id occurred_at visibility'));
    const eventsByEntry = by(events, 'entry_id');
    const sightingsByEntry = by(sightings, 'entry_id');
    const signals = new Map(raw.entry_signals.map(row => [row.entry_id, row]));
    const items: Row[] = core.map(row => {
      const signal = signals.get(row.id);
      const entryFacts = factGroups.get(row.id) ?? [];
      return {
        ...expose(row, 'id slug name kind summary body_md hosting license_class modality size_label active_params vendor maturity cost_class ring house_status first_seen last_checked recheck_after recheck_kind visibility stage family version created_at updated_at'),
        memory_gb: owner ? row.memory_gb : memoryClass(entryFacts),
        superseded_by: entries.has(row.superseded_by) ? row.superseded_by : null,
        parent_id: entries.has(row.parent_id) ? row.parent_id : null,
        releases: core.filter(child => child.kind === 'release' && child.parent_id === row.id).map(child => expose(child, 'id slug name version summary')),
        tags: (tags.get(row.id) ?? []).map(tag => tag.tag),
        facts: entryFacts,
        links: links.get(row.id) ?? [],
        sightings: (sightingsByEntry.get(row.id) ?? []).map(item => ({ ...item, source_title: sourceIds.get(item.source_id)?.title })),
        events: eventsByEntry.get(row.id) ?? [],
        standings: standings.get(row.id) ?? [],
        related: supersessions.filter(item => item.older === row.id || item.newer === row.id).map(item => {
          const related = entries.get(item.older === row.id ? item.newer : item.older)!;
          return { ...expose(related, 'id slug name version'), relation: item.older === row.id ? 'newer' : 'older', decided_at: item.decided_at };
        }),
        contradictions: contradictionGroups.get(row.id) ?? [],
        heat: signal?.['heat_' + tier] ?? null,
        stale: Boolean(signal?.stale),
        ...(owner ? { ...expose(row, 'canonical_url'), private_fields: privateFields.get(row.id) ?? [] } : {}),
      };
    });
    return { entries: items, sources, sightings, arenas, events, supersessions: owner ? supersessions : supersessions.map(row => omit(row, 'reason')), contradictions };
  }

  async reports(includeRun = false) {
    const rows = await this.storage.all(q(`SELECT r.id, r.run_id, r.kind, r.visibility,
      CASE WHEN r.parts IS NULL THEN r.body ELSE (SELECT group_concat(body, '') FROM
        (SELECT body FROM run_report_chunks WHERE report_id = r.id ORDER BY part)) END AS body
      FROM run_reports r WHERE r.parts IS NULL OR r.parts = (SELECT count(*) FROM run_report_chunks WHERE report_id = r.id)
      ORDER BY r.id`));
    return rows.filter(row => visible(row.visibility, this.principal.tier)).map(row => includeRun && this.principal.tier === 'owner' ? row : omit(row, 'run_id'));
  }

  async workflow(table: WorkflowTable) {
    if (this.principal.tier !== 'owner' || !workflowTables.includes(table)) return [];
    if (table === 'run_reports') return this.reports(true);
    if (table === 'runs') return this.storage.all(q(`SELECT runs.*,
      (SELECT count(*) FROM proposal_runs WHERE run_id = runs.id) AS proposals_routed,
      (SELECT count(*) FROM run_sources WHERE run_id = runs.id) AS source_count FROM runs ORDER BY id`));
    return this.storage.all(q('SELECT * FROM ' + table));
  }

  async workflowCollection(table: WorkflowTable) {
    const keys = workflowKeys[table];
    const rows = await this.workflow(table);
    const ordered = rows.map(row => keys ? { ...row, key: base64url(new TextEncoder().encode(JSON.stringify(keys.map(key => row[key])))) } : row);
    return ordered.sort((a, b) => workflowKey(a).localeCompare(workflowKey(b), 'en'));
  }

  async unresolvedRuns() {
    if (this.principal.tier !== 'owner') return [];
    return this.storage.all(q('SELECT run_id, entry_id FROM run_unresolved'));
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

  async personal(table: PersonalTable) {
    if (!this.principal.user || !personalTables.includes(table)) return [];
    const rows = await this.storage.all(q('SELECT * FROM ' + table + ' WHERE user_id = ?', this.principal.user));
    const { entries } = await this.board();
    const ids = byId(entries);
    if (table === 'submissions') return rows.map(row => ({
      ...omit(row, 'user_id', 'decided_by', 'duplicate_of', 'duplicate_entry_id'),
      resulting_entry_id: ids.has(row.resulting_entry_id) ? row.resulting_entry_id : null,
    }));
    return rows.filter(row => row.entry_id === undefined || ids.has(row.entry_id)).map(row => ({
      ...omit(row, 'user_id'), ...(row.entry_id === undefined ? {} : { entry: expose(ids.get(row.entry_id)!, 'id slug name') }),
    }));
  }

  async watchedEvents(events: Row[]) {
    if (!this.principal.user) return [];
    const watches = await this.storage.all(q("SELECT entry_id, triggers FROM watches WHERE user_id = ? AND json_valid(triggers)", this.principal.user));
    const triggered = new Map(watches.map(row => [row.entry_id, JSON.parse(String(row.triggers)) as unknown]));
    return events.filter(event => {
      const rules = triggered.get(event.entry_id);
      return Array.isArray(rules) && rules.includes(watchTriggers[String(event.kind)]);
    });
  }

  async ownerEvents() {
    if (this.principal.tier !== 'owner' || !this.principal.user || this.principal.role) return [];
    const rows = await this.storage.all(q('SELECT * FROM events ORDER BY occurred_at DESC, id DESC'));
    return rows.map(row => row.user_id ? expose(row, 'id kind entry_id source_id arena_id occurred_at visibility') : omit(row, 'user_id'));
  }

  async submissionQueue() {
    if (this.principal.tier !== 'owner') return [];
    return (await this.storage.all(q('SELECT * FROM submissions ORDER BY created_at DESC'))).map(row => omit(row, 'user_id'));
  }

  async approvedSubmissions() {
    if (this.principal.role !== 'ingest') return [];
    return this.storage.all(q("SELECT id, url, canonical_url, note, state, created_at FROM submissions WHERE state = 'approved' ORDER BY created_at DESC, id DESC"));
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

export const workflowKey = (row: Row) => String(row.key ?? row.id);
