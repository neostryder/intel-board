import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import schema from '../schema/intel-export.schema.json';
import { context } from '../src/gate';
import { signals } from '../src/signals';
import { fixture, id } from './fixture';

describe('board workflows', () => {
  it('pages personal records, owner queues, and run links beyond the maximum page size', async () => {
    const f = fixture();
    const [member] = await f.storage.all(f.q('SELECT user_id FROM user_states LIMIT 1'));
    const sequence = 'WITH RECURSIVE seq(n) AS (VALUES(3000) UNION ALL SELECT n + 1 FROM seq WHERE n < 3104)';
    f.db.exec(`${sequence} INSERT INTO entries (id,slug,name,kind,stage,visibility,created_at,updated_at)
      SELECT printf('%026d',n),'page-' || n,'Sample page ' || n,'tool','tracked','public','2026-12-01','2026-12-01' FROM seq;
      ${sequence} INSERT INTO sources (id,kind,title,visibility) SELECT printf('%026d',n),'article','Sample source','public' FROM seq;
      ${sequence} INSERT INTO run_sources (run_id,source_id) SELECT '${id(801)}',printf('%026d',n) FROM seq;
      ${sequence} INSERT INTO run_entries (run_id,entry_id) SELECT '${id(801)}',printf('%026d',n) FROM seq;
      ${sequence} INSERT INTO dispositions (id,entry_id,disposition,decided_by,decided_at)
        SELECT printf('%026d',n),printf('%026d',n),'watching','sample','2026-12-01' FROM seq;
      ${sequence} INSERT INTO proposals (id,entry_id,destination,disposition)
        SELECT printf('%026d',n),printf('%026d',n),'Sample destination','watch' FROM seq;
      ${sequence} INSERT INTO proposal_runs (proposal_id,run_id) SELECT printf('%026d',n),'${id(801)}' FROM seq;
      ${sequence} INSERT INTO user_states SELECT '${member.user_id}',printf('%026d',n),'reviewed','2026-12-01' FROM seq;
      ${sequence} INSERT INTO user_notes SELECT '${member.user_id}',printf('%026d',n),'Sample note','2026-12-01' FROM seq;
      ${sequence} INSERT INTO watches SELECT '${member.user_id}',printf('%026d',n),'["status"]' FROM seq;
      ${sequence} INSERT INTO saved_presets SELECT printf('%026d',n),'${member.user_id}','entries','Sample preset','{}' FROM seq;
      ${sequence} INSERT INTO submissions (id,user_id,state,created_at)
        SELECT printf('%026d',n),'${member.user_id}','queued','2026-12-01' FROM seq;`);
    for (const [caller, routes] of [
      ['member', ['me/states', 'me/notes', 'me/watches', 'me/presets', 'me/submissions']],
      ['owner', ['owner/watchlist', 'owner/decisions', 'owner/run_entries', 'owner/run_sources', 'owner/submissions']],
    ] as const) for (const route of routes) {
      const link = '/api/v1/' + route + '?limit=100';
      const first = await f.get(link, caller);
      expect(first.items, route).toHaveLength(100);
      expect(first.next_cursor, route).toBeTruthy();
      const second = await f.get(link + '&cursor=' + encodeURIComponent(String(first.next_cursor)), caller);
      expect.soft(second.items, route).toHaveLength(Number(first.total) - 100);
      expect.soft(second.next_cursor, route).toBeNull();
      const entries = [...first.items as Record<string, unknown>[], ...second.items as Record<string, unknown>[]];
      expect.soft(new Set(entries.map(row => row.key ?? row.id ?? row.entry_id)).size, route).toBe(first.total);
    }
    const counts = await f.get('/api/v1/owner/runs?limit=1', 'owner');
    expect(counts.items).toEqual([expect.objectContaining({ id: id(801), source_count: 106, proposals_routed: 105 })]);
    const run = await f.get('/api/v1/owner/run_entries?run_id=' + id(801), 'owner');
    expect(run.total).toBe(106);
  });

  it('requires verification, supports ETags, and applies the service gate', async () => {
    const f = fixture();
    expect(await (await f.request('/', 'fresh')).text()).toContain('Verify access');
    expect((await f.request('/api/v1/entries', 'fresh')).status).toBe(403);
    expect((await f.request('/api/v1/svc/seen', 'guest')).status).toBe(401);
    expect((await f.request('/api/v1/svc/export', 'seed')).status).toBe(403);
    const response = await f.request('/api/v1/entries', 'guest');
    expect(response.status).toBe(200);
    const unchanged = await f.request('/api/v1/entries', 'guest', 'GET', undefined, { 'If-None-Match': response.headers.get('ETag')! });
    expect(unchanged.status).toBe(304);
    expect((await f.request('/api/v1/me/notes/' + id(1), 'member', 'PUT', { note: 'sample' }, { Origin: 'https://example.com' })).status).toBe(403);
  });

  it('validates exports against JSON Schema 2020-12', async () => {
    const f = fixture();
    const validate = addFormats(new Ajv2020({ strict: true })).compile(schema);
    for (const suffix of ['', '?tier=public']) {
      const data = await f.get('/api/v1/svc/export' + suffix, 'backup');
      expect(validate(data), JSON.stringify(validate.errors)).toBe(true);
    }
  });

  it('rejects a public export with a restricted row or owner-only nested field', async () => {
    const f = fixture();
    const validate = addFormats(new Ajv2020({ strict: true })).compile(schema);
    const data = await f.get('/api/v1/svc/export?tier=public', 'backup');
    expect(validate(data)).toBe(true);
    for (const mutate of [
      (copy: typeof data) => { (copy.entries as Record<string, unknown>[])[0].visibility = 'owner'; },
      (copy: typeof data) => { ((copy.entries as { facts: Record<string, unknown>[] }[]).find(row => row.facts.length)!).facts[0].visibility = 'signed_in'; },
      (copy: typeof data) => { (copy.sources as Record<string, unknown>[])[0].public_stub = 'CANARY_OWNER_RAW_EXPORT'; },
      (copy: typeof data) => { (copy.events as Record<string, unknown>[])[0].detail = 'CANARY_OWNER_EVENT_EXPORT'; },
    ]) {
      const copy = structuredClone(data);
      mutate(copy);
      expect(validate(copy)).toBe(false);
    }
  });

  it('normalizes, flags, caps, and routes submissions through approval', async () => {
    const f = fixture();
    f.env.DAILY_SUBMISSION_CAP = '2';
    const first = await f.request('/api/v1/me/submissions', 'member', 'POST', { url: 'https://example.com/page?utm_source=sample', note: 'Sample field observation' });
    expect(first.status).toBe(200);
    const clean = await first.json() as { id: string; state: string };
    expect(clean.state).toBe('awaiting_approval');
    const second = await f.request('/api/v1/me/submissions', 'member', 'POST', { url: 'https://example.com/page', note: 'Sample text mentioning a system prompt' });
    expect(second.status).toBe(200);
    const flagged = await second.json() as { id: string; state: string };
    expect(flagged.state).toBe('flagged');
    const [duplicate] = await f.storage.all(f.q('SELECT canonical_url, duplicate_of FROM submissions WHERE id = ?', flagged.id));
    expect(duplicate).toMatchObject({ canonical_url: 'https://example.com/page', duplicate_of: clean.id });
    expect((await f.request('/api/v1/me/submissions', 'member', 'POST', { note: 'Third sample' })).status).toBe(429);
    expect(await (await f.request('/api/v1/svc/pending-submissions', 'seed')).text()).not.toContain(clean.id);
    expect((await f.request('/api/v1/owner/submissions/' + clean.id, 'owner', 'PATCH', { state: 'approved' })).status).toBe(200);
    expect(await (await f.request('/api/v1/svc/pending-submissions', 'seed')).text()).toContain(clean.id);
    expect((await f.request('/api/v1/svc/assessed/' + clean.id, 'seed', 'POST', { resulting_entry_id: id(1), run_id: id(801) })).status).toBe(200);
    expect(await f.storage.all(f.q('SELECT entry_id FROM run_entries WHERE run_id = ? AND entry_id = ?', id(801), id(1)))).toHaveLength(1);
    expect(await (await f.request('/api/v1/me/submissions', 'member')).text()).toContain('assessed');
    expect((await f.request('/api/v1/owner/submissions/' + flagged.id, 'owner', 'PATCH', { state: 'declined' })).status).toBe(422);
    expect((await f.request('/api/v1/owner/submissions/' + flagged.id, 'owner', 'PATCH', { state: 'declined', decline_reason: 'Sample reason' })).status).toBe(200);
    expect(await (await f.request('/api/v1/me/submissions', 'member')).text()).toContain('Sample reason');
  });

  it('writes batches atomically, replays keys, and deduplicates seen fingerprints', async () => {
    const f = fixture();
    const candidate = { slug: 'test-candidate', name: 'Sample candidate', kind: 'tool', stage: 'candidate', visibility: 'public', fingerprint: 'fixture-candidate' };
    const bad = await f.request('/api/v1/svc/batch', 'seed', 'POST', { entries: [candidate], facts: [{ entry_id: id(999), key: 'Unknown', value: 'Sample' }] });
    expect(bad.status).toBe(409);
    expect(await f.storage.all(f.q('SELECT id FROM entries WHERE slug = ?', 'test-candidate'))).toHaveLength(0);
    const headers = { 'Idempotency-Key': 'test-batch' };
    const input = { run_id: id(801), entries: [candidate] };
    const good = await f.request('/api/v1/svc/batch', 'seed', 'POST', input, headers);
    expect(good.status).toBe(200);
    const saved = await good.text();
    expect(await (await f.request('/api/v1/svc/batch', 'seed', 'POST', input, headers)).text()).toBe(saved);
    expect((await f.request('/api/v1/svc/batch', 'seed', 'POST', { entries: [{ ...candidate, name: 'Changed' }] }, headers)).status).toBe(409);
    expect((await f.request('/api/v1/svc/batch', 'seed', 'POST', { entries: [{ ...candidate, slug: 'another-candidate' }] })).status).toBe(200);
    expect((await f.storage.all(f.q('SELECT * FROM seen WHERE fingerprint = ?', 'fixture-candidate')))).toHaveLength(1);
    expect(await (await f.request('/api/v1/svc/seen?fingerprints=fixture-candidate,missing', 'seed')).text()).toContain('"seen":true');
    expect(await (await f.request('/api/v1/entries', 'guest')).text()).not.toContain('Sample candidate');
    const created = JSON.parse(saved).items[0].id as string;
    expect((await f.request('/api/v1/svc/entries/' + created, 'seed', 'PATCH', { stage: 'tracked', visibility: 'public' })).status).toBe(403);
    expect((await f.request('/api/v1/owner/triage/' + created, 'owner', 'PATCH', { stage: 'tracked', visibility: 'public' })).status).toBe(200);
  });

  it('resolves batch-local entry and source aliases', async () => {
    const f = fixture();
    const result = await f.request('/api/v1/svc/batch', 'seed', 'POST', {
      entries: [{ slug: 'batch-item', name: 'Sample batch entry', kind: 'tool' }],
      sources: [{ url: 'https://example.com/batch', title: 'Sample batch source', kind: 'article' }],
      sightings: [{ entry_slug: 'batch-item', source_url: 'https://example.com/batch', stance: 'claim' }],
    });
    expect(result.status).toBe(200);
    const entry = await f.get('/api/v1/entries/batch-item', 'owner');
    expect(entry.sightings).toMatchObject([{ source_title: 'Sample batch source', stance: 'claim' }]);
  });

  it('preserves visibility when an owner merges a restricted entry into a public one', async () => {
    const f = fixture();
    f.db.exec("UPDATE entry_tags SET tag = 'owner-tag-canary' WHERE entry_id = '" + id(14) + "';");
    const merged = await f.request('/api/v1/owner/merge/' + id(14), 'owner', 'POST', { newer: id(1), reason: 'Sample equivalent record' });
    expect(merged.status).toBe(200);
    const projected = await (await f.request('/api/v1/entries/amber-loom', 'guest')).text();
    expect(projected).not.toContain('owner-tag-canary');
    expect(projected).not.toContain('CANARY_OWNER_FACT');
    const archived = await f.get('/api/v1/entries/kestrel-cabinet', 'owner');
    expect(archived.stage).toBe('archived');
  });

  it('keeps disposition history and blocks closing unresolved runs', async () => {
    const f = fixture();
    const earlier = await f.get('/api/v1/svc/carryover', 'seed');
    expect(JSON.stringify(earlier)).toContain('CANARY_RUN_INTEL');
    expect(JSON.stringify(earlier.watching)).toContain('CANARY_DISPOSITION_INTEL');
    expect((await f.request('/api/v1/svc/runs/' + id(801), 'seed', 'PATCH', { status: 'closed' })).status).toBe(409);
    expect((await f.request('/api/v1/owner/dispositions', 'owner', 'POST', { entry_id: id(15), disposition: 'watching', trigger_at: '2026-12-10' })).status).toBe(200);
    expect((await f.request('/api/v1/owner/dispositions', 'owner', 'POST', { entry_id: id(15), disposition: 'declined', reason: 'Sample choice' })).status).toBe(200);
    expect((await f.request('/api/v1/svc/runs/' + id(801), 'seed', 'PATCH', { status: 'closed' })).status).toBe(200);
    const saved = await f.storage.all(f.q('SELECT disposition FROM dispositions WHERE entry_id = ? ORDER BY decided_at, rowid', id(15)));
    expect(saved.map(row => row.disposition)).toEqual(['watching', 'declined']);
    expect(await (await f.request('/api/v1/svc/carryover', 'seed')).text()).not.toContain('CANARY_RUN_INTEL');
    await f.request('/api/v1/svc/entries', 'seed', 'POST', { slug: 'later-amber', name: 'Sample later model', kind: 'model', vendor: 'Morrow Vale', family: 'Amber Loom', version: '3.0' });
    expect(await (await f.request('/api/v1/svc/supersession-candidates', 'seed')).text()).toContain('family_version');
  });

  it('lets ingest append dispositions and route a pick while reserving declines for owners', async () => {
    const f = fixture();
    const path = '/api/v1/svc/dispositions';
    const entry_id = id(15);
    const write = (input: Record<string, unknown>, key: string) => f.request(path, 'seed', 'POST', { entry_id, ...input }, { 'Idempotency-Key': key });
    expect((await write({}, 'watch')).status).toBe(200);
    expect((await write({ disposition: 'deferred' }, 'defer')).status).toBe(200);
    const picked = { disposition: 'picked', run_id: id(801), proposal: { destination: 'Sample destination', disposition: 'other' } };
    expect((await write(picked, 'pick')).status).toBe(200);
    expect((await write(picked, 'pick')).status).toBe(200);
    expect((await write({ disposition: 'done' }, 'done')).status).toBe(200);
    const denied = await write({ disposition: 'declined' }, 'decline');
    expect(denied.status).toBe(403);
    expect(await denied.text()).toContain('Only an owner can decline');
    const history = await f.storage.all(f.q('SELECT disposition FROM dispositions WHERE entry_id = ? ORDER BY rowid', entry_id));
    expect(history.map(row => row.disposition)).toEqual(['watching', 'deferred', 'picked', 'done']);
    expect(await f.storage.all(f.q('SELECT id FROM proposals WHERE entry_id = ? AND destination = ?', entry_id, 'Sample destination'))).toHaveLength(1);
  });

  it('atomically rejects closure when another client adds unresolved work', async () => {
    const f = fixture();
    const started = await f.request('/api/v1/svc/runs', 'seed', 'POST', { kind: 'sweep' });
    const run = await started.json() as { id: string };
    const batch = f.storage.batch;
    let ready!: () => void;
    let resume!: () => void;
    const readyToClose = new Promise<void>(resolve => { ready = resolve; });
    const added = new Promise<void>(resolve => { resume = resolve; });
    f.storage.batch = async queries => {
      if (queries.some(query => query.sql.startsWith('UPDATE runs') && query.values.includes('closed'))) {
        ready();
        await added;
      }
      await batch(queries);
    };
    const closing = f.request('/api/v1/svc/runs/' + run.id, 'seed', 'PATCH', { status: 'closed' });
    await readyToClose;
    const saved = await f.request('/api/v1/svc/entries', 'seed', 'POST', { run_id: run.id, slug: 'race-item', name: 'Sample race item', kind: 'tool' });
    resume();
    expect(saved.status).toBe(200);
    expect((await closing).status).toBe(409);
  });

  it('enforces run-local routing, due dates, and the closed-run boundary', async () => {
    const f = fixture();
    const run = id(801);
    const path = '/api/v1/svc/runs/' + run;
    expect((await f.request('/api/v1/owner/route', 'owner', 'POST', { entry_id: id(15), destination: 'Unrelated plans', disposition: 'other' })).status).toBe(200);
    expect((await f.request('/api/v1/owner/dispositions', 'owner', 'POST', { entry_id: id(15), disposition: 'done' })).status).toBe(200);
    expect((await f.request(path, 'seed', 'PATCH', { status: 'closed' })).status).toBe(409);
    expect((await f.request('/api/v1/svc/dispositions', 'seed', 'POST', { entry_id: id(15), run_id: run, disposition: 'picked', proposal: { destination: 'This run', disposition: 'other' } })).status).toBe(200);
    expect((await f.request(path, 'seed', 'PATCH', { status: 'closed' })).status).toBe(200);
    expect((await f.request(path, 'seed', 'PATCH', { status: 'open' })).status).toBe(409);
    expect((await f.request('/api/v1/svc/reports', 'seed', 'POST', { run_id: run, kind: 'report', body: 'Late attachment' })).status).toBe(409);
    f.db.exec("UPDATE entries SET last_checked = '2026-12-16T00:00:00Z', recheck_after = '2026-12-15T00:00:00Z' WHERE id = '" + id(1) + "'");
    const { rechecks } = await f.get('/api/v1/svc/carryover', 'seed');
    expect(rechecks).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: id(1) })]));
  });

  it('merges personal conflicts and arena membership without rewriting assessment history', async () => {
    const f = fixture();
    const older = id(13);
    const newer = id(1);
    const arena = id(119);
    f.db.exec(`INSERT INTO arenas (id, slug, name, visibility) VALUES ('${arena}', 'sample-merge-arena', 'Sample merge arena', 'public');
      INSERT INTO arena_members (arena_id, entry_id) VALUES ('${arena}','${older}');`);
    for (const [path, input] of [
      ['states/' + older, { state: 'implemented' }], ['states/' + newer, { state: 'reviewed' }],
      ['notes/' + older, { note: 'Older note' }], ['notes/' + newer, { note: 'Surviving note' }],
      ['watches/' + older, { triggers: ['ring', 'rank'] }], ['watches/' + newer, { triggers: ['rank', 'status'] }],
    ] as const) expect((await f.request('/api/v1/me/' + path, 'member', 'PUT', input)).status).toBe(200);
    const scores = await f.storage.all(f.q('SELECT * FROM assessment_scores ORDER BY assessment_id, entry_id, criterion_id'));
    f.db.exec("CREATE TRIGGER block_merge BEFORE INSERT ON notifier_queue BEGIN SELECT RAISE(ABORT, 'Fixture rollback'); END;");
    expect((await f.request('/api/v1/owner/merge/' + older, 'owner', 'POST', { newer })).status).toBe(409);
    expect(await f.get('/api/v1/entries/' + older, 'member')).toMatchObject({ stage: 'tracked' });
    expect(await f.storage.all(f.q('SELECT entry_id FROM arena_members WHERE arena_id = ?', arena))).toEqual([{ entry_id: older }]);
    f.db.exec('DROP TRIGGER block_merge');
    expect((await f.request('/api/v1/owner/merge/' + older, 'owner', 'POST', { newer })).status).toBe(200);
    const personal = async (name: string) => (await f.get('/api/v1/me/' + name, 'member')).items as Record<string, unknown>[];
    expect.soft((await personal('states')).find(row => row.entry_id === newer)?.state).toBe('implemented');
    expect.soft((await personal('notes')).find(row => row.entry_id === newer)?.note).toMatch(/Surviving note[\s\S]+Merged note[\s\S]+Older note/);
    expect.soft(JSON.parse(String((await personal('watches')).find(row => row.entry_id === newer)?.triggers))).toEqual(['rank', 'ring', 'status']);
    const memberships = await f.storage.all(f.q('SELECT entry_id FROM arena_members WHERE arena_id = ?', arena));
    expect.soft(memberships).toContainEqual({ entry_id: newer });
    expect.soft(memberships).not.toContainEqual({ entry_id: older });
    expect((await f.get('/api/v1/arenas/' + arena)).members).toEqual([]);
    expect((await f.get('/api/v1/arenas/' + arena, 'member')).members).toEqual([newer]);
    expect(await f.storage.all(f.q('SELECT * FROM assessment_scores ORDER BY assessment_id, entry_id, criterion_id'))).toEqual(scores);
    expect((await f.get('/api/v1/me/notes', 'other')).items).not.toEqual(expect.arrayContaining([expect.objectContaining({ note: expect.stringContaining('Older note') })]));
  });

  it('keeps a sweep candidate private and leaves tracked fingerprints unchanged on repeats', async () => {
    const f = fixture();
    const started = await f.request('/api/v1/svc/runs', 'seed', 'POST', { kind: 'sweep' });
    const run = await started.json() as { id: string };
    const base = { slug: 'sweep-item', name: 'CANARY_CANDIDATE_SWEEP', kind: 'tool', fingerprint: 'sweep-repeat' };
    const first = await f.request('/api/v1/svc/entries', 'seed', 'POST', { ...base, stage: 'tracked', visibility: 'public', run_id: run.id });
    expect(first.status).toBe(200);
    const stored = await first.json() as { id: string };
    expect(await f.get('/api/v1/entries/sweep-item', 'owner')).toMatchObject({ stage: 'candidate', visibility: 'owner' });
    expect((await f.request('/api/v1/entries/sweep-item')).status).toBe(404);
    expect((await f.request('/api/v1/owner/triage/' + stored.id, 'owner', 'PATCH', { stage: 'tracked', visibility: 'public' })).status).toBe(200);
    f.db.prepare('UPDATE entries SET updated_at = ? WHERE id = ?').run('2026-01-01T00:00:00Z', stored.id);
    const repeat = await f.request('/api/v1/svc/entries', 'seed', 'POST', { ...base, name: 'CANARY_CANDIDATE_REPEAT', stage: 'candidate', run_id: id(801) });
    expect(await repeat.json()).toMatchObject({ id: stored.id, action: 'already_seen' });
    expect(await f.get('/api/v1/entries/sweep-item')).toMatchObject({ name: base.name, updated_at: '2026-01-01T00:00:00Z' });
    expect(await f.storage.all(f.q('SELECT entry_id FROM run_entries WHERE run_id = ? AND entry_id = ?', id(801), stored.id))).toHaveLength(1);
  });

  it('keeps each atomic sweep chunk within the Free statement budget', async () => {
    const f = fixture();
    const all = f.storage.all;
    const batch = f.storage.batch;
    const candidate = (number: number) => ({ slug: 'chunk-' + number, name: 'Sample chunk', kind: 'tool', fingerprint: 'chunk-' + number, tags: Array.from({ length: 30 }, (_, index) => 'tag-' + index) });
    let queries = 0;
    f.storage.all = async query => { queries++; return all(query); };
    f.storage.batch = async statements => { queries += statements.length; await batch(statements); queries -= statements.length; };
    for (let offset = 0; offset < 42; offset += 3) {
      queries = 0;
      const response = await f.request('/api/v1/svc/batch', 'seed', 'POST', { run_id: id(801), entries: [candidate(offset), candidate(offset + 1), candidate(offset + 2)] });
      expect(response.status).toBe(200);
      expect(queries).toBeLessThanOrEqual(50);
    }
    const oversized = await f.request('/api/v1/svc/batch', 'seed', 'POST', { entries: [0, 1, 2, 3].map(candidate) });
    expect(oversized.status).toBe(422);
  });

  it('assembles report parts in order and preserves their visibility', async () => {
    const f = fixture();
    const created = await f.request('/api/v1/svc/reports', 'seed', 'POST', { run_id: id(801), kind: 'raw', body: '', parts: 6 });
    expect(created.status).toBe(200);
    const report = await created.json() as { id: string };
    const path = '/api/v1/svc/report-chunks/' + report.id;
    const read = '/api/v1/reports/' + report.id;
    const last = 'CANARY_REPORT_CHUNK' + 'a'.repeat(39_000);
    expect((await f.request(path, 'seed', 'POST', { part: 6, body: last })).status).toBe(200);
    expect((await f.request(read, 'owner')).status).toBe(404);
    const parts = Array.from({ length: 5 }, (_, index) => String(index + 1).repeat(40_000));
    for (const [index, body] of parts.entries()) expect((await f.request(path, 'seed', 'POST', { part: index + 1, body })).status).toBe(200);
    expect(await f.get(read, 'owner')).toMatchObject({ body: parts.join('') + last });
    expect((await f.request(read)).status).toBe(404);
    expect(await (await f.request('/api/v1/svc/export?tier=public', 'backup')).text()).not.toContain('CANARY_REPORT_CHUNK');
  });

  it('allows a human owner to withdraw a closed report without changing its contents', async () => {
    const f = fixture();
    const run = await (await f.request('/api/v1/svc/runs', 'seed', 'POST', { kind: 'intake' })).json() as { id: string };
    const report = await (await f.request('/api/v1/svc/reports', 'seed', 'POST', { run_id: run.id, kind: 'report', body: 'Sample report', visibility: 'public' })).json() as { id: string };
    expect((await f.request('/api/v1/owner/run_reports/' + report.id, 'owner', 'PATCH', { visibility: 'public' })).status).toBe(200);
    expect((await f.request('/api/v1/reports/' + report.id)).status).toBe(200);
    expect((await f.request('/api/v1/svc/runs/' + run.id, 'seed', 'PATCH', { status: 'closed' })).status).toBe(200);
    expect((await f.request('/api/v1/svc/reports/' + report.id, 'seed', 'PATCH', { visibility: 'owner' })).status).toBe(409);
    const owner = '/api/v1/owner/run_reports/' + report.id;
    expect((await f.request(owner, 'owner', 'PATCH', { body: 'Revised report' })).status).toBe(409);
    expect((await f.request(owner, 'owner', 'PATCH', { visibility: 'owner' })).status).toBe(200);
    expect((await f.request('/api/v1/reports/' + report.id)).status).toBe(404);
    expect(await f.get(owner, 'owner')).toMatchObject({ body: 'Sample report', visibility: 'owner' });
    expect((await f.request(owner, 'owner', 'PATCH', { visibility: 'public' })).status).toBe(409);
  });

  it('writes an owner bulk decision within the Free statement budget', async () => {
    const f = fixture();
    const all = f.storage.all;
    let statements = 0;
    f.storage.all = async query => { statements++; return all(query); };
    const items = Array.from({ length: 40 }, () => ({ entry_id: id(15), disposition: 'deferred' }));
    expect((await f.request('/api/v1/owner/dispositions', 'owner', 'POST', { items })).status).toBe(200);
    expect(statements).toBeLessThanOrEqual(50);
    expect(await f.storage.all(f.q("SELECT count(*) AS total FROM dispositions WHERE entry_id = ? AND disposition = 'deferred'", id(15)))).toEqual([{ total: 40 }]);
  });

  it('attributes routed proposals and independent fact writes to their actual runs', async () => {
    const f = fixture();
    const entry_id = id(1);
    const first = id(801), second = id(802);
    expect((await f.request('/api/v1/svc/facts', 'seed', 'POST', { run_id: first, entry_id, key: 'Check', value: 'Sample independent observation' })).status).toBe(200);
    expect((await f.request('/api/v1/owner/route', 'owner', 'POST', { run_id: second, entry_id, destination: 'Sample destination', disposition: 'other' })).status).toBe(200);
    const a = await f.get('/api/v1/owner/runs/' + first, 'owner');
    const b = await f.get('/api/v1/owner/runs/' + second, 'owner');
    expect(a).toMatchObject({ proposals_routed: 0, proposals: [], entries: expect.arrayContaining([expect.objectContaining({ entry_id })]) });
    expect(b).toMatchObject({ proposals_routed: 1, proposals: [expect.objectContaining({ destination: 'Sample destination' })] });
  });

  it('publishes ranking runs independently and computes safe signals', async () => {
    const f = fixture();
    const before = await f.get('/api/v1/arenas/local-language');
    expect((before.history as unknown[]).length).toBe(2);
    const created = await f.request('/api/v1/svc/assessments', 'seed', 'POST', {
      arena_id: id(111), visibility: 'public', summary: 'Sample reranking', scores: [
        { entry_id: id(1), criterion_id: id(1111), score: 8, rank: 2 },
        { entry_id: id(9), criterion_id: id(1111), score: 9, rank: 1 },
      ],
    });
    expect(created.status).toBe(200);
    const { id: assessment } = await created.json() as { id: string };
    expect(JSON.stringify(await f.get('/api/v1/arenas/local-language'))).not.toContain('Sample reranking');
    expect((await f.request('/api/v1/owner/assessments/' + assessment, 'owner', 'PATCH', { status: 'published', visibility: 'public' })).status).toBe(200);
    const after = await f.get('/api/v1/arenas/local-language');
    expect((after.history as unknown[]).length).toBe(3);
    expect(JSON.stringify(after.latest)).toContain('Sample reranking');
    await signals(context(f.env));
    expect(await f.storage.all(f.q('SELECT id FROM events WHERE kind = ?', 'recheck_due'))).toHaveLength(1);
    expect((await f.get('/api/v1/me/feed.atom?token=invalid', 'member')).status).toBe(401);
    expect(await (await f.request('/api/v1/search?q=CANARY_OWNER_INTEL', 'guest')).text()).not.toContain('CANARY_OWNER_INTEL');
  });

  it('publishes only visible ranking changes and keeps identical republishes silent', async () => {
    const f = fixture();
    const scores = [
      { entry_id: id(1), criterion_id: id(1111), score: 8, rank: 2 },
      { entry_id: id(9), criterion_id: id(1111), score: 9, rank: 1 },
    ];
    const publish = async (assessment: string, status = 'published') => f.request('/api/v1/owner/assessments/' + assessment, 'owner', 'PATCH', { status, visibility: 'public' });
    const ranks = async () => ((await f.get('/api/v1/changes?since=2026-12-17')).items as Record<string, unknown>[]).filter(row => row.kind === 'rank_changed');
    const start = (await ranks()).length;
    const hidden = await f.request('/api/v1/svc/assessments', 'seed', 'POST', { arena_id: id(111), visibility: 'public', scores, evidence_sources: [id(105)], summary: 'CANARY_OWNER_RANK' });
    const confidential = await hidden.json() as { id: string };
    expect((await publish(confidential.id)).status).toBe(200);
    expect(await ranks()).toHaveLength(start);
    expect(await (await f.request('/api/v1/arenas/local-language')).text()).not.toContain(confidential.id);
    const visible = await f.request('/api/v1/svc/assessments', 'seed', 'POST', { arena_id: id(111), visibility: 'public', scores, summary: 'Sample public rank' });
    const current = await visible.json() as { id: string };
    expect((await publish(current.id)).status).toBe(200);
    const changes = await ranks();
    expect(changes.length).toBeGreaterThan(start);
    expect((await publish(current.id)).status).toBe(200);
    expect(await ranks()).toEqual(changes);
    expect((await publish(current.id, 'draft')).status).toBe(200);
    expect(await ranks()).toHaveLength(start);
  });

  it('preserves tied ranks and historical criterion names and weights', async () => {
    const f = fixture();
    const criterion = id(1111);
    const created = await f.request('/api/v1/svc/assessments', 'seed', 'POST', {
      arena_id: id(111), visibility: 'public', scores: [id(1), id(9)].map(entry_id => ({ entry_id, criterion_id: criterion, score: 9, rank: 1 })),
    });
    expect(created.status).toBe(200);
    const assessment = await created.json() as { id: string };
    expect((await f.request('/api/v1/owner/assessments/' + assessment.id, 'owner', 'PATCH', { status: 'published' })).status).toBe(200);
    const before = await f.get('/api/v1/arenas/local-language');
    expect(before.latest).toMatchObject({ scores: [{ rank: 1 }, { rank: 1 }] });
    expect((await f.request('/api/v1/svc/criteria/' + criterion, 'seed', 'PATCH', { name: 'Renamed criterion', weight: 100 })).status).toBe(200);
    const after = await f.get('/api/v1/arenas/local-language');
    expect(after.latest).toEqual(before.latest);
    expect(after.criteria).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Renamed criterion', weight: 100 })]));
  });

  it('revises criteria and proposals with stable IDs while rejecting divergent ranks', async () => {
    const f = fixture();
    const criterion = { arena_id: id(111), name: 'Sample criterion', weight: 1 };
    const criteria = '/api/v1/svc/criteria';
    const first = await f.request(criteria, 'seed', 'POST', criterion);
    expect(first.status).toBe(200);
    const saved = await first.json() as { id: string };
    expect(await (await f.request(criteria, 'seed', 'POST', { ...criterion, weight: 2 })).json()).toMatchObject({ id: saved.id, action: 'updated' });
    const score = { entry_id: id(1), criterion_id: id(1111), score: 8, rank: 2 };
    const assessment = '/api/v1/svc/assessments';
    const bad = await f.request(assessment, 'seed', 'POST', { arena_id: id(111), scores: [score, { ...score, criterion_id: saved.id, rank: 1 }] });
    expect(bad.status).toBe(422);
    const route = '/api/v1/owner/route';
    const proposal = { entry_id: id(1), destination: 'Sample revision', disposition: 'other' };
    const original = await f.request(route, 'owner', 'POST', proposal);
    expect(original.status).toBe(200);
    const proposed = await original.json() as { id: string };
    expect(await (await f.request(route + '/' + proposed.id, 'owner', 'PATCH', { disposition: 'upgrade' })).json()).toMatchObject({ id: proposed.id, action: 'updated' });
    expect(await f.get('/api/v1/owner/proposals/' + proposed.id, 'owner')).toMatchObject({ ...proposal, disposition: 'upgrade' });
  });

  it('filters sources and unranked arena members before pagination', async () => {
    const f = fixture();
    f.db.prepare('INSERT INTO arena_members (arena_id,entry_id) VALUES (?,?)').run(id(111), id(2));
    expect(await f.get('/api/v1/entries?arena=local-language')).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: id(2) })]) });
    expect(await f.get('/api/v1/sources?kind=paper&limit=1')).toMatchObject({ items: [{ kind: 'paper' }] });
    f.db.exec("UPDATE entries SET last_checked = '2026-12-16', recheck_after = '2026-12-15' WHERE id = '" + id(1) + "'");
    expect((await f.get('/api/v1/entries?due=true')).items).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: id(1) })]));
  });

  it('paginates and resolves composite owner records by their returned key', async () => {
    const f = fixture();
    const path = '/api/v1/owner/run_entries';
    const first = await f.get(path + '?limit=1', 'owner');
    const firstRow = (first.items as Record<string, unknown>[])[0];
    const next = await f.request(path + '?limit=1&cursor=' + first.next_cursor, 'owner');
    expect(next.status).toBe(200);
    const detail = await f.request(path + '/' + firstRow.key, 'owner');
    expect(detail.status).toBe(200);
    expect(await detail.json()).toEqual(firstRow);
    expect((await f.request(path + '?cursor=invalid', 'owner')).status).toBe(400);
    const tricks = await f.get('/api/v1/owner/tricks', 'owner');
    const [trick] = tricks.items as Record<string, unknown>[];
    expect((await f.request('/api/v1/owner/tricks/' + trick.key, 'owner', 'PATCH', { engine: 'Sample revision' })).status).toBe(200);
    expect(await f.get('/api/v1/owner/tricks/' + trick.key, 'owner')).toMatchObject({ engine: 'Sample revision' });
  });

  it('finds old exact submission duplicates and keeps explicit drafts private until triage', async () => {
    const f = fixture();
    const url = 'https://example.com/older';
    f.db.prepare('UPDATE submissions SET canonical_url = ? WHERE id = ?').run(url, id(850));
    f.db.prepare('UPDATE entries SET canonical_url = ? WHERE id = ?').run(url, id(1));
    f.db.exec(`WITH RECURSIVE n(num) AS (VALUES(30000) UNION ALL SELECT num+1 FROM n WHERE num<30500)
      INSERT INTO submissions(id,user_id,created_at) SELECT printf('%026d',num),(SELECT user_id FROM submissions LIMIT 1),'2026-12-16' FROM n;`);
    const created = await f.request('/api/v1/me/submissions', 'other', 'POST', { url });
    const submission = await created.json() as { id: string };
    expect(created.status).toBe(200);
    expect((await f.storage.all(f.q('SELECT duplicate_of, duplicate_entry_id FROM submissions WHERE id = ?', submission.id)))[0]).toEqual({ duplicate_of: id(850), duplicate_entry_id: id(1) });
    expect((await f.request('/api/v1/owner/submissions/' + submission.id, 'owner', 'PATCH', { state: 'approved' })).status).toBe(200);
    const endpoint = '/api/v1/svc/assessed/' + submission.id;
    expect((await f.request(endpoint, 'seed', 'POST', { resulting_entry_id: id(15) })).status).toBe(422);
    const draft = await f.request(endpoint, 'seed', 'POST', { draft: { slug: 'private-submission', name: 'CANARY_CANDIDATE_SUBMISSION', kind: 'tool' } });
    expect(draft.status).toBe(200);
    expect((await f.request('/api/v1/entries/private-submission')).status).toBe(404);
    const saved = await f.get('/api/v1/entries/private-submission', 'owner');
    expect(saved).toMatchObject({ stage: 'candidate', visibility: 'owner' });
    expect((await f.request('/api/v1/owner/triage/' + saved.id, 'owner', 'PATCH', { stage: 'tracked', visibility: 'signed_in' })).status).toBe(200);
    expect(await f.get('/api/v1/me/submissions', 'other')).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: submission.id, resulting_entry_id: saved.id })]) });
  });

  it('compares current-run candidates and reserves supersession edges for the owner action', async () => {
    const f = fixture();
    const candidate = { kind: 'model', vendor: 'Morrow Vale', family: 'Amber Loom', run_id: id(801) };
    for (const version of ['2.1-rc.1', '3.0']) {
      const response = await f.request('/api/v1/svc/entries', 'seed', 'POST', { ...candidate, version, slug: 'candidate-' + version[0], name: 'Sample family ' + version });
      expect(response.status).toBe(200);
    }
    const newer = await f.get('/api/v1/entries/candidate-3', 'owner');
    const prerelease = await f.get('/api/v1/entries/candidate-2', 'owner');
    const items = (await f.get('/api/v1/svc/supersession-candidates?run_id=' + id(801), 'seed')).items;
    expect(items).toEqual(expect.arrayContaining([expect.objectContaining({ newer: newer.id, older: id(1), basis: 'family_version' })]));
    expect(items).not.toEqual(expect.arrayContaining([expect.objectContaining({ newer: prerelease.id, older: id(1) })]));
    expect((await f.request('/api/v1/svc/entries/' + newer.id, 'seed', 'PATCH', { memory_gb: 1 })).status).toBe(200);
    expect((await f.request('/api/v1/svc/members', 'seed', 'POST', { arena_id: id(111), entry_id: newer.id })).status).toBe(200);
    const assessment = await f.request('/api/v1/svc/assessments', 'seed', 'POST', { arena_id: id(111), scores: [
      { entry_id: newer.id, criterion_id: id(1111), score: 9, rank: 1 },
      { entry_id: id(9), criterion_id: id(1111), score: 8, rank: 2 },
    ] });
    expect(assessment.status).toBe(200);
    const ranking = await assessment.json() as { id: string };
    expect((await f.request('/api/v1/owner/assessments/' + ranking.id, 'owner', 'PATCH', { status: 'published' })).status).toBe(200);
    expect(await f.get('/api/v1/svc/supersession-candidates?run_id=' + id(801), 'seed')).toMatchObject({ items: expect.arrayContaining([
      expect.objectContaining({ newer: newer.id, older: id(9), basis: 'arena_footprint' }),
    ]) });
    expect((await f.request('/api/v1/svc/entries/' + id(1), 'seed', 'PATCH', { superseded_by: id(16) })).status).toBe(422);
    expect((await f.request('/api/v1/owner/supersede/' + id(1), 'owner', 'POST', { newer: id(16) })).status).toBe(409);
  });

  it('records just one result and notification when assessors race', async () => {
    const f = fixture();
    const submission = id(853);
    const endpoint = '/api/v1/svc/assessed/' + submission;
    const batch = f.storage.batch;
    let waiting!: () => void;
    let resume!: () => void;
    const paused = new Promise<void>(resolve => { waiting = resolve; });
    const finished = new Promise<void>(resolve => { resume = resolve; });
    f.storage.batch = async statements => {
      if (statements.some(statement => statement.sql.startsWith('UPDATE submissions SET state = CASE') && statement.values.includes(id(1)))) {
        waiting();
        await finished;
      }
      await batch(statements);
    };
    const first = f.request(endpoint, 'seed', 'POST', { resulting_entry_id: id(1) });
    await paused;
    const second = await f.request(endpoint, 'seed', 'POST', { resulting_entry_id: id(2) });
    resume();
    expect(second.status).toBe(200);
    expect((await first).status).toBe(409);
    expect(await f.storage.all(f.q("SELECT id FROM events WHERE kind = 'submission_assessed'"))).toHaveLength(1);
    expect(await f.storage.all(f.q('SELECT resulting_entry_id FROM submissions WHERE id = ?', submission))).toEqual([{ resulting_entry_id: id(2) }]);
  });

  it('rejects invalid host, technique, need, release, and watch records', async () => {
    const f = fixture();
    const invalid: [string, Record<string, unknown>][] = [
      ['host-profiles', { label: 'Sample', memory_gb: -1 }],
      ['fit', { entry_id: id(1), host_profile_id: id(820), tier: 'runs_now', basis: 'estimated', tricks: { arbitrary: true } }],
      ['unlocks', { technique_id: id(1), model_id: id(3) }],
      ['entries', { kind: 'release', slug: 'invalid-release', name: 'Sample', parent_id: id(12), visibility: 'public' }],
    ];
    for (const [resource, input] of invalid) expect((await f.request('/api/v1/svc/' + resource, 'seed', 'POST', input)).status).toBeGreaterThanOrEqual(400);
    expect((await f.request('/api/v1/owner/leverage', 'owner', 'POST', { entry_id: id(1), need_id: id(810), destination: 'Other destination', effort: 'small', note: 'Sample' })).status).toBeGreaterThanOrEqual(400);
    expect((await f.request('/api/v1/me/watches/' + id(1), 'member', 'PUT', { triggers: [null] })).status).toBe(422);
  });

  it('inherits a release parent tier and derives memory classes from visible verified facts', async () => {
    const f = fixture();
    expect(await f.get('/api/v1/entries/stonewing')).toMatchObject({ memory_gb: 24 });
    expect(await f.get('/api/v1/entries/fen-glass-reader')).toMatchObject({ memory_gb: null });
    expect((await f.request('/api/v1/owner/entries/' + id(1), 'owner', 'PATCH', { visibility: 'owner' })).status).toBe(200);
    expect((await f.request('/api/v1/entries/amber-release')).status).toBe(404);
    expect(await f.get('/api/v1/entries/amber-release', 'owner')).toMatchObject({ parent_id: id(1) });
  });
});
