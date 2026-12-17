import { expect, it } from 'vitest';
import { ports } from '../src/adapters';
import { context } from '../src/gate';
import { deliverRouted, scheduledExport, signals } from '../src/signals';
import { fixture, id } from './fixture';

it('invalidates entry and source signals as soon as their evidence becomes restricted', async () => {
  const f = fixture();
  await signals(context(f.env));
  expect(Number((await f.get('/api/v1/entries/amber-loom')).heat)).toBeGreaterThan(0);
  const changed = await f.request('/api/v1/owner/sources/' + id(102), 'owner', 'PATCH', { visibility: 'owner' });
  expect(changed.status).toBe(200);
  const entry = await f.get('/api/v1/entries/amber-loom');
  expect((entry.sightings as unknown[]).some(row => (row as { source_id: string }).source_id === id(102))).toBe(false);
  expect(entry.heat).toBeNull();
  await signals(context(f.env));
  expect(Number((await f.get('/api/v1/entries/amber-loom')).heat)).toBeLessThan(Number((await f.get('/api/v1/entries/amber-loom', 'owner')).heat));
});

it('resumes large sweeps without exceeding the Free query budget', async () => {
  const f = fixture();
  f.db.exec(`WITH RECURSIVE seq(num) AS (VALUES(20000) UNION ALL SELECT num+1 FROM seq WHERE num<21049)
    INSERT INTO entries(id,slug,name,kind,stage,created_at,updated_at)
    SELECT printf('%026d',num), 'sweep-' || num, 'Sample candidate ' || num, 'tool', 'candidate', '2026-12-17', '2026-12-17' FROM seq`);
  const all = f.storage.all;
  let statements = 0;
  f.storage.all = async query => { statements++; return all(query); };
  for (let tick = 0; tick < 35; tick++) {
    statements = 0;
    await signals(context(f.env));
    expect(statements).toBeLessThanOrEqual(50);
  }
  const [count] = await f.storage.all(f.q('SELECT count(*) AS total FROM entry_signals'));
  expect(count.total).toBe(1066);
});

it('claims notification delivery once across overlapping workers and retries the same key', async () => {
  const f = fixture();
  const hits: unknown[] = [];
  let entered!: () => void;
  let resume!: () => void;
  const start = new Promise<void>(resolve => { entered = resolve; });
  const release = new Promise<void>(resolve => { resume = resolve; });
  ports.notifier.register('claim-fixture', () => ({ async notify(event) {
    hits.push(event.id);
    if (hits.length === 1) {
      entered();
      await release;
      throw new Error('Transport unavailable');
    }
  } }));
  f.env.NOTIFIER = 'claim-fixture';
  f.db.prepare("INSERT INTO notifier_queue (id,kind,payload) VALUES ('claim','proposal_routed','{}')").run();
  const scoped = context(f.env);
  const first = deliverRouted(scoped, 'claim');
  await start;
  await deliverRouted(scoped);
  resume();
  await first;
  expect(hits).toEqual(['claim']);
  await deliverRouted(scoped);
  expect(hits).toEqual(['claim', 'claim']);
  expect(await f.storage.all(f.q("SELECT id FROM notifier_queue WHERE id = 'claim' AND delivered_at IS NOT NULL"))).toHaveLength(1);
});

it('shows matching watch activity before cron runs', async () => {
  const f = fixture();
  const entry = id(1);
  expect((await f.request('/api/v1/me/watches/' + entry, 'member', 'PUT', { triggers: ['ring'] })).status).toBe(200);
  expect((await f.request('/api/v1/owner/entries/' + entry, 'owner', 'PATCH', { ring: 'hold' })).status).toBe(200);
  expect(await f.get('/api/v1/changes?since=2026-12-17&watch=true', 'member')).toMatchObject({ items: [expect.objectContaining({ entry_id: entry, kind: 'ring_changed' })] });
  expect(await f.get('/api/v1/changes?since=2026-12-17&watch=true', 'other')).toMatchObject({ items: [] });
});

it('retries an export with the same key after delivery succeeds but acknowledgment fails', async () => {
  const f = fixture();
  const sent: unknown[] = [];
  ports.exporter.register('scheduled-fixture', () => ({ async deliver(snapshot, key) {
    expect(snapshot.tier).toBe('public');
    expect(snapshot).not.toHaveProperty('workflow');
    sent.push(key);
  } }));
  f.env.EXPORTER = 'scheduled-fixture';
  const batch = f.storage.batch;
  f.storage.batch = async statements => {
    if (statements.some(statement => statement.sql.startsWith('UPDATE notifier_queue SET delivered_at'))) throw new Error('Storage unavailable');
    await batch(statements);
  };
  await expect(scheduledExport(context(f.env))).rejects.toThrow('Storage unavailable');
  f.storage.batch = batch;
  await scheduledExport(context(f.env));
  expect(sent).toEqual(['export:public:2026-12-17']);
  await scheduledExport(context({ ...f.env, FIXED_TIME: '2026-12-17T13:00:00Z' }));
  expect(sent).toEqual(['export:public:2026-12-17', 'export:public:2026-12-17']);
});
