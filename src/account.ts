import type { RequestScope } from './gate';
import { body, page, reject, representation, requireItem, safeURL, similarity, words } from './http';
import { base64url, escape, q, setting, sha256 } from './ports';
import type { Row, Value } from './ports';
import { personalTables, Reader } from './read';
import type { PersonalTable } from './read';
import { array, record, value } from './rules';
import { vocab } from './vocab';
import { insert, upsert, Writer } from './write';

const aliases: Record<string, PersonalTable> = { states: 'user_states', notes: 'user_notes', watches: 'watches', presets: 'saved_presets', submissions: 'submissions' };

function dailyCap(scope: RequestScope) {
  const cap = Number(setting(scope.ports.env, 'DAILY_SUBMISSION_CAP', '5'));
  return Number.isSafeInteger(cap) && cap > 0 ? cap : 5;
}

export async function atom(scope: RequestScope) {
  const token = scope.url.searchParams.get('token') ?? '';
  if (!/^[\w-]{43}$/.test(token)) reject(401, 'A valid feed token is required');
  const [account] = await scope.ports.storage.all(q('SELECT user_id FROM feed_tokens WHERE secret_hash = ?', await sha256(token)));
  if (!account || (scope.principal.user && account.user_id !== scope.principal.user)) reject(401, 'A valid feed token is required');
  const user = String(account.user_id);
  const principal = { tier: 'signed_in' as const, user };
  const board = await new Reader(scope.ports.storage, principal).board();
  const hits = await scope.ports.storage.all(q(`SELECT event_id AS id FROM watch_hits WHERE user_id = ?
    UNION SELECT e.id FROM events e JOIN user_states s ON s.entry_id = e.entry_id WHERE s.user_id = ? AND s.state <> 'unseen' AND e.occurred_at >= s.updated_at
    UNION SELECT id FROM events WHERE user_id = ?`, user, user, user));
  const ids = new Set(hits.map(row => row.id));
  const events = board.events.filter(row => ids.has(row.id)).sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at))).slice(0, 50);
  const base = new URL(setting(scope.ports.env, 'SITE_ORIGIN', scope.url.origin)).origin;
  const xml = `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><id>${escape(base + '/me')}</id><title>Intel watch activity</title><updated>${escape(events[0]?.occurred_at ?? '1970-01-01T00:00:00Z')}</updated>${events.map(event => {
    const entry = board.entries.find(row => row.id === event.entry_id);
    const link = entry ? base + '/e/' + encodeURIComponent(String(entry.slug)) : base + '/changes';
    return `<entry><id>${escape(base + '/changes#' + event.id)}</id><title>${escape(String(event.kind).replaceAll('_', ' ') + (entry ? ': ' + entry.name : ''))}</title><updated>${escape(event.occurred_at)}</updated><link href="${escape(link)}"/></entry>`;
  }).join('')}</feed>`;
  return representation(scope.request, principal, xml, 'application/atom+xml; charset=utf-8');
}

