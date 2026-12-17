import type { RequestScope } from './gate';
import { body, page, reject, requireItem } from './http';
import { q } from './ports';
import type { Row } from './ports';
import { Reader } from './read';
import { inIds } from './read-queries';
import { array, record, value } from './rules';
import type { Table } from './rules';
import { validateServiceBody } from './service-schema';
import { newerVersion } from './supersession';
import { insert, Writer } from './write';

const backed: Record<string, Table> = {
  entries: 'entries', facts: 'entry_facts', links: 'entry_links', sources: 'sources', sightings: 'sightings', arenas: 'arenas',
  criteria: 'arena_criteria', members: 'arena_members', 'source-series': 'source_series', 'source-links': 'source_links',
  runs: 'runs', reports: 'run_reports', 'host-profiles': 'host_profiles', fit: 'fit_assessments', tricks: 'tricks',
  measurements: 'measurements', unlocks: 'unlocks',
};

export async function serviceRead(scope: RequestScope, resource: string) {
  const { principal, ports, url } = scope;
  if (!principal.role) reject(401, 'Service authentication required');
  const reader = new Reader(ports.storage, principal);
  if (resource === 'changes') return reader.changes(url, url.searchParams.get('since') ?? '', false, true);
  if (principal.role === 'reader') reject(403, 'This service role cannot read the resource');
  if (resource === 'pending-submissions' && principal.role === 'ingest') {
    return reader.submissionQueue(url, true);
  }
  if (resource === 'runs' && principal.role === 'ingest') {
    const number = url.searchParams.get('number');
    if (!number || !Number.isSafeInteger(Number(number)) || Number(number) < 1) reject(422, 'A positive run number is required');
    return page(await reader.runsByNumber(Number(number)), url);
  }
  if (resource === 'seen') {
    const inputs = (url.searchParams.get('fingerprints') ?? '').split(',').filter(Boolean);
    if (inputs.length > 80) reject(422, 'Too many fingerprints');
    const fingerprints = inputs.map(item => value('fingerprint', item));
    const rows = fingerprints.length ? await ports.storage.all(q('SELECT fingerprint, entry_id FROM seen WHERE fingerprint IN (' + fingerprints.map(() => '?').join(', ') + ')', ...fingerprints)) : [];
    const seen = new Map(rows.map(row => [row.fingerprint, row.entry_id]));
    return { items: fingerprints.map(fingerprint => ({ fingerprint, entry_id: seen.get(fingerprint) ?? null, seen: seen.has(fingerprint) })) };
  }
  if (resource === 'dispositions') {
    const since = url.searchParams.get('since') ?? '';
    return reader.workflowPage('dispositions', url, q('r.decided_at > ?', since));
  }
  if (resource === 'carryover') {
    const now = ports.clock.now().toISOString();
    const due = "e.stage = 'tracked' AND julianday(e.recheck_after) <= julianday(?) AND (e.last_checked IS NULL OR julianday(e.last_checked) < julianday(e.recheck_after))";
    const [runs, unresolved, watching, rechecks] = await Promise.all([
      reader.workflow('runs', q("r.status IN ('open','partial')")), reader.unresolvedRuns(),
      ports.storage.all(q("SELECT * FROM current_dispositions WHERE disposition = 'watching' AND julianday(trigger_at) <= julianday(?)", now)),
      ports.storage.all(reader.entrySelect(q(due, now))),
    ]);
    const ids = JSON.stringify([...new Set([...unresolved.map(row => row.entry_id), ...rechecks.map(row => row.id)])]);
    const entries = new Map((await ports.storage.all(reader.entrySelect(q('e.id ' + inIds, ids))).then(rows => reader.entries(rows))).map(row => [row.id, row]));
    const undecided = new Map<unknown, Row[]>();
    for (const link of unresolved) {
      const group = undecided.get(link.run_id) ?? [];
      const entry = entries.get(link.entry_id);
      if (entry) group.push(entry);
      undecided.set(link.run_id, group);
    }
    return {
      runs: runs.map(run => ({ ...run, undecided: undecided.get(run.id) ?? [] })), watching,
      rechecks: rechecks.flatMap(row => entries.get(row.id) ?? []),
    };
  }
  if (resource === 'supersession-candidates') {
    const candidates: Row[] = [];
    const run = url.searchParams.get('run_id');
    const touched = run ? new Set((await reader.runEntryIds(String(value('id', run)))).map(row => row.entry_id)) : null;
    const [entries, { standings }] = await Promise.all([
      ports.storage.all(q(`SELECT id, vendor, family, version, stage, memory_gb FROM entries
        WHERE stage <> 'archived' AND kind <> 'release' AND superseded_by IS NULL AND (family IS NOT NULL OR memory_gb IS NOT NULL)`)),
      ports.storage.all(reader.arenaSelect()).then(rows => reader.rankings(rows, false)),
    ]);
    const familyKey = (row: Row) => row.vendor && row.family ? JSON.stringify([String(row.vendor).toLowerCase(), String(row.family).toLowerCase()]) : null;
    const families = new Map<unknown, Row[]>();
    const ranked = new Map<unknown, { entry: Row; rank: number }[]>();
    for (const entry of entries.filter(row => row.stage === 'tracked')) {
      const family = familyKey(entry);
      if (family) {
        const group = families.get(family) ?? [];
        group.push(entry);
        families.set(family, group);
      }
      if (entry.memory_gb != null) for (const rank of standings.get(entry.id) ?? []) {
        const group = ranked.get(rank.slug) ?? [];
        group.push({ entry, rank: Number(rank.rank) });
        ranked.set(rank.slug, group);
      }
    }
    for (const newer of entries.filter(row => !touched || touched.has(row.id))) {
      const matches = new Map<unknown, string>();
      if (newer.memory_gb != null) for (const rank of standings.get(newer.id) ?? []) {
        for (const peer of ranked.get(rank.slug) ?? []) {
          if (Number(rank.rank) < peer.rank && Number(newer.memory_gb) <= Number(peer.entry.memory_gb)) matches.set(peer.entry.id, 'arena_footprint');
        }
      }
      for (const older of families.get(familyKey(newer)) ?? []) if (newerVersion(newer.version, older.version)) matches.set(older.id, 'family_version');
      for (const [older, basis] of matches) candidates.push({ id: newer.id + ':' + older, newer: newer.id, older, basis });
    }
    return page(candidates.sort((a, b) => String(a.id).localeCompare(String(b.id))), url);
  }
  return reject(404, 'Service route not found');
}

