import type { RequestScope } from './gate';
import { cosine, page, reject, requireItem, similarity, words } from './http';
import { q, setting } from './ports';
import type { Row, Value } from './ports';
import { Reader } from './read';
import type { WorkflowTable } from './read';
import { atTier, idsOf, inIds, readPage, sourceAt } from './read-queries';
import { quadrants, vocab } from './vocab';

const filters: Record<string, string> = { kind: 'kind', ring: 'ring', status: 'house_status', hosting: 'hosting',
  license: 'license_class', maturity: 'maturity', cost: 'cost_class', vendor: 'vendor', modality: 'modality', size: 'size_label', stage: 'stage' };
const sorts = ['name', 'updated_at', 'first_seen', 'kind', 'ring', 'house_status', 'heat', 'vendor', 'maturity', 'hosting', 'license_class', 'cost_class', 'size_label', 'modality'];
const rows = (value: unknown) => value as Row[];
const searchTerms = (value: string | null) => (value ?? '').split(',').map(term => term.trim().normalize('NFKC').toLowerCase()).filter(Boolean).slice(0, 20);
const textFor = (row: Row) => [row.name, row.title, row.description, row.summary, row.channel_or_author].filter(Boolean).join(' ');
const find = (items: Row[], id: string) => requireItem(items.find(row => row.slug === id || row.id === id));
const byId = [{ column: 'id' }];

export function quadrant(scope: RequestScope, kind: string) {
  const input = setting(scope.ports.env, 'KIND_QUADRANTS');
  try {
    const candidate = input ? (JSON.parse(input) as Record<string, string>)[kind] : '';
    if (['Models', 'Tools', 'Techniques', 'Concepts'].includes(candidate)) return candidate;
  } catch { /* The default handles an invalid override. */ }
  return quadrants[kind] ?? 'Concepts';
}

function catalog(scope: RequestScope, reader: Reader) {
  const params = scope.url.searchParams;
  const tier = scope.principal.tier;
  const filtersSQL = ["e.kind <> 'release'"];
  const values: Value[] = [];
  const add = (sql: string, ...args: Value[]) => { filtersSQL.push(sql); values.push(...args); };
  if (!params.has('stage')) add("e.stage = 'tracked'");
  for (const [param, column] of Object.entries(filters)) {
    if (params.has(param)) add(`coalesce(e.${column}, 'null') ${inIds}`, JSON.stringify(params.getAll(param).flatMap(term => term.split(','))));
  }
  if (params.has('tag')) add(`NOT EXISTS (SELECT 1 FROM json_each(?) wanted WHERE NOT EXISTS
    (SELECT 1 FROM entry_tags t WHERE t.entry_id = e.id AND t.tag = wanted.value))`, JSON.stringify(params.getAll('tag')));
  const arena = params.get('arena');
  if (arena) add(`EXISTS (SELECT 1 FROM arena_members m JOIN arenas a ON a.id = m.arena_id
    WHERE m.entry_id = e.id AND (a.id = ? OR a.slug = ?) AND ${atTier(tier, 'm')} AND ${atTier(tier, 'a')})`, arena, arena);
  const group = params.get('quadrant');
  if (group) add('e.kind ' + inIds, JSON.stringify(vocab.kind.filter(kind => quadrant(scope, kind) === group)));
  if (params.get('due') === 'true') add(`e.stage = 'tracked' AND julianday(e.recheck_after) <= julianday(?)
    AND (e.last_checked IS NULL OR julianday(e.last_checked) < julianday(e.recheck_after))`, scope.ports.clock.now().toISOString());

  const order = params.get('sort') ?? 'name';
  const column = sorts.includes(order.replace(/^-/, '')) ? order.replace(/^-/, '') : 'name';
  const descending = order.startsWith('-');
  const sort = [{ column: 'sort_value', descending, nocase: column !== 'heat' }, ...byId];
  const includes = searchTerms(params.get('include_terms'));
  const excludes = searchTerms(params.get('exclude_terms'));
  const text = (params.get('q') ?? '').normalize('NFKC').trim().toLowerCase().slice(0, 160);
  const required = text.split(/\s+/).filter(Boolean);
  const memory = params.has('memory_max');
  const lexical = includes.length > 0 || excludes.length > 0 || required.length > 0;
  const select = reader.catalogSelect(q(filtersSQL.join(' AND '), ...values), column, [...includes, ...required], excludes.length > 0, memory);
  const scan = async (hybrid = false) => {
    const rows = await scope.ports.storage.all(q(select.sql + ' ORDER BY sort_value' + (column !== 'heat' ? ' COLLATE NOCASE' : '') +
      (descending ? ' DESC' : '') + ', e.id', ...select.values));
    return rows.flatMap(row => {
      const haystack = String(row.search_text ?? '').normalize('NFKC').toLowerCase();
      const match = required.every(term => haystack.includes(term));
      if ((!hybrid && !match) || includes.some(term => !haystack.includes(term)) || excludes.some(term => haystack.includes(term))) return [];
      const size = memory ? reader.memory(row) : null;
      if (memory && (size == null || Number(size) > Number(params.get('memory_max')))) return [];
      return [{ row, match }];
    });
  };
  return { select, sort, scan, advanced: lexical || memory };
}

