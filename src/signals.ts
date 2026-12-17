import type { Adapters } from './adapters';
import { exportBoard } from './export';
import { words } from './http';
import { q, setting } from './ports';
import type { Query, Row } from './ports';
import { Reader } from './read';
import { updateDuplicates, updateEntryData, updateHeat, updateRates, watchTriggers } from './signal-queries';
import { insert } from './write';

const day = 86_400_000;
const pageSize = 32;
const lease = 120_000;

async function deliver(ports: Adapters, exporting: boolean, id?: string) {
  const { clock, storage } = ports;
  const now = clock.now().valueOf();
  const pending = await storage.all(q(`SELECT id FROM notifier_queue WHERE delivered_at IS NULL
    AND (lease_until IS NULL OR lease_until <= ?) AND (kind = 'scheduled_export') = ?
    AND (? IS NULL OR id = ?) ORDER BY id LIMIT ?`, now, Number(exporting), id ?? null, id ?? null, exporting || id ? 1 : 4));
  for (const item of pending) {
    const key = String(item.id);
    const claim = clock.id();
    const [row] = await storage.all(q(`UPDATE notifier_queue SET claim_id = ?, lease_until = ? WHERE id = ? AND delivered_at IS NULL
      AND (lease_until IS NULL OR lease_until <= ?) RETURNING id, kind, payload`, claim, now + lease, key, now));
    if (!row) continue;
    try {
      const payload = JSON.parse(String(row.payload)) as Row;
      if (exporting) {
        await ports.exporter.deliver(await exportBoard(storage, payload.tier === 'owner' ? 'owner' : 'public'), key);
      } else {
        await ports.notifier.notify(row.kind === 'intel_digest' ? { id: key, kind: row.kind, ...payload } : { id: key, kind: row.kind, payload });
      }
    } catch {
      await storage.batch([q('UPDATE notifier_queue SET lease_until = NULL, claim_id = NULL WHERE id = ? AND claim_id = ?', key, claim)]);
      continue;
    }
    await storage.batch([q('UPDATE notifier_queue SET delivered_at = ?, lease_until = NULL, claim_id = NULL WHERE id = ? AND claim_id = ?',
      clock.now().toISOString(), key, claim)]);
  }
}

export const deliverRouted = (ports: Adapters, id?: string) => deliver(ports, false, id);

export async function scheduledExport(ports: Adapters) {
  if (setting(ports.env, 'EXPORTER', 'pull') === 'pull') return;
  const date = ports.clock.now();
  const tier = setting(ports.env, 'EXPORT_TIER', 'public') === 'owner' ? 'owner' : 'public';
  if (date.getUTCHours() >= 8) await ports.storage.batch([insert('notifier_queue', {
    id: 'export:' + tier + ':' + date.toISOString().slice(0, 10), kind: 'scheduled_export', payload: JSON.stringify({ tier }),
  }, 'ON CONFLICT DO NOTHING')]);
  await deliver(ports, true);
}

async function queueDigest(ports: Adapters, now: Date) {
  if (now.getUTCHours() < 8) return;
  const { storage } = ports;
  const date = now.toISOString();
  const id = 'digest:' + date.slice(0, 10);
  const [sent] = await storage.all(q('SELECT id FROM notifier_queue WHERE id = ? UNION ALL SELECT key FROM kv WHERE key = ? LIMIT 1', id, id));
  if (sent) return;
  const since = new Date(now.valueOf() - day).toISOString();
  const payload = await new Reader(storage, { tier: 'owner' }).digest(since, date);
  if (payload) await storage.batch([insert('notifier_queue', { id, kind: 'intel_digest', payload: JSON.stringify(payload) }, 'ON CONFLICT DO NOTHING')]);
}

