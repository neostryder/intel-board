import type { RequestScope } from './gate';
import { array, record, rules, validate, value } from './rules';
import type { Table } from './rules';
import { q, sha256 } from './ports';
import type { Query, Row, Value } from './ports';
import { reject, requireItem } from './http';
import { Reader, visible } from './read';
import type { Tier } from './ports';

type Fields = Record<string, Value>;
const columns = (row: Fields) => Object.keys(row);
export function insert(table: string, row: Fields, conflict = '') {
  const keys = columns(row);
  return q('INSERT INTO ' + table + ' (' + keys.join(', ') + ') VALUES (' + keys.map(() => '?').join(', ') + ')' + (conflict ? ' ' + conflict : ''), ...Object.values(row));
}
export function upsert(table: string, row: Fields, keys: string[]) {
  const fields = columns(row).filter(column => !keys.includes(column) && column !== 'created_at');
  return insert(table, row, 'ON CONFLICT(' + keys.join(', ') + ') DO ' + (fields.length ? 'UPDATE SET ' + fields.map(field => field + ' = excluded.' + field).join(', ') : 'NOTHING'));
}

export class Writer {
  readonly queries: Query[] = [];
  readonly now: string;
  private readonly found = new Map<string, Row | undefined>();

  constructor(readonly scope: RequestScope) {
    this.now = scope.ports.clock.now().toISOString();
  }

  get storage() { return this.scope.ports.storage; }
  id() { return this.scope.ports.clock.id(); }
  add(query: Query) { this.queries.push(query); }

  async find(table: string, field: string, key: Value) {
    const cacheKey = table + ':' + field + ':' + key;
    if (!this.found.has(cacheKey)) this.found.set(cacheKey, (await this.storage.all(q('SELECT * FROM ' + table + ' WHERE ' + field + ' = ?', key)))[0]);
    return this.found.get(cacheKey);
  }

  event(kind: string, target: Fields = {}, detail?: unknown) {
    this.add(insert('events', {
      id: this.id(), kind, occurred_at: this.now, actor: this.scope.principal.actor ?? null,
      visibility: 'owner', ...target, detail: detail === undefined ? null : JSON.stringify(detail),
    }));
  }

