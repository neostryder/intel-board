import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { describe, expect, it } from 'vitest';
import { adapters, ports } from '../src/adapters';
import { base64url, d1Storage, fixedClock, hmac, q, systemClock } from '../src/ports';
import type { D1 } from '../src/ports';
import { fixture } from './fixture';
import { migrations, sqlite } from './sqlite';
import { signals } from '../src/signals';
import { vocab } from '../src/vocab';

describe('adapter contracts', () => {
  it('applies new migrations after a seeded previous database and matches the controlled vocabulary', async () => {
    const previous = migrations.filter(name => name < '0004');
    const { db, storage } = sqlite(previous);
    db.exec(readFileSync(new URL('../seed/sample.sql', import.meta.url), 'utf8'));
    db.exec(`INSERT INTO entry_fields_private (entry_id,field,value) VALUES
      ('00000000000000000000000001','docket-link','Sample older reference'),
      ('00000000000000000000000001','tracker-link','Sample newer reference');`);
    for (const name of migrations.slice(previous.length)) db.exec(readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8'));
    expect(await storage.all(q('PRAGMA foreign_key_check'))).toEqual([]);
    const terms = await storage.all(q('SELECT domain, value FROM controlled_terms ORDER BY domain, value'));
    const expected = Object.entries(vocab).sort(([a], [b]) => a < b ? -1 : 1).flatMap(([domain, values]) => [...values].sort().map(value => ({ domain, value })));
    expect(terms).toEqual(expected);
    expect(await storage.all(q('SELECT count(*) AS total FROM assessment_scores WHERE criterion_name IS NULL OR criterion_weight IS NULL'))).toEqual([{ total: 0 }]);
    expect(await storage.all(q("SELECT field, value FROM entry_fields_private WHERE field LIKE '%-link'")))
      .toEqual([{ field: 'tracker-link', value: 'Sample newer reference\nSample older reference' }]);
    db.close();
  });
  it('runs transactions against real local D1 with foreign keys', async () => {
    const instance = new Miniflare({
      workers: [{
        config: { name: 'fixture', compatibilityDate: '2026-12-17', env: { DB: { type: 'd1', id: 'fixture' } } },
        legacy: { serviceWorkerScript: 'addEventListener("fetch", event => event.respondWith(new Response("ready")));' },
        dev: { unsafeRegisterWorker: false },
      }],
    });
    try {
      const db = await instance.getD1Database('DB');
      for (const name of migrations) {
        const sql = readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8');
        const statements = sql.match(/\s*(?:CREATE TRIGGER [\s\S]*?\nEND;|[^;]+;)/g) ?? [];
        for (const statement of statements) await db.prepare(statement.trim()).run();
      }
      const storage = d1Storage(db as unknown as D1);
      expect(await storage.all(q('SELECT exp(-1) AS decay'))).toEqual([{ decay: Math.exp(-1) }]);
      await storage.batch([q('INSERT INTO kv (key,value) VALUES (?,?)', 'check', 'sample')]);
      expect(await storage.all(q('SELECT value FROM kv WHERE key = ?', 'check'))).toEqual([{ value: 'sample' }]);
      await expect(storage.batch([q('INSERT INTO kv (key,value) VALUES (?,?)', 'rollback', 'sample'), q('INSERT INTO entry_tags (entry_id,tag) VALUES (?,?)', 'missing', 'test')])).rejects.toThrow();
      expect(await storage.all(q('SELECT * FROM kv WHERE key = ?', 'rollback'))).toEqual([]);
      const entry = '00000000000000000000000001';
      const source = '00000000000000000000000002';
      const sighting = '00000000000000000000000003';
      const date = '2026-12-01';
      await storage.batch([
        q("INSERT INTO entries (id, slug, name, kind, visibility, created_at, updated_at, recheck_after) VALUES (?, 'sample', 'Sample', 'tool', 'public', ?, ?, ?)", entry, date, date, date),
        q("INSERT INTO sources (id, kind, title, visibility) VALUES (?, 'article', 'Sample', 'public')", source),
        q("INSERT INTO sightings (id, source_id, entry_id, seen_at, visibility) VALUES (?, ?, ?, ?, 'public')", sighting, source, entry, date),
      ]);
      await signals(adapters({ DB: db as unknown as D1, LOCAL_DEV: 'true', CLOCK: 'fixed', FIXED_TIME: '2026-12-17T12:00:00Z' }));
      expect(Number((await storage.all(q('SELECT heat_public FROM entry_signals WHERE entry_id = ?', entry)))[0].heat_public)).toBeGreaterThan(0);
      expect(await storage.all(q("SELECT id FROM events WHERE kind = 'recheck_due'"))).toHaveLength(1);

      await db.prepare(`WITH RECURSIVE seq(n) AS (VALUES(10) UNION ALL SELECT n+1 FROM seq WHERE n < 3010)
        INSERT INTO entries (id, slug, name, kind, visibility, stage, created_at, updated_at)
        SELECT printf('%026d',n), 'board-' || n, 'Sample board ' || n, 'tool',
          CASE WHEN n % 3 = 0 THEN 'owner' ELSE 'public' END,
          CASE WHEN n % 3 = 0 THEN 'candidate' ELSE 'tracked' END, '2026-12-01', '2026-12-01' FROM seq`).run();
      await db.prepare(`INSERT INTO entry_tags (entry_id,tag) SELECT id,'sample' FROM entries WHERE id <> ?`).bind(entry).run();
      await db.prepare(`INSERT INTO sightings (id,source_id,entry_id,seen_at,visibility)
        SELECT id,?,id,'2026-12-01','public' FROM entries WHERE id BETWEEN '00000000000000000000000010' AND '00000000000000000000000069'`).bind(source).run();
      const f = fixture();
      const calls = { statements: 0, rows: 0 };
      ports.storage.register('measured-d1', () => ({
        async all<T extends Record<string, unknown>>(query: ReturnType<typeof q>) {
          const result = await db.prepare(query.sql).bind(...query.values).all<T>();
          calls.statements++;
          calls.rows += result.meta.rows_read;
          return result.results;
        },
        batch: storage.batch,
      }));
      f.env.STORAGE = 'measured-d1';
      await f.request('/api/v1/vocab');
      for (const [path, caller, rowBudget] of [
        ['/api/v1/entries/' + entry, 'guest', 60], ['/api/v1/entries?limit=10', 'guest', 2600],
        ['/api/v1/search?q=sample&limit=10', 'guest', 5000], ['/api/v1/sources/' + source, 'guest', 220],
        ['/api/v1/changes?limit=10', 'guest', 20], ['/api/v1/owner/candidates?limit=10', 'owner', 1500],
        ['/api/v1/me/notes', 'member', 8], ['/og/sample.svg', 'bot', 4],
      ] as const) {
        calls.statements = calls.rows = 0;
        const response = await f.request(path, caller);
        expect(response.status, path).toBe(200);
        expect(calls.statements, path).toBeLessThanOrEqual(50);
        expect(calls.rows, path).toBeLessThanOrEqual(rowBudget);
        if (path === '/api/v1/sources/' + source) {
          expect(await response.json()).toMatchObject({ sightings: expect.arrayContaining([expect.objectContaining({
            entry_id: entry, entry_slug: 'sample', entry_name: 'Sample',
          })]) });
        }
      }
    } finally { await instance.dispose(); }
  }, 30_000);

  it('supports HTTP and local adapters with bounded, validated payloads', async () => {
    const f = fixture();
    const calls: { url: string; init?: RequestInit }[] = [];
    ports.transport.register('fixture', () => ({
      async fetch(url, init) {
        calls.push({ url, init });
        if (url.endsWith('/scan')) return Response.json({ verdict: 'clear', score: .9 });
        if (url.endsWith('/embed')) return Response.json({ vector: [1, 0, .2] });
        if (url.endsWith('/siteverify')) return Response.json({ success: true, hostname: 'localhost' });
        return Response.json({ ok: true });
      },
    }));
    Object.assign(f.env, {
      TRANSPORT: 'fixture', HUMAN_CHECK: 'turnstile', TURNSTILE_SECRET: 'local-fixture-key',
      SCANNER: 'http', SCANNER_PREAPPROVAL_POLICY: 'non-model', SCANNER_URL: 'https://example.com/scan', EMBEDDER_URL: 'https://example.com/embed',
      NOTIFY_WEBHOOK_URL: 'https://example.com/notify', NOTIFY_WEBHOOK_SECRET: 'local-fixture-signing-key',
      EXPORTER: 'webhook', EXPORT_WEBHOOK_URL: 'https://example.com/export',
    });
    const port = adapters(f.env);
    expect(await port.human.verify('sample', 'localhost')).toBe(true);
    expect(await port.scanner.scan('sample')).toEqual({ verdict: 'flagged', score: .9 });
    expect(await port.embedder.embed('sample')).toEqual([1, 0, .2]);
    const payload = { kind: 'sample' };
    await port.notifier.notify(payload);
    await port.exporter.deliver(payload);
    expect(calls.map(call => new URL(call.url).pathname)).toEqual(['/turnstile/v0/siteverify', '/scan', '/embed', '/notify', '/export']);
    expect(new Headers(calls[3].init?.headers).get('X-Intel-Signature')).toBe(await hmac('local-fixture-signing-key', JSON.stringify(payload)));
    expect(calls[3].init?.redirect).toBe('manual');
    expect(await port.rate.consume('sample', 1000, 1)).toBe(true);
    expect(await port.rate.consume('sample', 1000, 1)).toBe(false);
  });

  it('provides local default adapters and stable clock fixtures', async () => {
    const f = fixture();
    const port = adapters(f.env);
    expect(await port.human.verify('', '')).toBe(true);
    expect(await port.embedder.embed('sample')).toBeNull();
    expect(await port.scanner.scan('sample')).toEqual({ verdict: 'clear', score: 0 });
    expect(await port.notifier.notify({})).toBeUndefined();
    expect(await port.exporter.deliver({})).toBeUndefined();
    const tasks: Promise<unknown>[] = [];
    ports.schedule.select('worker', { waitUntil: task => tasks.push(task) }).enqueue(Promise.resolve('scheduled'));
    expect(await Promise.all(tasks)).toEqual(['scheduled']);
    expect(await port.identity.authenticate(new Request('http://localhost', { headers: { 'X-Intel-Dev-Service': 'seed' } }))).toMatchObject({ role: 'ingest' });
    const fixed = fixedClock(new Date('2026-01-01'));
    expect(fixed.id() < fixed.id()).toBe(true);
    expect(systemClock.id()).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
    expect(base64url(new Uint8Array([255, 239]))).toBe('_-8');
  });
});
