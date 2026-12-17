import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import schema from '../schema/intel-export.schema.json';
import { context } from '../src/gate';
import { signals } from '../src/signals';
import { fixture, id } from './fixture';

describe('board workflows', () => {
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
});