  async save(table: Table, input: Row, id?: string) {
    const keys = rules[table].keys;
    if (id && !keys.includes('id')) reject(405, 'Use the collection operation for this record');
    const pending = { ...input };
    const fingerprint = table === 'entries' && pending.fingerprint !== undefined ? value('fingerprint', pending.fingerprint) : null;
    const tags = table === 'entries' && input.tags !== undefined ? array(input.tags, 30).map(tag => value('slug', tag)) : null;
    const run = pending.run_id === undefined || table === 'run_reports' ? null : value('id', pending.run_id);
    const locator = run ? value('text', pending.run_locator ?? null) : null;
    const extras = [...(run ? ['run_id', 'run_locator'] : []), ...(table === 'entries' ? ['fingerprint', 'tags'] : [])];
    let clean = validate(table, input, true, extras);
    const ledger = run ? requireItem(await this.find('runs', 'id', run)) : null;
    if (ledger?.status === 'closed') reject(409, 'The run is already closed');
    let seen: Row | undefined;
    if (table === 'entries' && fingerprint) {
      seen = await this.find('seen', 'fingerprint', fingerprint);
      if (seen) {
        if (id && id !== seen.entry_id) reject(409, 'Fingerprint already belongs to another entry');
        id = String(seen.entry_id);
      }
    }
    let existing = id ? await this.find(table, 'id', id) : null;
    for (const field of ['slug', 'canonical_url', ...(table === 'sources' ? ['url'] : []), ...(table === 'runs' ? ['number'] : [])]) {
      if (!clean[field]) continue;
      const match = await this.find(table, field, clean[field]);
      if (match && existing && existing.id !== match.id) reject(409, 'Record keys refer to different items');
      existing ??= match;
    }
    if (!id && table === 'arena_criteria' && clean.arena_id && clean.name) {
      [existing] = await this.storage.all(q('SELECT * FROM arena_criteria WHERE arena_id = ? AND name = ? AND active = 1', clean.arena_id, clean.name));
    }
    if (!id && table === 'proposals' && clean.entry_id && clean.destination) {
      [existing] = await this.storage.all(q('SELECT * FROM proposals WHERE entry_id = ? AND destination = ?', clean.entry_id, clean.destination));
    }
    if (id && !existing) reject(404, 'Record not found');
    if (table === 'run_reports' && existing && this.scope.principal.role === 'ingest' && (await this.find('runs', 'id', existing.run_id as Value))?.status === 'closed') reject(409, 'The run is already closed');
    if (table === 'arena_criteria' && existing && (existing.active !== 1 || (clean.arena_id && clean.arena_id !== existing.arena_id))) reject(409, 'An active criterion belongs to its original arena');
    if (table === 'proposals' && existing && ['entry_id', 'destination'].some(key => Object.hasOwn(clean, key) && clean[key] !== existing[key])) reject(409, 'A proposal belongs to its original entry and destination');
    const ingest = this.scope.principal.role === 'ingest';
    const harvest = ingest && (fingerprint || (!id && ['sweep', 'dream', 'exchange', 'submission'].includes(String(ledger?.kind))));
    if (table === 'entries' && existing && (seen || (harvest && existing.stage !== 'candidate' && existing.stage !== 'archived'))) {
      if (clean.stage === 'tracked' && existing.stage !== 'tracked') reject(403, 'An owner must triage the entry');
      if (run) await this.touchRun(run, 'entry', existing.id as Value, locator);
      if (fingerprint && !seen) this.remember(fingerprint, String(existing.id));
      return { id: existing.id, action: 'already_seen' };
    }
    if (!existing) clean = validate(table, input, false, extras);
    if (ingest && !existing && table === 'entries') Object.assign(clean, { stage: 'candidate', visibility: 'owner' });
    if (ingest && !existing && table === 'run_reports') clean.visibility = 'owner';
    if (ingest && existing && table === 'run_reports' && existing.visibility !== 'owner' && clean.visibility !== 'owner') reject(403, 'An owner must withdraw a shared report before editing it');
    const effective = { ...existing, ...clean };
    if (table === 'entries') {
      if (this.scope.principal.role === 'ingest') {
        if (clean.stage === 'archived' || (existing?.stage === 'candidate' && clean.stage === 'tracked') || (existing?.stage === 'archived' && clean.stage === 'tracked')) reject(403, 'An owner must triage the entry');
      }
      if (clean.stage === 'candidate' || (clean.stage === undefined && existing?.stage === 'candidate')) clean.visibility = 'owner';
      if (effective.kind === 'release' && !effective.parent_id) reject(422, 'A release requires a parent entry');
      if (clean.house_status === 'superseded' && !existing?.superseded_by) reject(422, 'Set supersession through the owner action');
      if ([effective.active_params, effective.memory_gb].some(item => typeof item === 'number' && item < 0)) reject(422, 'Size must be nonnegative');
      clean.updated_at = this.now;
      clean.created_at = String(existing?.created_at ?? this.now);
      if (!existing && !clean.first_seen) clean.first_seen = this.now;
    }
    if (table === 'sources' && ['email', 'conversation'].includes(String(effective.kind))) clean.visibility = 'owner';
    if (table === 'source_series' && ['newsletter', 'mailbox'].includes(String(effective.shape))) clean.visibility = 'owner';
    if (existing && this.scope.principal.role === 'ingest' && Object.hasOwn(existing, 'visibility')) {
      const moved = ['entry_id', 'source_id', 'arena_id', 'series_id', 'run_id', 'parent_id', 'public_stub'].some(field => Object.hasOwn(clean, field) && clean[field] !== existing[field]);
      const exposedSource = table === 'sources' && ['email', 'conversation'].includes(String(existing.kind)) && !['email', 'conversation'].includes(String(effective.kind));
      const exposedSeries = table === 'source_series' && ['newsletter', 'mailbox'].includes(String(existing.shape)) && !['newsletter', 'mailbox'].includes(String(effective.shape));
      if (moved || exposedSource || exposedSeries || (clean.visibility && !visible(existing.visibility, clean.visibility as Tier))) reject(403, 'An owner must expand visibility or change an existing relationship');
    }
    if (table === 'sightings' && !effective.seen_at) clean.seen_at = this.now;
    if (table === 'assessments' && !effective.run_at) clean.run_at = this.now;
    if (table === 'fit_assessments' && !effective.assessed_at) clean.assessed_at = this.now;
    if (table === 'measurements' && !effective.measured_at) clean.measured_at = this.now;
    if (table === 'run_reports' && (typeof effective.body !== 'string' || (effective.parts != null && (Number(effective.parts) < 1 || Number(effective.parts) > 16 || effective.body !== '')))) reject(422, 'A report requires a body, or an empty body with between one and sixteen parts');
    if (table === 'runs') {
      if (clean.number !== undefined && (typeof clean.number !== 'number' || clean.number < 1)) reject(422, 'A run number must be positive');
      if (!effective.started_at) clean.started_at = this.now;
      if (!effective.number) {
        const [row] = await this.storage.all(q('SELECT coalesce(max(number), 0) + 1 AS number FROM runs'));
        clean.number = Number(row.number);
      }
      if (clean.status === 'closed') {
        if (!existing) reject(422, 'A run must be opened before it can close');
        const [blocking] = await this.storage.all(q('SELECT entry_id FROM run_unresolved WHERE run_id = ? LIMIT 1', String(existing.id)));
        if (blocking && existing.status !== 'closed') reject(409, 'The run still has unresolved entries');
      }
    }
    if (keys.includes('id')) clean.id = String(existing?.id ?? this.id());
    const recordId = String(clean.id ?? clean.entry_id ?? '');
    if (existing && keys.includes('id')) {
      const fields = Object.keys(clean).filter(key => key !== 'id');
      const compared = ['visibility', 'kind', 'shape', 'entry_id', 'source_id', 'arena_id', 'series_id', 'run_id', 'parent_id', 'public_stub'];
      const reportGuard = this.scope.principal.role === 'ingest' && table === 'run_reports';
      const guard = this.scope.principal.role === 'ingest' && Object.hasOwn(existing, 'visibility') && (reportGuard || fields.some(field => compared.includes(field)));
      if (fields.length) {
        const assignments = fields.filter(field => !guard || field !== 'visibility');
        const checks = guard ? compared.filter(field => Object.hasOwn(existing, field)) : [];
        const setters = assignments.map(field => field + ' = ?');
        const values = assignments.map(field => clean[field]);
        if (guard) {
          const causes = checks.map(field => field + ' IS ?');
          if (reportGuard) causes.push("(SELECT status FROM runs WHERE id = run_reports.run_id) <> 'closed'");
          setters.push('visibility = CASE WHEN ' + causes.join(' AND ') + ' THEN ? ELSE NULL END');
          values.push(...checks.map(field => existing[field] as Value), (Object.hasOwn(clean, 'visibility') ? clean.visibility : existing.visibility) as Value);
        }
        this.add(q('UPDATE ' + table + ' SET ' + setters.join(', ') + ' WHERE id = ?', ...values, recordId));
      }
    } else this.add(upsert(table, clean, keys));
    const merged = { ...existing, ...clean };
    for (const field of ['id', 'slug', 'canonical_url', 'url', 'number']) {
      if (merged[field]) this.found.set(table + ':' + field + ':' + merged[field], merged);
    }
    if (table === 'entries') {
      this.add(q('DELETE FROM embeddings WHERE entry_id = ?', recordId));
      this.add(q('DELETE FROM entry_signals WHERE entry_id = ?', recordId));
      if (tags) {
        this.add(q('DELETE FROM entry_tags WHERE entry_id = ?', recordId));
        this.add(q('INSERT INTO entry_tags (entry_id, tag) SELECT ?, value FROM json_each(?)', recordId, JSON.stringify([...new Set(tags)])));
      }
      if (fingerprint) this.remember(fingerprint, recordId);
      const tier = String(merged.stage === 'tracked' || merged.stage === undefined ? merged.visibility ?? 'owner' : 'owner');
      for (const [field, kind] of [['ring', 'ring_changed'], ['house_status', 'status_changed'], ['version', 'version_changed']]) {
        if (existing && clean[field] !== undefined && clean[field] !== existing[field]) this.event(kind, { entry_id: recordId, visibility: tier });
      }
      if (!existing) {
        this.event('entry_created', { entry_id: recordId, visibility: tier });
        this.disposition({ entry_id: recordId, disposition: 'watching' });
      }
    }
    if (table === 'sightings') this.event('new_sighting', { entry_id: clean.entry_id, source_id: clean.source_id, visibility: clean.visibility ?? 'owner' });
    if (run) {
      const entry = table === 'entries' ? recordId : merged.entry_id as Value;
      const source = table === 'sources' ? recordId : merged.source_id as Value;
      if (entry) await this.touchRun(run, 'entry', entry, locator);
      if (source) await this.touchRun(run, 'source', source, locator);
      if (table === 'unlocks') {
        await this.touchRun(run, 'entry', merged.technique_id as Value, locator);
        await this.touchRun(run, 'entry', merged.model_id as Value, locator);
      }
      if (table === 'proposals') this.add(upsert('proposal_runs', { proposal_id: recordId, run_id: run, snapshot: JSON.stringify(merged) }, ['proposal_id', 'run_id']));
    }
    this.event('write_' + table, {}, { id: recordId || null, run_id: run });
    return { id: recordId, action: existing ? 'updated' : 'created' };
  }