async function search(scope: RequestScope, reader: Reader) {
  const { url, ports, principal } = scope;
  const text = (url.searchParams.get('q') ?? '').trim().slice(0, 160);
  const tokens = [...words(text)].slice(0, 12);
  const vector = text ? await ports.embedder.embed(text) : null;
  const terms = text.toLowerCase().split(/\s+/).filter(Boolean);
  const allowed = sourceAt(principal.tier, 's');
  const sourceQuery = q(`SELECT s.id, CASE WHEN ${allowed} THEN s.title ELSE 'Private source' END AS title,
    CASE WHEN ${allowed} THEN s.summary ELSE s.public_stub END AS summary, CASE WHEN ${allowed} THEN s.channel_or_author END AS channel_or_author
    FROM sources s WHERE ${allowed} OR nullif(s.public_stub, '') IS NOT NULL ORDER BY s.id`);
  const [entries, indexed, vectors, arenaRows, sourceRows] = await Promise.all([
    catalog(scope, reader).scan(Boolean(vector)),
    tokens.length ? ports.storage.all(q('SELECT entry_id FROM entry_fts WHERE entry_fts MATCH ? ORDER BY rank LIMIT 100',
      tokens.map(token => '"' + token + '"').join(' AND '))) : [],
    vector ? ports.storage.all(q(`SELECT b.entry_id, b.vector FROM embeddings b JOIN entries e ON e.id = b.entry_id
      WHERE b.model = ? AND e.visibility = 'public' AND e.stage = 'tracked'`, setting(ports.env, 'EMBEDDER_MODEL', 'default'))) : [],
    ports.storage.all(q(`SELECT a.id,a.name,a.description FROM arenas a WHERE ${atTier(principal.tier, 'a')} ORDER BY a.id`)),
    ports.storage.all(sourceQuery),
  ]);
  const indexedIds = new Set(indexed.map(row => row.entry_id));
  const saved = new Map(vectors.map(row => [row.entry_id, row.vector]));
  const query = words(text);
  const ranked = entries.map(({ row, match }) => {
    const value = row.visibility === 'public' ? saved.get(row.id) : null;
    const score = vector && value ? cosine(vector, JSON.parse(new TextDecoder().decode(value as ArrayBuffer)) as number[]) : 0;
    const lexical = text && match ? 1 : 0;
    return { row, score: Math.max(score, lexical) + similarity(query, words(row.name)) + (lexical && indexedIds.has(row.id) ? .1 : 0) };
  }).filter(row => !text || row.score > 0.25).sort((a, b) => b.score - a.score).map(row => row.row);
  const result = page(ranked, url);
  const matches = (items: Row[]) => idsOf(items.filter(row => terms.every(word => textFor(row).toLowerCase().includes(word))).slice(0, 10));
  const [items, arenas, sources] = await Promise.all([
    hydrateEntries(reader, result.items),
    ports.storage.all(reader.arenaSelect(q('a.id ' + inIds, matches(arenaRows)))).then(items => reader.rankings(items)).then(data => data.arenas),
    ports.storage.all(reader.sourceSelect(q('s.id ' + inIds, matches(sourceRows)))).then(items => reader.sources(items)),
  ]);
  return { ...result, items, arenas, sources, mode: vector ? 'hybrid' : 'lexical' };
}

async function hydrateEntries(reader: Reader, items: Row[]): Promise<Row[]> {
  if (!items.length) return [];
  const entries = new Map((await reader.entryDetails(items.map(row => String(row.id)))).map(row => [row.id, row]));
  return items.map(row => entries.get(row.id)).filter((row): row is Row => row !== undefined);
}