export async function serviceWrite(scope: RequestScope, resource: string, id?: string, payload?: Row) {
  if (scope.principal.role !== 'ingest') reject(403, 'Ingest credentials required');
  const input = payload ?? await body(scope.request);
  const writer = new Writer(scope);
  const key = scope.request.headers.get('Idempotency-Key');
  if (!key) reject(400, 'Idempotency-Key is required');
  if (key.length > 128 || !/^[\x21-\x7e]+$/.test(key)) reject(400, 'Invalid idempotency key');
  const replay = await writer.replay(key, input);
  if (replay) return replay;
  if (resource === 'dispositions' && input.disposition === 'declined') reject(403, 'Only an owner can decline an entry');
  if (!Object.hasOwn(backed, resource) && !['assessments', 'assessed', 'batch', 'dispositions', 'rechecks', 'report-chunks'].includes(resource)) reject(404, 'Service route not found');
  validateServiceBody(resource, scope.request.method, id, input, Object.hasOwn(backed, resource));
  let output: Row;
  if (resource === 'batch') {
    const allowed = ['entries', 'sources', 'facts', 'sightings', 'reports', 'fit', 'measurements', 'links', 'source-links'];
    if (Object.keys(input).some(key => key !== 'run_id' && !allowed.includes(key))) reject(422, 'Unexpected batch collection');
    const run = input.run_id === undefined ? {} : { run_id: value('id', input.run_id) };
    const collections = allowed.map(name => [name, array(input[name], 3)] as const);
    const count = collections.reduce((sum, [, rows]) => sum + rows.length, 0);
    if (count < 1 || count > 3) reject(422, 'A batch requires between one and three records');
    const items: Row[] = [];
    for (const [name, records] of collections) {
      for (const item of records) {
        const fields = record(item);
        if (input.run_id !== undefined && fields.run_id !== undefined && fields.run_id !== input.run_id) reject(422, 'Batch run references disagree');
        const row: Row = { ...run, ...fields };
        if (row.entry_slug !== undefined && ['facts', 'sightings', 'fit', 'measurements', 'links'].includes(name)) {
          const entry = requireItem(await writer.find('entries', 'slug', value('slug', row.entry_slug)));
          if (row.entry_id !== undefined && row.entry_id !== entry.id) reject(422, 'Entry references disagree');
          row.entry_id = entry.id;
          delete row.entry_slug;
        }
        if (row.source_url !== undefined && ['facts', 'sightings', 'source-links'].includes(name)) {
          const source = requireItem(await writer.find('sources', 'url', value('url', row.source_url)));
          if (row.source_id !== undefined && row.source_id !== source.id) reject(422, 'Source references disagree');
          row.source_id = source.id;
          delete row.source_url;
        }
        items.push(await writer.save(backed[name], row));
      }
    }
    output = { items };
  } else if (resource === 'report-chunks' && id && scope.request.method === 'POST') {
    if (Object.keys(input).some(key => !['part', 'body'].includes(key))) reject(422, 'Unexpected report part field');
    const part = value('integer', input.part);
    const text = value('report', input.body);
    if (typeof part !== 'number' || part < 1 || part > 16 || typeof text !== 'string' || new TextEncoder().encode(text).length > 40_000) reject(422, 'A report part requires a valid index and up to 40,000 text bytes');
    writer.add(q(`INSERT INTO run_report_chunks (report_id, part, body)
      VALUES ((SELECT id FROM run_reports WHERE id = ? AND visibility = 'owner'), ?, ?)`, value('id', id), part, text));
    writer.event('report_chunk_added', {}, { report_id: id, part });
    output = { id, part };
  } else if (resource === 'dispositions' && !id && scope.request.method === 'POST') {
    const { proposal, run_id, ...decision } = input;
    const disposition = decision.disposition === undefined ? 'watching' : decision.disposition;
    if (proposal !== undefined && disposition !== 'picked') reject(422, 'Only a pick can include a proposal');
    if (run_id !== undefined) await writer.touchRun(value('id', run_id), 'entry', value('id', decision.entry_id));
    output = writer.disposition({ ...decision, disposition });
    if (proposal !== undefined) {
      const fields = record(proposal);
      if (fields.entry_id !== undefined || fields.run_id !== undefined) reject(422, 'Use the disposition entry and run for its proposal');
      const routed = await writer.route({ ...fields, entry_id: decision.entry_id, ...(run_id === undefined ? {} : { run_id }) });
      output.proposal_id = routed.result.id;
    }
  } else if (resource === 'assessments' && !id) {
    output = await writer.assessment(input);
  } else if (resource === 'rechecks' && id) {
    if (input.recheck_after === undefined || Object.keys(input).some(key => !['recheck_after', 'recheck_kind', 'run_id'].includes(key))) reject(422, 'Invalid recheck fields');
    output = await writer.save('entries', input, id);
  } else if (resource === 'assessed' && id) {
    if (Object.keys(input).some(key => !['resulting_entry_id', 'draft', 'run_id'].includes(key)) || (input.resulting_entry_id === undefined) === (input.draft === undefined)) reject(422, 'Supply one resulting entry ID or draft');
    const run = value('id', input.run_id ?? null);
    if (run) {
      const ledger = requireItem(await writer.find('runs', 'id', run));
      if (ledger.status === 'closed') reject(409, 'The run is already closed');
    }
    const row = requireItem(await writer.find('submissions', 'id', id));
    if (row.state !== 'approved' && row.state !== 'assessed') reject(409, 'Submission is not approved');
    let entry;
    if (input.draft !== undefined) {
      if (row.state === 'assessed') reject(409, 'Submission already has a result');
      const draft = record(input.draft);
      if (['stage', 'visibility', 'fingerprint', 'run_id'].some(field => Object.hasOwn(draft, field))) reject(422, 'The submission controls the draft stage, visibility, and run');
      const saved = await writer.save('entries', { ...draft, stage: 'candidate', visibility: 'owner' });
      if (saved.action !== 'created') reject(409, 'A submission draft must have a new entry identity');
      entry = String(saved.id);
    } else {
      entry = value('id', input.resulting_entry_id);
      if (typeof entry !== 'string') reject(422, 'A result entry ID is required');
      if (row.state === 'assessed' && row.resulting_entry_id !== entry) reject(409, 'Submission already has a result');
      if (row.state === 'approved') {
        const [result] = await writer.storage.all(q("SELECT id FROM visible_entries WHERE id = ? AND tier = 'signed_in'", entry));
        if (!result) reject(422, 'The result must be visible to signed-in users or supplied as a new draft');
      }
    }
    if (row.state === 'approved') {
      writer.add(q(`UPDATE submissions SET state = CASE WHEN state = 'approved' AND (? OR EXISTS (
        SELECT 1 FROM visible_entries WHERE id = ? AND tier = 'signed_in')) THEN 'assessed' ELSE NULL END, resulting_entry_id = ? WHERE id = ?`,
      Number(input.draft !== undefined), entry, entry, id));
      writer.event('submission_assessed', { user_id: String(row.user_id), visibility: 'signed_in' });
      if (run) {
        writer.add(q('INSERT INTO run_entries (run_id, entry_id) VALUES (?, ?) ON CONFLICT DO NOTHING', run, entry));
        writer.event('submission_assessed_in_run', { entry_id: entry }, { submission_id: id, run_id: run });
      }
    }
    output = { id, state: 'assessed' };
  } else if (Object.hasOwn(backed, resource)) {
    output = await writer.save(backed[resource], input, id);
  } else {
    return reject(404, 'Service route not found');
  }
  return writer.commit(output, input, true);
}