  private remember(fingerprint: Value, entry: string) {
    this.found.set('seen:fingerprint:' + fingerprint, { fingerprint, entry_id: entry });
    this.add(insert('seen', { fingerprint, entry_id: entry, first_seen: this.now },
      'ON CONFLICT(fingerprint) DO UPDATE SET entry_id = CASE WHEN seen.entry_id = excluded.entry_id THEN seen.entry_id ELSE NULL END'));
  }

  async touchRun(run: Value, kind: 'entry' | 'source', id: Value, locator: Value = null) {
    const ledger = requireItem(await this.find('runs', 'id', run));
    if (ledger.status === 'closed') reject(409, 'The run is already closed');
    const key = kind + '_id';
    this.add(upsert(kind === 'entry' ? 'run_entries' : 'run_sources', { run_id: run, [key]: id, ...(locator == null ? {} : { locator }) }, ['run_id', key]));
  }

  async route(input: Row, id?: string) {
    const result = await this.save('proposals', input, id);
    const proposal = requireItem(await this.find('proposals', 'id', String(result.id)));
    const entry = requireItem(await this.find('entries', 'id', String(proposal.entry_id)));
    const delivery = this.id();
    this.add(insert('notifier_queue', { id: delivery, kind: 'proposal_routed', payload: JSON.stringify(Reader.routedProposal(entry, proposal, input.run_id)) }));
    return { result, delivery };
  }