export async function accountRoute(scope: RequestScope, reader: Reader, resource?: string, key?: string) {
  const { principal, ports, request, url } = scope;
  if (!principal.user || principal.role) reject(401, 'Sign in is required');
  const user = principal.user;
  const writer = new Writer(scope);
  const table = resource && Object.hasOwn(aliases, resource) ? aliases[resource] : undefined;
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (!resource) return { ...await reader.account(), tier: principal.tier, feed_enabled: Boolean(await writer.find('feed_tokens', 'user_id', user)) };
    if (resource === 'submission-cap') {
      const start = writer.now.slice(0, 10) + 'T00:00:00.000Z';
      const [row] = await ports.storage.all(q('SELECT count(*) AS total FROM submissions WHERE user_id = ? AND created_at >= ?', user, start));
      return { limit: dailyCap(scope), used: row.total };
    }
    if (table && personalTables.includes(table)) {
      const rows: Row[] = await reader.personal(table);
      const entry = url.searchParams.get('entry');
      const state = url.searchParams.get('state');
      if (table === 'submissions') return page(rows.filter(row => (!key || row.id === key) && (!state || row.state === state)), url);
      if (entry && ['user_states', 'user_notes', 'watches'].includes(table)) return page(rows.filter(row => row.entry_id === entry), url);
      return page(rows, url);
    }
    return reject(404, 'Account route not found');
  }
  if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method)) reject(405, 'Method is not supported');
  if (!await ports.rate.consume('account:' + user, 60_000, 90)) reject(429, 'State write limit reached');
  const data = request.method === 'DELETE' ? {} : await body(request, 16_000);
  if (!resource && request.method === 'PATCH') {
    if (Object.keys(data).some(key => !['display_name', 'prefs', 'visit'].includes(key))) reject(422, 'Unexpected account field');
    if (Object.hasOwn(data, 'display_name')) writer.add(q('UPDATE users SET display_name = ? WHERE id = ?', value('text', data.display_name), user));
    if (data.prefs !== undefined) writer.add(q('UPDATE users SET prefs_json = ? WHERE id = ?', value('json', record(data.prefs)), user));
    if (data.visit === true) writer.add(q('UPDATE users SET last_visit = ? WHERE id = ?', writer.now, user));
    return writer.commit({ ok: true }, data);
  }
  if (resource === 'feed-token' && request.method === 'POST') {
    const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
    writer.add(upsert('feed_tokens', { user_id: user, secret_hash: await sha256(token), created_at: writer.now }, ['user_id']));
    return writer.commit({ token }, data);
  }
  if (resource === 'submissions' && request.method === 'POST') {
    if (Object.keys(data).some(key => !['url', 'note'].includes(key))) reject(422, 'Unexpected submission field');
    const note = data.note === undefined ? null : value('note', data.note);
    const rawURL = data.url === undefined ? null : value('text', data.url);
    const canonical = typeof rawURL === 'string' && rawURL.trim() ? safeURL(rawURL.trim()) : null;
    if (!canonical && !(typeof note === 'string' && note.trim())) reject(422, 'A URL or note is required');
    const start = writer.now.slice(0, 10) + 'T00:00:00.000Z';
    const cap = dailyCap(scope);
    const [count] = await ports.storage.all(q('SELECT count(*) AS total FROM submissions WHERE user_id = ? AND created_at >= ?', user, start));
    if (Number(count.total) >= cap) reject(429, 'Daily submission cap reached');
    const combined = [canonical, note].filter(Boolean).join('\n');
    const scan = await ports.scanner.scan(combined).catch(() => ({ verdict: 'flagged', score: 1 }));
    const recent = await ports.storage.all(q('SELECT id, canonical_url, note FROM submissions ORDER BY created_at DESC LIMIT 500'));
    const terms = words(note);
    const duplicate = recent.find(row => canonical && canonical === row.canonical_url) ?? recent.find(row => terms.size >= 4 && similarity(terms, words(row.note)) >= 0.8);
    const id = writer.id();
    const state = scan.verdict === 'flagged' || scan.score >= 0.6 ? 'flagged' : 'awaiting_approval';
    writer.add(q(`INSERT INTO submissions (id,user_id,url,canonical_url,note,state,scan_verdict,scan_score,duplicate_of,created_at)
      SELECT ?,?,?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM submissions WHERE user_id = ? AND created_at >= ?) < ?`,
      id, user, rawURL, canonical, note, state, scan.verdict, scan.score, typeof duplicate?.id === 'string' ? duplicate.id : null, writer.now, user, start, cap));
    writer.add(q(`INSERT INTO events (id, kind, occurred_at, actor, user_id, visibility)
      SELECT ?, 'submission_created', ?, ?, ?, 'signed_in' WHERE EXISTS (SELECT 1 FROM submissions WHERE id = ?)`,
      writer.id(), writer.now, principal.actor ?? null, user, id));
    await writer.commit({ id, state }, data);
    if (!await writer.find('submissions', 'id', id)) reject(429, 'Daily submission cap reached');
    return { id, state };
  }
  if (resource === 'presets' && ['POST', 'DELETE'].includes(request.method)) {
    if (request.method === 'DELETE' && key) writer.add(q('DELETE FROM saved_presets WHERE id = ? AND user_id = ?', key, user));
    else if (request.method === 'POST') {
      const id = writer.id();
      const name = value('text', data.name);
      if (!name) reject(422, 'Preset name is required');
      writer.add(insert('saved_presets', { id, user_id: user, name, scope: value('slug', data.scope ?? 'entries'), query_json: value('json', record(data.query)) }));
      return writer.commit({ id }, data);
    } else reject(404, 'Preset not found');
    return writer.commit({ ok: true }, data);
  }
  if (table && key && ['states', 'notes', 'watches'].includes(resource ?? '') && ['PUT', 'DELETE'].includes(request.method)) {
    const board = await reader.board();
    const entry = requireItem(board.entries.find(row => row.id === key || row.slug === key));
    const id = String(entry.id);
    if (request.method === 'DELETE') writer.add(q('DELETE FROM ' + table + ' WHERE user_id = ? AND entry_id = ?', user, id));
    else {
      const fields: Record<string, Value> = table === 'user_states' ? { state: value('state', data.state), updated_at: writer.now } :
        table === 'user_notes' ? { note: value('note', data.note), updated_at: writer.now } :
          { triggers: JSON.stringify([...new Set(array(data.triggers, vocab.trigger.length).map(trigger => value('trigger', trigger)))]) };
      writer.add(upsert(table, { user_id: user, entry_id: id, ...fields }, ['user_id', 'entry_id']));
    }
    return writer.commit({ ok: true }, data);
  }
  return reject(404, 'Account route not found');
}
