import { reject } from './http';
import { base64url, q, unbase64 } from './ports';
import type { Query, Row, Storage, Tier, Value } from './ports';

export const atTier = (tier: Tier, row: string) => tier === 'owner' ? '1' :
  `${row}.visibility IN (${tier === 'public' ? "'public'" : "'public','signed_in'"})`;

export const entryAt = (tier: Tier, row: string) => tier === 'owner' ? '1' : `(${atTier(tier, row)} AND ${row}.stage = 'tracked'
  AND (${row}.kind <> 'release' OR EXISTS (SELECT 1 FROM entries parent WHERE parent.id = ${row}.parent_id
    AND parent.kind <> 'release' AND parent.stage = 'tracked' AND ${atTier(tier, 'parent')})))`;

export const sourceAt = (tier: Tier, row: string) => tier === 'owner' ? '1' : `(${atTier(tier, row)} AND ${row}.kind NOT IN ('email','conversation')
  AND (${row}.series_id IS NULL OR EXISTS (SELECT 1 FROM source_series series WHERE series.id = ${row}.series_id
    AND series.shape NOT IN ('newsletter','mailbox') AND ${atTier(tier, 'series')})))`;

export const factAt = (tier: Tier, row: string) => `(${atTier(tier, row)} AND (${row}.source_id IS NULL OR EXISTS
  (SELECT 1 FROM sources src WHERE src.id = ${row}.source_id AND ${sourceAt(tier, 'src')})))`;

export const assessmentAt = (tier: Tier, row: string) => tier === 'owner' ? '1' : `(${atTier(tier, row)} AND ${row}.status = 'published'
  AND NOT EXISTS (SELECT 1 FROM assessment_entry_evidence ae JOIN entries e ON e.id = ae.entry_id
    WHERE ae.assessment_id = ${row}.id AND NOT ${entryAt(tier, 'e')})
  AND NOT EXISTS (SELECT 1 FROM assessment_source_evidence ae JOIN sources s ON s.id = ae.source_id
    WHERE ae.assessment_id = ${row}.id AND NOT ${sourceAt(tier, 's')}))`;

export const inIds = 'IN (SELECT value FROM json_each(?))';
export const idsOf = (rows: Row[]) => JSON.stringify(rows.map(row => row.id));
export const encodeKey = (key: string) => base64url(new TextEncoder().encode(key));
const decodeKey = (key: string) => new TextDecoder('utf-8', { fatal: true }).decode(unbase64(key));

export function compositeKey(row: Row, keys: readonly string[]) {
  return encodeKey(JSON.stringify(keys.map(key => row[key])));
}

export function keyValues(value: string, keys: readonly string[], composite: boolean): string[] | null {
  if (!composite) return [value];
  try {
    const tuple: unknown = JSON.parse(decodeKey(value));
    return Array.isArray(tuple) && tuple.length === keys.length && tuple.every(item => typeof item === 'string') ? tuple : null;
  } catch { return null; }
}

type Sort = { column: string; descending?: boolean; nocase?: boolean };

export async function readPage(storage: Storage, url: URL, select: Query, order: Sort[], keys = ['id'], composite = false) {
  const requested = Number(url.searchParams.get('limit') ?? 50);
  const limit = Number.isSafeInteger(requested) ? Math.max(1, Math.min(100, requested)) : 50;
  const cursor = url.searchParams.get('cursor');
  const expression = (item: Sort) => item.column + (item.nocase ? ' COLLATE NOCASE' : '');
  const source = ' FROM (' + select.sql + ') AS matched';
  const values: Value[] = [];
  let after = '';
  if (cursor) {
    let decoded: string[] | null = null;
    try { decoded = keyValues(decodeKey(cursor), keys, composite); } catch { /* The cursor is invalid. */ }
    if (!decoded) reject(400, 'Cursor no longer matches this result');
    const [pivot] = await storage.all(q('SELECT ' + order.map(item => item.column).join(', ') + source +
      ' WHERE ' + keys.map(key => key + ' = ?').join(' AND '), ...select.values, ...decoded));
    if (!pivot) reject(400, 'Cursor no longer matches this result');
    after = ' WHERE ' + order.map((item, index) => {
      const prior = order.slice(0, index);
      values.push(...prior.map(part => pivot[part.column] as Value), pivot[item.column] as Value);
      return '(' + [...prior.map(part => expression(part) + ' = ?'), expression(item) + (item.descending ? ' < ?' : ' > ?')].join(' AND ') + ')';
    }).join(' OR ');
  }
  const [items, [count]] = await Promise.all([
    storage.all(q('SELECT *' + source + after + ' ORDER BY ' + order.map(item => expression(item) + (item.descending ? ' DESC' : '')).join(', ') + ' LIMIT ?',
      ...select.values, ...values, limit + 1)),
    storage.all(q('SELECT count(*) AS total' + source, ...select.values)),
  ]);
  const more = items.length > limit;
  if (more) items.pop();
  const last = items.at(-1);
  return { items, next_cursor: more && last ? encodeKey(composite ? compositeKey(last, keys) : String(last[keys[0]])) : null, total: Number(count.total) };
}