  disposition(input: Row) {
    return this.dispositions([input])[0];
  }

  dispositions(inputs: Row[]) {
    const rows = inputs.map(input => ({ ...validate('dispositions', input, false), id: this.id(), event_id: this.id() }));
    const data = JSON.stringify(rows);
    const actor = this.scope.principal.actor ?? 'system';
    this.add(q(`INSERT INTO dispositions (id, entry_id, disposition, reason, decided_by, decided_at, trigger_at, trigger_kind)
      SELECT value ->> 'id', value ->> 'entry_id', value ->> 'disposition', value ->> 'reason', ?, ?, value ->> 'trigger_at', value ->> 'trigger_kind'
      FROM json_each(?) ORDER BY CAST(key AS INTEGER)`, actor, this.now, data));
    this.add(q(`INSERT INTO events (id, kind, entry_id, actor, occurred_at, visibility)
      SELECT value ->> 'event_id', 'disposition_changed', value ->> 'entry_id', ?, ?, 'owner' FROM json_each(?)`, actor, this.now, data));
    return rows.map(row => ({ id: row.id }));
  }

  async assessment(input: Row) {
    const { scores, evidence_entries, evidence_sources, ...fields } = input;
    if (fields.status !== undefined && fields.status !== 'draft') reject(422, 'Service assessments must start as drafts');
    const response = await this.save('assessments', { ...fields, status: 'draft' });
    const ranks = new Map<Value, Value>();
    const scoreRows = array(scores, 80).map(score => {
      const item = validate('assessment_scores', { ...record(score), assessment_id: response.id }, false);
      if (Number(item.rank) < 1 || Number(item.score) < 0 || Number(item.score) > 10) reject(422, 'Invalid score or rank');
      if (ranks.has(item.entry_id) && ranks.get(item.entry_id) !== item.rank) reject(422, 'Each entry must have a single rank per assessment');
      ranks.set(item.entry_id, item.rank);
      return item;
    });
    const entries = array(evidence_entries).map(id => value('id', id));
    const sources = array(evidence_sources).map(id => value('id', id));
    if (scoreRows.length) this.add(q(`INSERT INTO assessment_scores (assessment_id, entry_id, criterion_id, score, rank, rationale)
      SELECT ?, value ->> 'entry_id', value ->> 'criterion_id', value ->> 'score', value ->> 'rank', value ->> 'rationale' FROM json_each(?)`, String(response.id), JSON.stringify(scoreRows)));
    if (entries.length) this.add(q('INSERT INTO assessment_entry_evidence (assessment_id, entry_id) SELECT ?, value FROM json_each(?)', String(response.id), JSON.stringify(entries)));
    if (sources.length) this.add(q('INSERT INTO assessment_source_evidence (assessment_id, source_id) SELECT ?, value FROM json_each(?)', String(response.id), JSON.stringify(sources)));
    if (fields.run_id) {
      const run = value('id', fields.run_id);
      this.add(q('INSERT INTO run_entries (run_id, entry_id) SELECT ?, value FROM json_each(?) WHERE true ON CONFLICT DO NOTHING', run, JSON.stringify([...new Set([...entries, ...ranks.keys()])])));
      this.add(q('INSERT INTO run_sources (run_id, source_id) SELECT ?, value FROM json_each(?) WHERE true ON CONFLICT DO NOTHING', run, JSON.stringify(sources)));
    }
    return response;
  }