export async function signals(ports: Adapters) {
  const { storage, clock } = ports;
  const now = clock.now();
  const date = now.toISOString();
  const since = new Date(now.valueOf() - 30 * day).toISOString();
  const cursors = await storage.all(q("SELECT key, value FROM kv WHERE key LIKE 'signals:%'"));
  const cursor = new Map(cursors.map(row => [row.key, String(row.value)]));
  const slice = (table: 'entries' | 'sources' | 'source_series' | 'events', columns = 'id') => storage.all(q(
    'SELECT ' + columns + ' FROM ' + table + ' WHERE id > ?' + (table === 'events' ? ' AND occurred_at >= ?' : '') + ' ORDER BY id LIMIT ?',
    cursor.get('signals:' + table) ?? '', ...(table === 'events' ? [since] : []), pageSize));
  const [entries, sources, series, events] = await Promise.all([slice('entries', 'id, name, summary, kind, stage'), slice('sources'), slice('source_series'), slice('events')]);
  const ids = (rows: Row[]) => JSON.stringify(rows.map(row => row.id));
  const queries: Query[] = [];
  if (entries.length) {
    const events = JSON.stringify(Object.fromEntries(entries.map(row => [String(row.id), clock.id()])));
    const terms = entries.flatMap(row => [
      ...[...words(String(row.name).slice(0, 240))].filter(term => term.length <= 48).slice(0, 16).map(term => [row.id, 'name', term]),
      ...[...words([row.name, row.kind, row.summary].join(' ').slice(0, 1500))].filter(term => term.length <= 48).slice(0, 32).map(term => [row.id, 'text', term]),
    ]);
    const keys = ids(entries);
    queries.push(updateHeat(keys, date), ...updateEntryData(keys, date, events), ...updateDuplicates(keys, JSON.stringify(terms)));
  }
  if (sources.length) queries.push(updateRates(ids(sources), 'source'));
  if (series.length) queries.push(updateRates(ids(series), 'series'));
  if (events.length) queries.push(q(`INSERT INTO watch_hits (user_id, event_id)
    SELECT w.user_id, e.id FROM json_each(?) p JOIN events e ON e.id = p.value JOIN watches w ON w.entry_id = e.entry_id
    JOIN json_each(CASE WHEN json_valid(w.triggers) THEN w.triggers ELSE '[]' END) t ON t.value = json_extract(?, '$.' || e.kind)
    WHERE e.user_id IS NULL OR e.user_id = w.user_id ON CONFLICT DO NOTHING`, ids(events), JSON.stringify(watchTriggers)));
  const pages = { entries, sources, source_series: series, events };
  for (const [table, rows] of Object.entries(pages)) {
    const key = 'signals:' + table;
    queries.push(q(`INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE kv.value = ?`,
      key, rows.length === pageSize ? String(rows.at(-1)?.id) : '', cursor.get(key) ?? ''));
  }
  queries.push(q('DELETE FROM rate_limits WHERE bucket < ?', Math.floor(now.valueOf() / 60_000) - 1440));
  await storage.batch(queries);

  if (setting(ports.env, 'EMBEDDER', setting(ports.env, 'EMBEDDER_URL') ? 'http' : 'none') !== 'none') await updateEmbeddings(ports);
  await queueDigest(ports, now);
  await deliverRouted(ports);
}

async function updateEmbeddings(ports: Adapters) {
  const { storage, embedder } = ports;
  const model = setting(ports.env, 'EMBEDDER_MODEL', 'default');
  const key = 'embeddings:' + model;
  const [cursor] = await storage.all(q('SELECT value FROM kv WHERE key = ?', key));
  const after = String(cursor?.value ?? '');
  const pending = await storage.all(q(`SELECT e.id, e.name, e.summary FROM entries e JOIN visible_entries ve ON ve.id = e.id AND ve.tier = 'public'
    WHERE e.id > ? AND NOT EXISTS (SELECT 1 FROM embeddings b WHERE b.entry_id = e.id AND b.model = ?) ORDER BY e.id LIMIT 4`, after, model));
  for (const entry of pending) {
    const name = String(entry.name);
    const summary = String(entry.summary);
    const vector = await embedder.embed(name + '\n' + summary);
    if (vector) await storage.batch([q(`INSERT INTO embeddings (entry_id, model, vector)
      SELECT e.id, ?, ? FROM entries e JOIN visible_entries ve ON ve.id = e.id AND ve.tier = 'public'
      WHERE e.id = ? AND e.name = ? AND e.summary = ? ON CONFLICT(entry_id, model) DO NOTHING`,
    model, new TextEncoder().encode(JSON.stringify(vector)).buffer, String(entry.id), name, summary)]);
  }
  await storage.batch([q('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE kv.value = ?',
    key, pending.length === 4 ? String(pending.at(-1)?.id) : '', after)]);
}
