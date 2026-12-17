import { describe, expect, it } from 'vitest';
import { accessSigner, fixture, id } from './fixture';
import type { Caller } from './fixture';
import { ports } from '../src/adapters';
import { context } from '../src/gate';
import { signals } from '../src/signals';
import worker from '../src/worker';

const privateMarkers = /CANARY_(?:OWNER|CANDIDATE|PRIVATE_FIELD|RUN|REPORT|NEED|LEVERAGE|PROPOSAL|EXTERNAL|DISPOSITION|HOST|FIT|TRICK|MEASURE|WORKFLOW)/;
const memberMarkers = /CANARY_MEMBER_(?:INTEL|SOURCE|FACT|ARENA|SIGHTING)/;
const otherMarkers = /CANARY_OTHER_(?:NOTE|PRESET|SUBMISSION)/;
const pages = ['/api/v1/entries', '/api/v1/entries/amber-loom', '/api/v1/entries/member-entry', '/api/v1/entries/larch-workshop',
  '/api/v1/entries/kestrel-cabinet', '/api/v1/entries/spruce-boundary', '/api/v1/radar', '/api/v1/feed', '/api/v1/changes',
  '/api/v1/arenas', '/api/v1/arenas/local-language', '/api/v1/arenas/internal-evaluation', '/api/v1/arenas/member-frameworks',
  '/api/v1/sources', '/api/v1/sources/' + id(104), '/api/v1/sources/' + id(105), '/api/v1/sightings', '/api/v1/sightings/' + id(514),
  '/api/v1/search?q=canary', '/api/v1/entries?fields=name,private_fields', '/api/v1/entries?stage=candidate', '/api/v1/changes?watch=true&visit=true',
  '/api/v1/compare?entries=amber-loom,slate-model', '/api/v1/compare?entries=amber-loom,kestrel-cabinet',
  '/api/v1/vocab', '/api/v1/stats', '/e/amber-loom.json', '/e/amber-loom.md', '/e/kestrel-cabinet.json', '/e/larch-workshop.md',
  '/api/v1/reports', '/api/v1/reports/' + id(803), '/report/' + id(803), '/sitemap.xml', '/robots.txt', '/llms.txt', '/llms-full.txt', '/og/amber-loom.svg', '/og/kestrel-cabinet.svg', '/e/amber-loom',
  '/e/kestrel-cabinet', '/arena/local-language', '/arena/internal-evaluation', '/source/' + id(105), '/sources', '/', '/api/v1/me', '/api/v1/me/states',
  '/api/v1/me/notes', '/api/v1/me/watches', '/api/v1/me/presets', '/api/v1/me/submissions', '/api/v1/me/submission-cap',
  '/api/v1/me/feed.atom?token=invalid', '/api/v1/owner/events', '/api/v1/owner/submissions',
  ...['runs', 'run_entries', 'run_sources', 'run_reports', 'seen', 'candidates', 'decisions', 'watchlist', 'needs',
    'entry_needs', 'leverage', 'proposals', 'external_refs', 'dispositions', 'fit_assessments', 'host_profiles', 'tricks', 'measurements',
    'duplicate_suggestions', 'unlocks'].map(name => '/api/v1/owner/' + name),
  ...['export', 'export?tier=public', 'seen', 'changes', 'carryover', 'dispositions', 'supersession-candidates', 'pending-submissions'].map(name => '/api/v1/svc/' + name),
  '/api/v1/missing/CANARY_OWNER_ROUTE', '/auth/login', '/not-a-page'];
const mcpReads: [string, Record<string, unknown>][] = [
  ['search_entries', { q: 'canary' }], ['get_entry', { slug: 'amber-loom' }], ['get_entry', { slug: 'kestrel-cabinet' }],
  ['list_arenas', {}], ['get_arena', { slug: 'internal-evaluation' }], ['get_arena', { slug: 'local-language' }],
  ['compare', { entries: ['amber-loom', 'slate-model'] }], ['recent_changes', {}], ['list_pending_submissions', {}],
];

