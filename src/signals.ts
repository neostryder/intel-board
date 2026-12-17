import type { Adapters } from './adapters';
import { exportBoard } from './export';
import { similarity, words } from './http';
import { q, setting } from './ports';
import type { Row, Tier } from './ports';
import { Reader } from './read';
import { searchable } from './reads';
import { insert, upsert } from './write';

const tiers: Tier[] = ['public', 'signed_in', 'owner'];
const day = 86_400_000;
const triggers: Record<string, string> = {
  status_changed: 'status', ring_changed: 'ring', version_changed: 'version',
  rank_changed: 'rank', new_sighting: 'new_source', recheck_due: 'recheck', superseded: 'status',
};
const records = (value: unknown) => value as Row[];
const rate = (ids: Set<unknown>, entries: Map<unknown, Row>) => ids.size ?
  [...ids].filter(id => ['adopt', 'trial'].includes(String(entries.get(id)?.ring))).length / ids.size : null;

export async function deliverRouted(ports: Adapters, id?: string) {
  const pending = await ports.storage.all(id
    ? q('SELECT id, kind, payload FROM notifier_queue WHERE id = ? AND delivered_at IS NULL', id)
    : q('SELECT id, kind, payload FROM notifier_queue WHERE delivered_at IS NULL ORDER BY id LIMIT 100'));
  for (const row of pending) {
    try {
      await ports.notifier.notify({ id: row.id, kind: row.kind, payload: JSON.parse(String(row.payload)) });
      await ports.storage.batch([q('UPDATE notifier_queue SET delivered_at = ? WHERE id = ?', ports.clock.now().toISOString(), String(row.id))]);
    } catch { /* Scheduled delivery retries pending records. */ }
  }
}

