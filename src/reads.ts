import type { RequestScope } from './gate';
import { cosine, page, reject, requireItem, similarity, words } from './http';
import { q, setting } from './ports';
import type { Row } from './ports';
import { Reader } from './read';
import { quadrants, vocab } from './vocab';

export type Board = Awaited<ReturnType<Reader['board']>>;
const filters: Record<string, string> = { kind: 'kind', ring: 'ring', status: 'house_status', hosting: 'hosting',
  license: 'license_class', maturity: 'maturity', cost: 'cost_class', vendor: 'vendor', modality: 'modality', size: 'size_label', stage: 'stage' };
const rows = (value: unknown) => value as Row[];
export function searchable(row: Row) {
  return [
    row.name, row.summary, row.body_md, row.vendor, row.kind, row.ring, row.maturity, row.license_class, row.modality,
    ...(row.tags as string[]), ...rows(row.facts).flatMap(fact => [fact.key, fact.value, fact.unit, fact.claimed_value, fact.verified_value]),
    ...rows(row.sightings).flatMap(sighting => [sighting.source_title, sighting.paraphrase]),
    ...rows(row.standings).map(standing => standing.arena),
  ].filter(Boolean).join(' ').normalize('NFKC').toLowerCase();
}
const searchTerms = (value: string | null) => (value ?? '').split(',').map(term => term.trim().normalize('NFKC').toLowerCase()).filter(Boolean).slice(0, 20);
const textFor = (row: Row) => [row.name, row.title, row.description, row.summary, row.channel_or_author].filter(Boolean).join(' ');
const find = (rows: Row[], id: string) => requireItem(rows.find(row => row.slug === id || row.id === id));

export function quadrant(scope: RequestScope, kind: string) {
  const input = setting(scope.ports.env, 'KIND_QUADRANTS');
  try {
    const candidate = input ? (JSON.parse(input) as Record<string, string>)[kind] : '';
    if (['Models', 'Tools', 'Techniques', 'Concepts'].includes(candidate)) return candidate;
  } catch { /* The default handles an invalid override. */ }
  return quadrants[kind] ?? 'Concepts';
}

export function filterEntries(scope: RequestScope, entries: Row[], semantic = false) {
  const params = scope.url.searchParams;
  const includes = searchTerms(params.get('include_terms'));
  const excludes = searchTerms(params.get('exclude_terms'));
  const query = (params.get('q') ?? '').normalize('NFKC').trim().toLowerCase().slice(0, 160);
  const tags = params.getAll('tag');
  const arena = params.get('arena');
  const kindGroup = params.get('quadrant');
  const today = scope.ports.clock.now().toISOString();
  const result = entries.filter(row => {
    if (row.kind === 'release' || (params.get('stage') === null && row.stage !== 'tracked')) return false;
    if (Object.entries(filters).some(([param, column]) => params.has(param) && !params.getAll(param).flatMap(v => v.split(',')).includes(String(row[column])))) return false;
    if (tags.some(tag => !(row.tags as string[]).includes(tag))) return false;
    if (arena && !rows(row.standings).some(item => item.slug === arena)) return false;
    if (kindGroup && quadrant(scope, String(row.kind)) !== kindGroup) return false;
    if (params.get('due') === 'true' && (!row.recheck_after || String(row.recheck_after) > today)) return false;
    if (params.has('memory_max') && (row.memory_gb == null || Number(row.memory_gb) > Number(params.get('memory_max')))) return false;
    const text = searchable(row);
    return includes.every(term => text.includes(term)) && excludes.every(term => !text.includes(term)) && (semantic || !query || query.split(/\s+/).every(term => text.includes(term)));
  });
  const sort = params.get('sort') ?? 'name';
  const column = sort.replace(/^-/, '');
  const direction = sort.startsWith('-') ? -1 : 1;
  const selected = ['name', 'updated_at', 'first_seen', 'kind', 'ring', 'house_status', 'heat', 'vendor', 'maturity', 'hosting', 'license_class', 'cost_class', 'size_label', 'modality'].includes(column) ? column : 'name';
  return result.sort((a, b) => direction * (selected === 'heat' ? Number(a.heat) - Number(b.heat) : String(a[selected] ?? '').localeCompare(String(b[selected] ?? ''), 'en')) || String(a.id).localeCompare(String(b.id)));
}