function expectedStatus(path: string, caller: Caller) {
  const owner = caller === 'owner';
  const member = owner || caller === 'member' || caller === 'reader';
  if (path.startsWith('/api/v1/svc/')) return caller !== 'reader' ? 401 : path.endsWith('/changes') ? 200 : 403;
  if (path === '/api/v1/me/feed.atom?token=invalid') return 401;
  if (path === '/auth/login') return owner || caller === 'member' ? 303 : 401;
  if (caller === 'fresh') return path.startsWith('/api/') ? 403 : 200;
  if (caller === 'bot') return ['/', '/sources', '/e/amber-loom', '/arena/local-language', '/og/amber-loom.svg', '/sitemap.xml', '/robots.txt', '/llms.txt', '/llms-full.txt'].includes(path) ? 200 : 404;
  if (path.startsWith('/api/v1/owner/')) return owner ? 200 : 403;
  if (path.startsWith('/api/v1/me')) return owner || caller === 'member' ? 200 : 401;
  if (path.startsWith('/api/v1/missing/') || path === '/api/v1/entries/member-entry' || path === '/og/kestrel-cabinet.svg') return 404;
  if (['/api/v1/entries/larch-workshop', '/api/v1/arenas/member-frameworks', '/api/v1/sources/' + id(104), '/e/larch-workshop.md'].includes(path)) return member ? 200 : 404;
  if (['/api/v1/entries/kestrel-cabinet', '/api/v1/entries/spruce-boundary', '/api/v1/arenas/internal-evaluation', '/api/v1/sources/' + id(105),
    '/api/v1/sightings/' + id(514), '/api/v1/compare?entries=amber-loom,kestrel-cabinet', '/e/kestrel-cabinet.json', '/api/v1/reports/' + id(803)].includes(path)) return owner ? 200 : 404;
  return 200;
}