export async function signals(ports: Adapters) {
  const { storage, clock, embedder } = ports;
  const now = clock.now();
  const date = now.toISOString();
  const [publicBoard, memberBoard, ownerBoard] = await Promise.all(tiers.map(tier => new Reader(storage, { tier }).board()));
  const boards = { public: publicBoard, signed_in: memberBoard, owner: ownerBoard };
  const entries = Object.fromEntries(tiers.map(tier => [tier, new Map(boards[tier].entries.map(row => [row.id, row]))])) as Record<Tier, Map<unknown, Row>>;
  const allSources = await storage.all(q('SELECT id, series_id, reliability, public_stub FROM sources'));
  const reliability = new Map<unknown, Record<Tier, number | null>>();
  const series = new Map<unknown, Record<Tier, number | null>>();
  for (const tier of tiers) {
    const bySeries = new Map<unknown, Set<unknown>>();
    for (const source of boards[tier].sources) {
      const hits = new Set(records(source.sightings).map(row => row.entry_id));
      const combined = reliability.get(source.id) ?? { public: null, signed_in: null, owner: null };
      combined[tier] = rate(hits, entries[tier]);
      reliability.set(source.id, combined);
      const key = (source.series as Row | null)?.id;
      if (key) {
        const members = bySeries.get(key) ?? new Set();
        for (const id of hits) members.add(id);
        bySeries.set(key, members);
      }
    }
    for (const [key, hits] of bySeries) {
      const combined = series.get(key) ?? { public: null, signed_in: null, owner: null };
      combined[tier] = rate(hits, entries[tier]);
      series.set(key, combined);
    }
  }
  const sources = new Map(allSources.map(row => [row.id, row]));
  for (const [table, calculated] of [['source_signals', reliability], ['series_signals', series]] as const) {
    for (const [id, scores] of calculated) {
      const key = table === 'source_signals' ? 'source_id' : 'series_id';
      await storage.batch([upsert(table, { [key]: String(id), hit_public: scores.public, hit_signed_in: scores.signed_in, hit_owner: scores.owner }, [key])]);
    }
  }
  const model = setting(ports.env, 'EMBEDDER_MODEL', 'default');
  const currentEmbeddings = new Map((await storage.all(q('SELECT entry_id, vector FROM embeddings WHERE model = ?', model))).map(row => [row.entry_id, row.vector]));
  for (const row of ownerBoard.entries) {
    const id = String(row.id);
    const heat = (tier: Tier) => {
      const entry = entries[tier].get(id);
      const sightings = entry ? records(entry.sightings) : [];
      const independent = new Map<unknown, number>();
      for (const sighting of sightings) {
        const source = sources.get(sighting.source_id);
        const weight = reliability.get(sighting.source_id)?.[tier] ?? .5;
        const age = Math.max(0, now.valueOf() - Date.parse(String(sighting.seen_at))) / day;
        const score = Math.exp(-age / 30) * (.25 + .75 * weight);
        const projected = boards[tier].sources.find(item => item.id === sighting.source_id);
        const group = (projected?.series as Row | null)?.id ?? source?.id ?? sighting.source_id;
        independent.set(group, Math.max(independent.get(group) ?? 0, score));
      }
      return [...independent.values()].reduce((sum, value) => sum + value, 0);
    };
    const due = row.stage === 'tracked' && row.recheck_after && String(row.recheck_after) <= date &&
      (!row.last_checked || String(row.last_checked) < String(row.recheck_after));
    const queries = [upsert('entry_signals', {
      entry_id: id, heat_public: heat('public'), heat_signed_in: heat('signed_in'), heat_owner: heat('owner'),
      stale: due && row.maturity === 'stable' ? 1 : 0,
    }, ['entry_id'])];
    if (due) queries.push(q(`INSERT INTO events (id, kind, entry_id, occurred_at, visibility, detail)
      SELECT ?, 'recheck_due', ?, ?, ?, ? WHERE NOT EXISTS
      (SELECT 1 FROM events WHERE kind = 'recheck_due' AND entry_id = ? AND detail = ?)`,
      clock.id(), id, date, String(row.visibility), String(row.recheck_after), id, String(row.recheck_after)));
    const facts = records(row.facts);
    queries.push(q('DELETE FROM contradictions WHERE entry_id = ?', id));
    for (const [index, a] of facts.entries()) {
      for (const b of facts.slice(index + 1)) {
        if (a.key === b.key && a.source_id && b.source_id && a.source_id !== b.source_id &&
            String(a.verified_value ?? a.value).trim().toLowerCase() !== String(b.verified_value ?? b.value).trim().toLowerCase()) {
          queries.push(insert('contradictions', { entry_id: id, fact_key: String(a.key), fact_a: String(a.id), fact_b: String(b.id) }));
        }
      }
    }
    const publicEntry = entries.public.get(id);
    if (publicEntry) {
      const text = String(publicEntry.name) + '\n' + String(publicEntry.summary);
      if (!currentEmbeddings.has(id)) {
        const vector = await embedder.embed(text);
        if (vector) queries.push(upsert('embeddings', { entry_id: id, model, vector: new TextEncoder().encode(JSON.stringify(vector)).buffer }, ['entry_id', 'model']));
      }
      queries.push(q('DELETE FROM entry_fts WHERE entry_id = ?', id), insert('entry_fts', {
        entry_id: id, name: String(publicEntry.name), summary: String(publicEntry.summary),
        tags: (publicEntry.tags as string[]).join(' '), facts: records(publicEntry.facts).map(item => String(item.key) + ' ' + String(item.value)).join(' '),
        source_titles: records(publicEntry.sightings).map(item => String(item.source_title)).join(' '),
      }));
    } else {
      queries.push(q('DELETE FROM embeddings WHERE entry_id = ?', id), q('DELETE FROM entry_fts WHERE entry_id = ?', id));
    }
    await storage.batch(queries);
  }

  const candidates = ownerBoard.entries.map(row => ({ row, terms: words(searchable(row).slice(0, 1500)) }));
  for (const current of candidates.filter(item => item.row.stage === 'candidate')) {
    const best = candidates.filter(item => item.row.id !== current.row.id).map(item => ({
      id: item.row.id, score: Math.max(similarity(current.terms, item.terms), similarity(words(current.row.name), words(item.row.name))),
    })).filter(item => item.score >= .5).sort((a, b) => b.score - a.score).slice(0, 5);
    await storage.batch([q('DELETE FROM duplicate_suggestions WHERE entry_id = ?', String(current.row.id)), ...best.map(item => insert('duplicate_suggestions', {
      entry_id: String(current.row.id), other_id: String(item.id), score: item.score,
    }))]);
  }

  const events = await storage.all(q('SELECT * FROM events WHERE occurred_at >= ?', new Date(now.valueOf() - 30 * day).toISOString()));
  const watches = await storage.all(q('SELECT * FROM watches'));
  for (const watch of watches) {
    const interested = JSON.parse(String(watch.triggers)) as string[];
    const matched = events.filter(event => (event.entry_id === watch.entry_id) && interested.includes(triggers[String(event.kind)]));
    await storage.batch(matched.map(event => insert('watch_hits', { user_id: String(watch.user_id), event_id: String(event.id) }, 'ON CONFLICT DO NOTHING')));
  }

  await deliverRouted(ports);
  await storage.batch([q('DELETE FROM rate_limits WHERE bucket < ?', Math.floor(now.valueOf() / 60_000) - 1440)]);
  const digestKey = 'digest:' + date.slice(0, 10);
  const newAfter = new Date(now.valueOf() - day).toISOString();
  const [sent] = await storage.all(q('SELECT key FROM kv WHERE key = ?', digestKey));
  if (!sent) {
    const headlines = ownerBoard.entries.filter(row => row.stage === 'candidate' && String(row.first_seen ?? row.created_at) >= newAfter)
      .map(row => ({ id: row.id, slug: row.slug, name: row.name, summary: row.summary }));
    const due = ownerBoard.entries.filter(row => row.recheck_after && String(row.recheck_after) <= date && (!row.last_checked || String(row.last_checked) < String(row.recheck_after)))
      .map(row => ({ id: row.id, slug: row.slug, name: row.name, recheck_after: row.recheck_after }));
    const hits = events.filter(row => String(row.occurred_at) >= newAfter && ['rank_changed', 'ring_changed', 'status_changed', 'superseded'].includes(String(row.kind)));
    if (headlines.length || due.length || hits.length) {
      await ports.notifier.notify({ id: digestKey, kind: 'intel_digest', candidates: headlines, due, changes: hits.length });
      await storage.batch([insert('kv', { key: digestKey, value: date }, 'ON CONFLICT DO NOTHING')]);
    }
  }
  if (setting(ports.env, 'EXPORTER', 'pull') !== 'pull') {
    const exportTier = setting(ports.env, 'EXPORT_TIER', 'public') === 'owner' ? 'owner' : 'public';
    await ports.exporter.deliver(await exportBoard(storage, exportTier));
  }
}