export async function publicRead(scope: RequestScope, reader: Reader, path: string[]) {
  const { url, ports, principal } = scope;
  const [resource, key] = path;
  if (resource === 'vocab' && !key) return { ...vocab, quadrants: Object.fromEntries(vocab.kind.map(kind => [kind, quadrant(scope, kind)])) };
  if (resource === 'reports') {
    const reports = await reader.reports();
    return key ? find(reports, key) : page(reports, url);
  }
  const board = await reader.board();
  switch (resource) {
    case 'entries': {
      if (key) {
        const entry = find(board.entries, key);
        if (principal.tier !== 'owner') return entry;
        const groups = await Promise.all(['dispositions', 'leverage', 'entry_needs', 'proposals', 'tricks', 'measurements', 'fit_assessments', 'unlocks'].map(async name => [
          name, (await reader.workflow(name as 'dispositions')).filter(row => row.entry_id === entry.id || row.technique_id === entry.id),
        ]));
        const details = Object.fromEntries(groups) as Record<string, Row[]>;
        const [needs, refs, hosts] = await Promise.all([
          reader.workflow('needs'), reader.workflow('external_refs'), details.measurements.length ? reader.workflow('host_profiles') : [],
        ]);
        const proposals = new Set(details.proposals.map(row => row.id));
        return { ...entry, ...details,
          needs: needs.filter(need => details.entry_needs.some(link => link.need_id === need.id)),
          external_refs: refs.filter(row => row.entry_id === entry.id || proposals.has(row.proposal_id)),
          measurements: details.measurements.map(row => ({ ...row, host_label: hosts.find(host => host.id === row.host_profile_id)?.label })),
          unlocks: details.unlocks.flatMap(row => {
            const model = board.entries.find(item => item.id === row.model_id);
            return model ? [{ ...row, model: { slug: model.slug, name: model.name } }] : [];
          }),
        };
      }
      const result = page(filterEntries(scope, board.entries), url);
      const fields = url.searchParams.get('fields')?.split(',').filter(Boolean);
      if (fields) result.items = result.items.map(row => Object.fromEntries(Object.entries(row).filter(([field]) => field === 'id' || fields.includes(field))));
      return result;
    }
    case 'radar': {
      const entries = filterEntries(scope, board.entries).map(row => ({
        id: row.id, slug: row.slug, name: row.name, kind: row.kind, ring: row.ring, summary: row.summary,
        quadrant: quadrant(scope, String(row.kind)), heat: row.heat,
      }));
      const rings = Object.fromEntries(vocab.ring.map(ring => [ring, entries.filter(row => row.ring === ring).length]));
      const counts = Object.fromEntries(['Models', 'Tools', 'Techniques', 'Concepts'].map(group => [group, entries.filter(row => row.quadrant === group).length]));
      return { entries, rings, quadrants: counts };
    }
    case 'sources': {
      if (key) {
        const source = find(board.sources, key);
        const ids = new Set(rows(source.sightings).map(row => row.entry_id));
        return { ...source, mentioned_entries: board.entries.filter(row => ids.has(row.id)).map(row => ({
          slug: row.slug, name: row.name, summary: row.summary, ring: row.ring,
        })) };
      }
      const kind = url.searchParams.get('kind');
      const kinds = Object.fromEntries(Object.entries(Object.groupBy(board.sources, row => String(row.kind))).map(([name, rows]) => [name, rows?.length ?? 0]));
      return { ...page(board.sources.filter(row => !kind || row.kind === kind), url), kinds };
    }
    case 'sightings': return key ? find(board.sightings, key) : page(board.sightings.filter(row => !url.searchParams.has('entry') || row.entry_id === url.searchParams.get('entry')), url);
    case 'arenas': return key ? find(board.arenas, key) : page(board.arenas, url);
    case 'compare': {
      const ids = [...new Set(url.searchParams.getAll('entries').flatMap(item => item.split(',')).filter(Boolean))];
      if (ids.length < 2 || ids.length > 4) reject(422, 'Compare requires two to four entries');
      const entries = ids.map(id => find(board.entries, id));
      return { entries, fact_keys: [...new Set(entries.flatMap(entry => rows(entry.facts).map(fact => fact.key)))],
        criteria: [...new Set(entries.flatMap(entry => rows(entry.standings).flatMap(standing => rows(standing.scores).map(score => score.criterion))))] };
    }
    case 'search': {
      const text = (url.searchParams.get('q') ?? '').trim().slice(0, 160);
      const query = words(text);
      const vector = text ? await ports.embedder.embed(text) : null;
      const entries = filterEntries(scope, board.entries, Boolean(vector));
      const tokens = [...query].slice(0, 12);
      const indexed = tokens.length ? await ports.storage.all(q('SELECT entry_id FROM entry_fts WHERE entry_fts MATCH ? ORDER BY rank LIMIT 100',
        tokens.map(token => '"' + token + '"').join(' AND '))) : [];
      const indexedIds = new Set(indexed.map(row => row.entry_id));
      const vectors = vector ? await ports.storage.all(q('SELECT entry_id, vector FROM embeddings WHERE model = ?', setting(ports.env, 'EMBEDDER_MODEL', 'default'))) : [];
      const byId = new Map(vectors.map(row => [row.entry_id, row.vector]));
      const ranked = entries.map(entry => {
        const saved = byId.get(entry.id);
        // The index contains public text. Private search uses the caller's lexical view.
        const score = vector && saved && entry.visibility === 'public' ? cosine(vector, JSON.parse(new TextDecoder().decode(saved as ArrayBuffer)) as number[]) : 0;
        const lexical = text && text.toLowerCase().split(/\s+/).every(word => searchable(entry).includes(word)) ? 1 : 0;
        return { entry, score: Math.max(score, lexical) + similarity(query, words(entry.name)) + (lexical && indexedIds.has(entry.id) ? .1 : 0) };
      }).filter(row => !text || row.score > 0.25).sort((a, b) => b.score - a.score).map(row => row.entry);
      const match = (row: Row) => !text || text.toLowerCase().split(/\s+/).every(word => textFor(row).toLowerCase().includes(word));
      return { ...page(ranked, url), arenas: board.arenas.filter(match).slice(0, 10), sources: board.sources.filter(match).slice(0, 10), mode: vector ? 'hybrid' : 'lexical' };
    }
    case 'feed':
    case 'changes': {
      const account = principal.user && !url.searchParams.has('since') ? await reader.account() : null;
      const since = url.searchParams.get('since') ?? (url.searchParams.get('visit') === 'true' ? String(account?.last_visit ?? '') : '');
      let items = board.events.filter(row => String(row.occurred_at) > since);
      if (principal.user && url.searchParams.get('watch') === 'true') {
        const hits = await ports.storage.all(q('SELECT event_id FROM watch_hits WHERE user_id = ?', principal.user));
        const ids = new Set(hits.map(row => row.event_id));
        items = items.filter(row => ids.has(row.id));
      }
      if (url.searchParams.get('activity') === 'true') items = items.filter(row => !/^(write_|submission_)/.test(String(row.kind)));
      const result = page(items.sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at)) || String(b.id).localeCompare(String(a.id))), url);
      const entries = new Map(board.entries.map(row => [row.id, row]));
      const arenas = new Map(board.arenas.map(row => [row.id, row]));
      return { ...result, items: result.items.map(row => {
        const entry = entries.get(row.entry_id);
        const arena = arenas.get(row.arena_id);
        return { ...row, ...(entry ? { entry: { slug: entry.slug, name: entry.name, ring: entry.ring } } : {}),
          ...(arena ? { arena: { slug: arena.slug, name: arena.name } } : {}) };
      }) };
    }
    case 'stats': return { entries: board.entries.filter(row => row.stage === 'tracked' && row.kind !== 'release').length, sources: board.sources.length, arenas: board.arenas.length };
    default: return reject(404, 'Route not found');
  }
}