describe('visibility matrix', () => {
  it('marks configured external reference fields as owner-only chips', async () => {
    const f = fixture();
    f.env.EXTERNAL_REFERENCE_KINDS = 'issue-link, spec-link';
    const path = '/api/v1/owner/private-fields/' + id(1);
    expect((await f.request(path, 'owner', 'POST', { field: 'issue-link', value: 'CANARY_OWNER_ISSUE_LINK' })).status).toBe(200);
    expect((await f.request(path, 'owner', 'POST', { field: 'leverage-note', value: 'CANARY_OWNER_LEVERAGE_NOTE' })).status).toBe(200);
    const entry = await f.get('/api/v1/entries/amber-loom', 'owner');
    expect(entry.private_fields).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'issue-link', chip: true }),
      expect.objectContaining({ field: 'host-fit', chip: true }),
      expect.objectContaining({ field: 'leverage-note', chip: false }),
    ]));
    expect(await f.get('/api/v1/entries/amber-loom', 'member')).not.toHaveProperty('private_fields');
  });

  it('requires owner publication for new intake entries and run reports', async () => {
    const f = fixture();
    const entry = await f.request('/api/v1/svc/entries', 'seed', 'POST', {
      slug: 'intake-canary', name: 'CANARY_OWNER_INTAKE_ENTRY', kind: 'tool', stage: 'tracked', visibility: 'public',
    });
    const report = await f.request('/api/v1/svc/reports', 'seed', 'POST', {
      run_id: id(801), kind: 'report', body: 'CANARY_OWNER_INTAKE_REPORT', visibility: 'public',
    });
    expect([entry.status, report.status]).toEqual([200, 200]);
    const { id: entryId } = await entry.json() as { id: string };
    const { id: reportId } = await report.json() as { id: string };
    expect.soft(await f.get('/api/v1/entries/intake-canary', 'owner')).toMatchObject({ stage: 'candidate', visibility: 'owner' });
    expect.soft(await f.get('/api/v1/owner/run_reports/' + reportId, 'owner')).toMatchObject({ visibility: 'owner' });
    for (const path of ['/api/v1/entries/intake-canary', '/api/v1/reports/' + reportId, '/og/intake-canary.svg']) {
      expect.soft((await f.request(path)).status, path).toBe(404);
    }
    const dump = await f.request('/api/v1/svc/export?tier=public', 'backup');
    expect(dump.status).toBe(200);
    expect(await dump.text()).not.toMatch(/CANARY_OWNER_INTAKE_/);
    expect((await f.request('/api/v1/svc/entries/' + entryId, 'seed', 'PATCH', { stage: 'tracked' })).status).toBe(403);
    expect((await f.request('/api/v1/svc/reports/' + reportId, 'seed', 'PATCH', { visibility: 'public' })).status).toBe(403);
    expect((await f.request('/api/v1/owner/triage/' + entryId, 'owner', 'PATCH', { stage: 'tracked', visibility: 'public' })).status).toBe(200);
    expect((await f.request('/api/v1/owner/run_reports/' + reportId, 'owner', 'PATCH', { visibility: 'public' })).status).toBe(200);
    expect(await f.get('/api/v1/entries/intake-canary')).toMatchObject({ id: entryId });
    expect(await f.get('/api/v1/reports/' + reportId)).toMatchObject({ id: reportId });
    expect((await f.request('/api/v1/svc/reports/' + reportId, 'seed', 'PATCH', { body: 'Sample replacement' })).status).toBe(403);
  });

  for (const caller of ['guest', 'member', 'owner', 'bot', 'fresh', 'reader'] as Caller[]) {
    it('applies the visibility contract to REST, documents, errors, and MCP for ' + caller, async () => {
      const f = fixture();
      const inputs: string[] = [];
      const embedder = 'canary-' + caller;
      ports.embedder.register(embedder, () => ({ async embed(value) {
        inputs.push(value);
        return [1, Number(privateMarkers.test(value)), Number(memberMarkers.test(value))];
      } }));
      f.env.EMBEDDER = embedder;
      await signals(context(f.env));
      expect(inputs.some(value => value.startsWith('Amber Loom\n') && value.includes('CANARY_PUBLIC_INTEL'))).toBe(true);
      expect(inputs.some(value => privateMarkers.test(value) || memberMarkers.test(value))).toBe(false);
      expect(await f.storage.all(f.q("SELECT entry_id FROM entry_fts WHERE entry_fts MATCH 'CANARY_OWNER_INTEL'"))).toEqual([]);
      expect(await f.storage.all(f.q('SELECT entry_id FROM embeddings WHERE entry_id IN (?, ?)', id(13), id(14)))).toEqual([]);
      for (const path of pages) {
        const response = await f.request(path, caller);
        const text = await response.text();
        expect(response.status, caller + ' ' + path).toBe(expectedStatus(path, caller));
        if (caller !== 'owner') expect(text, caller + ' ' + path).not.toMatch(privateMarkers);
        if (['guest', 'bot', 'fresh'].includes(caller)) expect(text, caller + ' ' + path).not.toMatch(memberMarkers);
        if (path !== '/api/v1/owner/submissions' || caller !== 'owner') expect(text, caller + ' ' + path).not.toMatch(otherMarkers);
        if (caller !== 'member') expect(text, caller + ' ' + path).not.toContain('CANARY_MEMBER_NOTE_INTEL');
        if (path.startsWith('/og/') || path === '/sitemap.xml' || path === '/e/amber-loom') {
          expect(text, caller + ' ' + path).not.toMatch(privateMarkers);
          expect(text, caller + ' ' + path).not.toMatch(memberMarkers);
        }
      }
      for (const [name, args] of mcpReads) {
        const response = await f.rpc(name, args, caller);
        const text = await response.text();
        expect(response.status).toBe(caller === 'fresh' ? 403 : caller === 'bot' ? 404 : caller === 'reader' ? 401 : 200);
        if (response.ok) {
          const payload = JSON.parse(text) as { error?: unknown; result?: unknown };
          const denied = name === 'list_pending_submissions' || (caller !== 'owner' && ['kestrel-cabinet', 'internal-evaluation'].includes(String(args.slug)));
          expect(denied ? payload.error : payload.result, name).toBeDefined();
        }
        if (caller !== 'owner') expect(text, name).not.toMatch(privateMarkers);
        if (['guest', 'bot', 'fresh'].includes(caller)) expect(text, name).not.toMatch(memberMarkers);
        expect(text, name).not.toMatch(otherMarkers);
      }
    });
  }

  it('returns the permitted records and keeps tier-dependent evidence out of projections', async () => {
    const f = fixture();
    await signals(context(f.env));
    expect(await (await f.request('/api/v1/entries', 'guest')).text()).toContain('CANARY_PUBLIC_INTEL');
    expect(await (await f.request('/api/v1/entries/larch-workshop', 'member')).text()).toContain('CANARY_MEMBER_INTEL');
    expect(await (await f.request('/api/v1/entries/kestrel-cabinet', 'owner')).text()).toContain('CANARY_OWNER_INTEL');
    expect(await (await f.request('/api/v1/owner/runs', 'owner')).text()).toContain('CANARY_RUN_INTEL');
    expect(await (await f.request('/api/v1/owner/host_profiles', 'owner')).text()).toContain('CANARY_HOST_INTEL');
    expect(await (await f.request('/api/v1/owner/needs', 'owner')).text()).toContain('CANARY_NEED_INTEL');
    expect(await (await f.request('/api/v1/entries/amber-loom', 'owner')).text()).toContain('CANARY_PRIVATE_FIELD');
    expect(await (await f.request('/api/v1/sightings/' + id(513), 'member')).text()).toContain('CANARY_MEMBER_SIGHTING');
    expect(await (await f.request('/api/v1/sources/' + id(101), 'owner')).text()).toContain('CANARY_OWNER_LINK');
    const internal = await (await f.request('/api/v1/arenas/internal-evaluation', 'owner')).text();
    for (const canary of ['DRAFT', 'ROUTE', 'RANKER', 'RATIONALE']) expect(internal).toContain('CANARY_OWNER_' + canary);
    expect(await (await f.request('/api/v1/me/notes', 'member')).text()).toContain('CANARY_MEMBER_NOTE_INTEL');
    expect(await (await f.request('/api/v1/me/notes', 'other')).text()).toContain('CANARY_OTHER_NOTE_INTEL');
    expect(await (await f.request('/api/v1/me/presets', 'other')).text()).toContain('CANARY_OTHER_PRESET_INTEL');
    expect(await (await f.request('/api/v1/me/submissions', 'other')).text()).toContain('CANARY_OTHER_SUBMISSION_INTEL');
    f.db.exec(`INSERT INTO entry_facts (id,entry_id,key,value,visibility,source_id) VALUES
      ('${id(390)}','${id(1)}','Review','CANARY_OWNER_CROSS_FACT','public','${id(105)}');`);
    expect(await (await f.request('/api/v1/entries/amber-loom')).text()).not.toContain('CANARY_OWNER_CROSS_FACT');
    expect(await (await f.request('/api/v1/entries/amber-loom', 'owner')).text()).toContain('CANARY_OWNER_CROSS_FACT');
    const bot = await (await f.request('/e/amber-loom', 'bot')).text();
    expect(bot).toContain('application/ld+json');
    expect(bot).toContain('CANARY_PUBLIC_INTEL');
    expect(bot).not.toContain('intel-app');
    f.db.exec(`INSERT INTO run_reports(id,run_id,kind,body,visibility)
      VALUES ('${id(804)}','${id(801)}','report','Sample shareable attachment','public')`);
    expect(await (await f.request('/api/v1/reports/' + id(804))).text()).toContain('Sample shareable attachment');
    const publicDump = await (await f.request('/api/v1/svc/export?tier=public', 'backup')).text();
    expect(publicDump).toContain('Sample shareable attachment');
    expect(publicDump).toContain('CANARY_PUBLIC_INTEL');
    expect(publicDump).not.toMatch(privateMarkers);
    expect(publicDump).not.toMatch(memberMarkers);
    expect(JSON.parse(publicDump)).not.toHaveProperty('workflow');
    const dump = await (await f.request('/api/v1/svc/export', 'backup')).text();
    expect(dump).toContain('CANARY_REPORT_INTEL');
    for (const canary of ['MAILBOX', 'NEWSLETTER', 'SUPERSESSION', 'EVENT_ACTOR', 'EVENT_DETAIL']) expect(dump).toContain('CANARY_OWNER_' + canary);
    expect(dump).not.toMatch(otherMarkers);
  });

  it('rotates private feed tokens and grants each token only its own activity', async () => {
    const f = fixture();
    const create = async (caller: Caller) => String((await (await f.request('/api/v1/me/feed-token', caller, 'POST', {})).json() as { token: string }).token);
    const old = await create('member');
    const token = await create('member');
    expect(old).not.toBe(token);
    expect((await f.request('/api/v1/me/feed.atom?token=' + old, 'fresh')).status).toBe(401);
    expect((await f.request('/api/v1/me/feed.atom?token=' + token, 'other')).status).toBe(401);
    const feed = await f.request('/api/v1/me/feed.atom?token=' + token, 'fresh');
    expect(feed.status).toBe(200);
    expect(feed.headers.get('Cache-Control')).toBe('private, no-store');
    const text = await feed.text();
    expect(text).toContain('Amber Loom');
    expect(text).not.toMatch(privateMarkers);
    expect(text).not.toMatch(otherMarkers);
    expect(text).not.toContain(token);
    expect(await (await f.request('/api/v1/me', 'member')).text()).not.toContain(token);
  });

  it('projects visibility transitions across real Access, conditional reads, search, and export', async () => {
    const f = fixture();
    const signer = await accessSigner('fixture-access');
    const exp = Date.parse(String(f.env.FIXED_TIME)) / 1000 + 3600;
    const member = await signer.sign({ aud: ['board'], sub: 'sample-member', email: 'member@example.com', exp });
    const owner = await signer.sign({ aud: ['owner'], sub: 'sample-owner', email: 'owner@example.com', exp });
    const exporter = await signer.sign({ aud: ['service'], sub: '', common_name: 'backup', exp });
    const embedded: string[] = [];
    ports.transport.register('access-projection-fixture', () => ({ async fetch(url, init) {
      if (url.endsWith('/certs')) return Response.json({ keys: [signer.jwk] });
      embedded.push((JSON.parse(String(init?.body)) as { text: string }).text);
      return Response.json({ vector: [1, 0, 0] });
    } }));
    Object.assign(f.env, { IDENTITY: 'access', ACCESS_TEAM_DOMAIN: 'team.example', ACCESS_SIGN_IN_AUD: 'board', ACCESS_OWNER_AUD: 'owner', ACCESS_SERVICE_AUD: 'service',
      TRANSPORT: 'access-projection-fixture', EMBEDDER: 'http', EMBEDDER_URL: 'https://example.com/embed' });
    const source = id(911), sighting = id(912), fact = id(913);
    const title = 'CANARY_TRANSITION_SOURCE';
    const paraphrase = 'CANARY_TRANSITION_SIGHTING';
    const value = 'CANARY_TRANSITION_FACT';
    f.db.exec(`INSERT INTO sources (id, kind, title, visibility) VALUES ('${source}', 'article', '${title}', 'public');
      INSERT INTO sightings (id, source_id, entry_id, seen_at, paraphrase, visibility) VALUES ('${sighting}','${source}','${id(1)}','2026-12-16','${paraphrase}','public');
      INSERT INTO entry_facts (id, entry_id, source_id, key, value, visibility) VALUES ('${fact}','${id(1)}','${source}','Sample','${value}','public');`);
    const dossier = '/api/v1/entries/amber-loom';
    const before = await f.request(dossier);
    expect(before.status).toBe(200);
    const etag = before.headers.get('ETag')!;
    expect(etag).toBeTruthy();
    expect(await before.text()).toContain(paraphrase);
    const signed = (path: string, jwt: string, headers?: HeadersInit) => f.request(path, 'fresh', 'GET', undefined, { 'Cf-Access-Jwt-Assertion': jwt, ...headers });
    const memberBefore = await signed(dossier, member, { 'If-None-Match': etag });
    expect(memberBefore.status).toBe(200);
    expect(memberBefore.headers.has('ETag')).toBe(false);
    expect(memberBefore.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await memberBefore.text()).toContain(value);
    const guestHead = await f.request(dossier, 'guest', 'HEAD', undefined, { 'If-None-Match': etag });
    expect(guestHead.status).toBe(304);
    expect(await guestHead.text()).toBe('');
    const memberHead = await f.request(dossier, 'fresh', 'HEAD', undefined, { 'Cf-Access-Jwt-Assertion': member, 'If-None-Match': etag });
    expect(memberHead.status).toBe(200);
    expect(memberHead.headers.has('ETag')).toBe(false);
    expect(await memberHead.text()).toBe('');
    const change = await f.request('/api/v1/owner/sources/' + source, 'fresh', 'PATCH', { visibility: 'owner' }, { 'Cf-Access-Jwt-Assertion': owner });
    expect(change.status).toBe(200);
    await signals(context(f.env));
    expect(embedded.some(text => text.includes('Amber Loom'))).toBe(true);
    expect(embedded.join('\n')).not.toMatch(privateMarkers);
    expect(await f.get('/api/v1/search?q=Amber')).toMatchObject({ mode: 'hybrid', items: expect.arrayContaining([expect.objectContaining({ id: id(1) })]) });
    const after = await f.request(dossier, 'guest', 'GET', undefined, { 'If-None-Match': etag });
    expect(after.status).toBe(200);
    expect(after.headers.get('ETag')).not.toBe(etag);
    const unchanged = await f.request(dossier, 'guest', 'GET', undefined, { 'If-None-Match': after.headers.get('ETag')! });
    expect(unchanged.status).toBe(304);
    for (const response of [after, await signed(dossier, member), await f.request('/e/amber-loom.md'), await f.request('/og/amber-loom.svg'),
      await f.request('/e/amber-loom', 'bot'), await f.rpc('get_entry', { slug: 'amber-loom' }), await signed('/api/v1/svc/export?tier=public', exporter)]) {
      expect(response.status).toBe(200);
      const text = await response.text();
      for (const canary of [source, sighting, fact, title, paraphrase, value]) expect(text).not.toContain(canary);
    }
    const privateDump = await signed('/api/v1/svc/export', exporter);
    expect(privateDump.status).toBe(200);
    expect(await privateDump.text()).toContain(value);
    expect(await (await signed(dossier, owner)).text()).toContain(sighting);
  });

  it('exposes a generalized source stub without revealing its series or relationships', async () => {
    const f = fixture();
    const series = id(920), source = id(921), sighting = id(922);
    f.db.exec(`INSERT INTO source_series (id,label,visibility,shape) VALUES ('${series}','CANARY_OWNER_SERIES','owner','mailbox');
      INSERT INTO sources (id,kind,title,series_id,visibility,public_stub) VALUES ('${source}','article','CANARY_OWNER_MAIL_SOURCE','${series}','public','Sample public excerpt');
      INSERT INTO sightings (id,source_id,entry_id,seen_at,paraphrase,visibility) VALUES ('${sighting}','${source}','${id(1)}','2026-12-16','CANARY_OWNER_MAIL_SIGHTING','public');`);
    const guest = await f.get('/api/v1/sources/' + source);
    expect(guest).toEqual({ id: source, kind: 'other', title: 'Private source', summary: 'Sample public excerpt', visibility: 'public', is_stub: true, sightings: [] });
    expect((await f.request('/api/v1/sightings/' + sighting, 'member')).status).toBe(404);
    const owner = await f.get('/api/v1/sources/' + source, 'owner');
    expect(owner).toMatchObject({ title: 'CANARY_OWNER_MAIL_SOURCE', series: { id: series }, sightings: [{ id: sighting }] });
    const exported = await (await f.request('/api/v1/svc/export?tier=public', 'backup')).text();
    expect(exported).toContain('Sample public excerpt');
    expect(exported).not.toContain(sighting);
    expect(exported).not.toContain(series);
    expect(exported).not.toMatch(/CANARY_OWNER_MAIL|CANARY_OWNER_SERIES/);
  });

  it('removes prepared rank activity from the private feed when the evidence becomes private', async () => {
    const f = fixture();
    const entry = id(1);
    expect((await f.request('/api/v1/me/watches/' + entry, 'member', 'PUT', { triggers: ['rank'] })).status).toBe(200);
    const run = await f.request('/api/v1/svc/assessments', 'seed', 'POST', {
      arena_id: id(111), evidence_sources: [id(102)], visibility: 'public', scores: [
        { entry_id: entry, criterion_id: id(1111), score: 8, rank: 2 },
        { entry_id: id(9), criterion_id: id(1111), score: 9, rank: 1 },
      ],
    });
    const assessment = await run.json() as { id: string };
    expect((await f.request('/api/v1/owner/assessments/' + assessment.id, 'owner', 'PATCH', { status: 'published' })).status).toBe(200);
    await signals(context(f.env));
    const [hit] = await f.storage.all(f.q('SELECT w.event_id FROM watch_hits w JOIN events e ON e.id = w.event_id WHERE e.assessment_id = ? AND e.entry_id = ?', assessment.id, entry));
    expect(hit).toBeDefined();
    const issued = await (await f.request('/api/v1/me/feed-token', 'member', 'POST', {})).json() as { token: string };
    const feed = '/api/v1/me/feed.atom?token=' + issued.token;
    expect(await (await f.request(feed, 'fresh')).text()).toContain(String(hit.event_id));
    expect((await f.request('/api/v1/owner/sources/' + id(102), 'owner', 'PATCH', { visibility: 'owner' })).status).toBe(200);
    expect(await (await f.request(feed, 'fresh')).text()).not.toContain(String(hit.event_id));
    expect(await (await f.request('/api/v1/feed')).text()).not.toContain(String(hit.event_id));
  });

  it('isolates both users during updates, deletion attempts, and private feed rendering', async () => {
    const f = fixture();
    const entry = id(1);
    const known = '/api/v1/me/';
    expect((await f.request(known + 'states/' + entry, 'member', 'PUT', { state: 'implemented' })).status).toBe(200);
    expect((await f.request(known + 'states/' + entry, 'other', 'PUT', { state: 'rejected' })).status).toBe(200);
    expect((await f.request(known + 'notes/' + entry, 'other', 'PUT', { note: 'CANARY_OTHER_NOTE_WRITE' })).status).toBe(200);
    expect((await f.request(known + 'watches/' + entry, 'member', 'PUT', { triggers: ['ring'] })).status).toBe(200);
    expect((await f.request(known + 'watches/' + entry, 'other', 'PUT', { triggers: ['version'] })).status).toBe(200);
    const preset = await (await f.request(known + 'presets', 'other', 'POST', { name: 'CANARY_OTHER_PRESET_WRITE', query: {} })).json() as { id: string };
    for (const [resource, key] of [['notes', entry], ['states', entry], ['watches', entry], ['presets', preset.id]]) {
      expect((await f.request(known + resource + '/' + key, 'member', 'DELETE')).status).toBe(200);
    }
    expect(await f.get(known + 'states', 'other')).toMatchObject({ items: [expect.objectContaining({ state: 'rejected' })] });
    expect(await f.get(known + 'watches', 'other')).toMatchObject({ items: [expect.objectContaining({ triggers: '["version"]' })] });
    expect(await (await f.request(known + 'notes', 'other')).text()).toContain('CANARY_OTHER_NOTE_WRITE');
    expect(await (await f.request(known + 'presets', 'other')).text()).toContain('CANARY_OTHER_PRESET_WRITE');
    expect(await (await f.request(known + 'notes', 'member')).text()).not.toContain('CANARY_OTHER_NOTE_WRITE');
    const member = await (await f.request(known + 'feed-token', 'member', 'POST', {})).json() as { token: string };
    const other = await (await f.request(known + 'feed-token', 'other', 'POST', {})).json() as { token: string };
    expect(member.token === other.token).toBe(false);
    for (const [caller, token] of [['member', other.token], ['other', member.token]] as const) {
      const response = await worker.fetch(new Request('http://localhost' + known + 'feed.atom?token=' + token, {
        headers: { 'X-Intel-Dev-User': 'sample-' + caller },
      }), f.env);
      expect(response.status).toBe(401);
    }
  });
});