  async commit(result: Row, input: Row, idempotent = false): Promise<Row> {
    const { request, url, principal } = this.scope;
    const key = idempotent ? request.headers.get('Idempotency-Key') : null;
    const actor = principal.actor ?? 'system';
    const fingerprint = key ? await sha256(request.method + ' ' + url.pathname + '\n' + JSON.stringify(input)) : '';
    if (key) {
      if (key.length > 128 || !/^[\x21-\x7e]+$/.test(key)) reject(400, 'Invalid idempotency key');
      const prior = await this.replay(key, input);
      if (prior) return prior;
      this.queries.unshift(insert('idempotency', { actor, key, fingerprint, result: JSON.stringify(result) }));
    }
    try {
      await this.storage.batch(this.queries);
      return result;
    } catch {
      if (key) {
        const prior = await this.replay(key, input);
        if (prior) return prior;
      }
      return reject(409, 'The write conflicts with the stored records');
    }
  }

  async replay(key: string, input: Row) {
    const { request, url, principal } = this.scope;
    const fingerprint = await sha256(request.method + ' ' + url.pathname + '\n' + JSON.stringify(input));
    const [prior] = await this.storage.all(q('SELECT fingerprint, result FROM idempotency WHERE actor = ? AND key = ?', principal.actor ?? 'system', key));
    if (!prior) return null;
    if (prior.fingerprint !== fingerprint) reject(409, 'The idempotency key belongs to another request');
    return JSON.parse(String(prior.result)) as Row;
  }
}
