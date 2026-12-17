import { expect, it } from 'vitest';
import { ports } from '../src/adapters';
import { fixture, id } from './fixture';

const key = (name: string) => ({ 'Idempotency-Key': name });

it('exposes public read tools and a separate service-authenticated MCP ingress', async () => {
  const f = fixture();
  const packet = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  const servicePath = '/api/v1/svc/mcp';
  const guest = await f.request('/mcp', 'guest', 'POST', packet);
  expect(guest.status).toBe(200);
  const tools = await guest.text();
  expect(tools).toContain('get_entry');
  expect(tools).not.toContain('upsert_entry');
  expect((await f.request(servicePath, 'guest', 'POST', packet)).status).toBe(401);
  expect(await (await f.request(servicePath, 'seed', 'POST', packet)).text()).toContain('upsert_entry');
  expect(await (await f.request('/mcp', 'seed', 'POST', packet)).text()).not.toContain('upsert_entry');
  const write = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'post_assessment', arguments: { assessment: { arena_id: id(111) } } } };
  expect(await (await f.request(servicePath, 'reader', 'POST', write)).text()).toContain('Tool unavailable');
  expect(await (await f.request(servicePath, 'seed', 'POST', write, key(''))).text()).toContain('Idempotency-Key is required');
  const first = await f.request(servicePath, 'seed', 'POST', write, key('mcp-write'));
  const text = await first.text();
  expect(text).toContain('structuredContent');
  expect(await (await f.request(servicePath, 'seed', 'POST', write, key('mcp-write'))).text()).toBe(text);
});

it('requires a same-origin POST before clearing browser state', async () => {
  const f = fixture();
  const navigation = await f.request('/auth/logout', 'guest', 'GET', undefined, { 'Sec-Fetch-Site': 'cross-site' });
  expect(navigation.status).toBe(405);
  expect(navigation.headers.has('Clear-Site-Data')).toBe(false);
  const headers = { Origin: 'https://example.com' };
  expect((await f.request('/auth/logout', 'guest', 'POST', undefined, headers)).status).toBe(403);
  const logout = await f.request('/auth/logout', 'guest', 'POST', undefined, { Origin: 'http://localhost' });
  expect(logout.status).toBe(303);
  expect(logout.headers.get('Set-Cookie')).toContain('Max-Age=0');
});

it('requires service write keys and replays a single result', async () => {
  const f = fixture();
  const path = '/api/v1/svc/assessments';
  const input = { arena_id: id(111) };
  expect((await f.request(path, 'seed', 'POST', input, key(''))).status).toBe(400);
  const first = await f.request(path, 'seed', 'POST', input, key('assessment'));
  expect(first.status).toBe(200);
  expect(await (await f.request(path, 'seed', 'POST', input, key('assessment'))).json()).toEqual(await first.json());
});

it('keeps existing restricted source and workflow records out of public projections', async () => {
  const f = fixture();
  const url = 'https://example.com/restricted';
  const created = await f.request('/api/v1/svc/sources', 'seed', 'POST', { url, kind: 'article', title: 'CANARY_OWNER_SOURCE_UPDATE', visibility: 'owner' }, key('private'));
  expect(created.status).toBe(200);
  const row = await created.json() as { id: string };
  expect((await f.request('/api/v1/svc/sources', 'seed', 'POST', { url, visibility: 'public' }, key('expand'))).status).toBe(403);
  expect((await f.request('/api/v1/sources/' + row.id)).status).toBe(404);
  expect(await (await f.request('/api/v1/sources/' + row.id, 'owner')).text()).toContain('CANARY_OWNER_SOURCE_UPDATE');
  expect((await f.request('/api/v1/svc/reports/' + id(803), 'seed', 'PATCH', { visibility: 'public' }, key('report'))).status).toBe(403);
  expect((await f.request('/api/v1/reports/' + id(803))).status).toBe(404);
});

it('projects approved intake without private queue relationships', async () => {
  const f = fixture();
  const url = 'https://example.com/intake';
  const first = await f.request('/api/v1/me/submissions', 'member', 'POST', { url, note: 'CANARY_OWNER_UNAPPROVED' });
  const second = await f.request('/api/v1/me/submissions', 'other', 'POST', { url, note: 'Approved material' });
  const a = await first.json() as { id: string };
  const b = await second.json() as { id: string };
  expect((await f.request('/api/v1/owner/submissions/' + b.id, 'owner', 'PATCH', { state: 'approved' })).status).toBe(200);
  const intake = await f.request('/api/v1/svc/pending-submissions', 'seed');
  expect(intake.status).toBe(200);
  const text = await intake.text();
  expect(text).toContain('Approved material');
  expect(text).not.toContain(a.id);
  expect(text).not.toMatch(/CANARY_OWNER_UNAPPROVED|decided_by|scan_score|duplicate_of/);
});

it('keeps unapproved submission text inside the Worker by default', async () => {
  const f = fixture();
  let requests = 0;
  ports.transport.register('submission-scan-fixture', () => ({ async fetch() {
    requests++;
    return Response.json({ verdict: 'clear', score: 0 });
  } }));
  f.env.TRANSPORT = 'submission-scan-fixture';
  f.env.SCANNER_URL = 'https://example.com/scanner';
  expect((await f.request('/api/v1/me/submissions', 'member', 'POST', { note: 'CANARY_OWNER_SCAN' })).status).toBe(200);
  expect(requests).toBe(0);
});
