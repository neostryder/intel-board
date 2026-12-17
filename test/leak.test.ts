import { describe, expect, it } from 'vitest';
import { fixture, id } from './fixture';
import type { Caller } from './fixture';

const privateMarkers = /CANARY_(?:OWNER|CANDIDATE|PRIVATE_FIELD|RUN|REPORT|NEED|LEVERAGE|PROPOSAL|EXTERNAL|DISPOSITION|HOST|FIT|TRICK|MEASURE|WORKFLOW)/;
const memberMarkers = /CANARY_MEMBER_(?:INTEL|SOURCE|FACT|ARENA)/;
const otherMarkers = /CANARY_OTHER_(?:NOTE|PRESET|SUBMISSION)/;
const pages = ['/api/v1/entries', '/api/v1/entries/amber-loom', '/api/v1/entries/member-entry', '/api/v1/entries/larch-workshop',
  '/api/v1/entries/kestrel-cabinet', '/api/v1/entries/spruce-boundary', '/api/v1/radar', '/api/v1/feed', '/api/v1/changes',
  '/api/v1/arenas', '/api/v1/arenas/local-language', '/api/v1/arenas/internal-evaluation', '/api/v1/arenas/member-frameworks',
  '/api/v1/sources', '/api/v1/sources/' + id(104), '/api/v1/sources/' + id(105), '/api/v1/sightings', '/api/v1/sightings/' + id(514),
  '/api/v1/search?q=canary', '/api/v1/compare?entries=amber-loom,slate-model', '/api/v1/compare?entries=amber-loom,kestrel-cabinet',
  '/api/v1/vocab', '/api/v1/stats', '/e/amber-loom.json', '/e/amber-loom.md', '/e/kestrel-cabinet.json', '/e/larch-workshop.md',
  '/api/v1/reports', '/api/v1/reports/' + id(803), '/report/' + id(803), '/sitemap.xml', '/robots.txt', '/llms.txt', '/llms-full.txt', '/og/amber-loom.svg', '/og/kestrel-cabinet.svg', '/e/amber-loom',
  '/e/kestrel-cabinet', '/arena/local-language', '/arena/internal-evaluation', '/sources', '/', '/api/v1/me', '/api/v1/me/states',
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

describe('visibility matrix', () => {
  for (const caller of ['guest', 'member', 'owner', 'bot', 'fresh', 'reader'] as Caller[]) {
    it('applies the visibility contract to REST, documents, errors, and MCP for ' + caller, async () => {
      const f = fixture();
      for (const path of pages) {
        const response = await f.request(path, caller);
        const text = await response.text();
        expect(response.status, caller + ' ' + path).toBeLessThan(500);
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
        expect(response.status).toBeLessThan(500);
        if (caller !== 'owner') expect(text, name).not.toMatch(privateMarkers);
        if (['guest', 'bot', 'fresh'].includes(caller)) expect(text, name).not.toMatch(memberMarkers);
        expect(text, name).not.toMatch(otherMarkers);
      }
    });
  }

  it('returns the permitted records and keeps tier-dependent evidence out of projections', async () => {
    const f = fixture();
    expect(await (await f.request('/api/v1/entries', 'guest')).text()).toContain('CANARY_PUBLIC_INTEL');
    expect(await (await f.request('/api/v1/entries/larch-workshop', 'member')).text()).toContain('CANARY_MEMBER_INTEL');
    expect(await (await f.request('/api/v1/entries/kestrel-cabinet', 'owner')).text()).toContain('CANARY_OWNER_INTEL');
    expect(await (await f.request('/api/v1/owner/runs', 'owner')).text()).toContain('CANARY_RUN_INTEL');
    expect(await (await f.request('/api/v1/owner/host_profiles', 'owner')).text()).toContain('CANARY_HOST_INTEL');
    expect(await (await f.request('/api/v1/owner/needs', 'owner')).text()).toContain('CANARY_NEED_INTEL');
    expect(await (await f.request('/api/v1/entries/amber-loom', 'owner')).text()).toContain('CANARY_PRIVATE_FIELD');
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
});