export async function publicRead(scope: RequestScope, reader: Reader, path: string[]) {
  const { url, ports, principal } = scope;
  const [resource, key] = path;
  switch (resource) {
    case 'vocab':
      if (key) reject(404, 'Route not found');
      return { ...vocab, quadrants: Object.fromEntries(vocab.kind.map(kind => [kind, quadrant(scope, kind)])) };
    case 'reports': {
      if (key) return requireItem(reader.reportRows(await ports.storage.all(reader.reportSelect(q('r.id = ?', key))))[0]);
      const result = await readPage(ports.storage, url, reader.reportSelect(), byId);
      return { ...result, items: reader.reportRows(result.items) };
    }
    case 'entries': {
      if (key) {
        const entry = find(await reader.entryDetails([key]), key);
        if (principal.tier !== 'owner') return entry;
        const id = String(entry.id);
        const details: WorkflowTable[] = ['dispositions', 'leverage', 'entry_needs', 'proposals', 'tricks', 'measurements', 'fit_assessments', 'unlocks'];
        const [groups, needs, refs] = await Promise.all([
          Promise.all(details.map(async name => [name, await reader.workflow(name, q('r.' + (name === 'unlocks' ? 'technique_id' : 'entry_id') + ' = ?', id))] as const)),
          reader.workflow('needs', q('r.id IN (SELECT need_id FROM entry_needs WHERE entry_id = ?)', id)),
          reader.supersessionRefs(id),
        ]);
        const records = Object.fromEntries(groups);
        const [hosts, models] = await Promise.all([
          records.measurements.length ? reader.workflow('host_profiles', q('r.id ' + inIds, JSON.stringify(records.measurements.map(row => row.host_profile_id)))) : [],
          reader.entryLabels(records.unlocks.map(row => String(row.model_id))),
        ]);
        const hostsById = new Map(hosts.map(row => [row.id, row.label]));
        const modelsById = new Map(models.map(row => [row.id, row]));
        return { ...entry, ...records, needs, external_refs: refs,
          measurements: records.measurements.map(row => ({ ...row, host_label: hostsById.get(row.host_profile_id) })),
          unlocks: records.unlocks.flatMap(row => {
            const model = modelsById.get(row.model_id);
            return model ? [{ ...row, model: { slug: model.slug, name: model.name } }] : [];
          }),
        };
      }
      const listing = catalog(scope, reader);
      const result = listing.advanced ? page((await listing.scan()).map(item => item.row), url) : await readPage(ports.storage, url, listing.select, listing.sort);
      const fields = url.searchParams.get('fields')?.split(',').filter(Boolean);
      const simple = fields?.every(field => ['id', 'slug', 'name', 'kind', 'ring', 'summary', 'visibility', 'heat'].includes(field));
      result.items = simple ? result.items : await hydrateEntries(reader, result.items);
      if (fields) result.items = result.items.map(row => Object.fromEntries(Object.entries(row).filter(([field]) => field === 'id' || fields.includes(field))));
      return result;
    }
    case 'radar': {
      const entries = (await catalog(scope, reader).scan()).map(({ row }) => ({
        id: row.id, slug: row.slug, name: row.name, kind: row.kind, ring: row.ring, summary: row.summary,
        quadrant: quadrant(scope, String(row.kind)), heat: row.heat,
      }));
      const rings = Object.fromEntries(vocab.ring.map(ring => [ring, entries.filter(row => row.ring === ring).length]));
      const counts = Object.fromEntries(['Models', 'Tools', 'Techniques', 'Concepts'].map(group => [group, entries.filter(row => row.quadrant === group).length]));
      return { entries, rings, quadrants: counts };
    }
    case 'sources': {
      if (key) return requireItem((await reader.sources(await ports.storage.all(reader.sourceSelect(q('s.id = ?', key))), true))[0]);
      const kinds = url.searchParams.getAll('kind');
      const kind = `CASE WHEN ${sourceAt(principal.tier, 's')} THEN s.kind ELSE 'other' END`;
      const visible = reader.sourceSelect();
      const [result, counts] = await Promise.all([
        readPage(ports.storage, url, kinds.length ? reader.sourceSelect(q(kind + ' ' + inIds, JSON.stringify(kinds))) : visible, byId),
        ports.storage.all(q(`SELECT CASE WHEN allowed THEN kind ELSE 'other' END AS visible_kind, count(*) AS total
          FROM (${visible.sql}) GROUP BY visible_kind ORDER BY min(id)`, ...visible.values)),
      ]);
      return { ...result, items: await reader.sources(result.items), kinds: Object.fromEntries(counts.map(row => [String(row.visible_kind), row.total])) };
    }
    case 'sightings': {
      if (key) return requireItem(reader.sightings(await ports.storage.all(reader.sightingSelect(q('s.id = ?', key))))[0]);
      const entry = url.searchParams.get('entry');
      const result = await readPage(ports.storage, url, reader.sightingSelect(entry === null ? undefined : q('s.entry_id = ?', entry)), byId);
      return { ...result, items: reader.sightings(result.items) };
    }
    case 'arenas': {
      if (key) return requireItem((await reader.rankings(await ports.storage.all(reader.arenaSelect(q('a.id = ? OR a.slug = ?', key, key))))).arenas[0]);
      const result = await readPage(ports.storage, url, reader.arenaSelect(), byId);
      return { ...result, items: (await reader.rankings(result.items)).arenas };
    }
    case 'compare': {
      const ids = [...new Set(url.searchParams.getAll('entries').flatMap(item => item.split(',')).filter(Boolean))];
      if (ids.length < 2 || ids.length > 4) reject(422, 'Compare requires two to four entries');
      const selected = await reader.entryDetails(ids);
      const entries = ids.map(id => find(selected, id));
      return { entries, fact_keys: [...new Set(entries.flatMap(entry => rows(entry.facts).map(fact => fact.key)))],
        criteria: [...new Set(entries.flatMap(entry => rows(entry.standings).flatMap(standing => rows(standing.scores).map(score => score.criterion))))] };
    }
    case 'search': return search(scope, reader);
    case 'feed':
    case 'changes': {
      const visit = url.searchParams.get('visit') === 'true';
      const account = principal.user && visit && !url.searchParams.has('since') ? await reader.account() : null;
      const since = url.searchParams.get('since') ?? String(account?.last_visit ?? '');
      return reader.changes(url, since, url.searchParams.get('watch') === 'true');
    }
    case 'stats': return reader.stats();
    default: return reject(404, 'Route not found');
  }
}
