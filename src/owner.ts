import type { RequestScope } from './gate';
import { body, page, reject, requireItem } from './http';
import { q, setting } from './ports';
import type { Row } from './ports';
import { Reader, workflowTables } from './read';
import type { WorkflowTable } from './read';
import { array, record, value } from './rules';
import type { Table } from './rules';
import { latestDispositions } from './service';
import { deliverRouted } from './signals';
import { insert, Writer } from './write';

const writable: Record<string, Table> = {
  needs: 'needs', entry_needs: 'entry_needs', leverage: 'leverage', external_refs: 'external_refs', host_profiles: 'host_profiles',
  fit_assessments: 'fit_assessments', tricks: 'tricks', measurements: 'measurements', unlocks: 'unlocks', run_reports: 'run_reports',
  entries: 'entries', sources: 'sources', sightings: 'sightings', arenas: 'arenas', entry_facts: 'entry_facts',
};
const hasWorkflow = (resource: string): resource is WorkflowTable => workflowTables.includes(resource as WorkflowTable);

export async function ownerRoute(scope: RequestScope, reader: Reader, resource: string, key?: string) {
  const { principal, url, request, ports } = scope;
  if (principal.tier !== 'owner' || !principal.user || principal.role) reject(403, 'Owner access is required');
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (resource === 'submissions') {
      const rows = await reader.submissionQueue();
      return page(url.searchParams.get('pending') === 'true' ? rows.filter(row => ['queued', 'awaiting_approval', 'flagged'].includes(String(row.state))) : rows, url);
    }
    if (resource === 'events') return page(await reader.ownerEvents(), url);
    if (resource === 'watchlist' || resource === 'decisions') {
      const latest = await latestDispositions(scope);
      const board = await reader.board();
      const [proposals, links, needs] = await Promise.all(['proposals', 'entry_needs', 'needs'].map(table => reader.workflow(table as WorkflowTable)));
      const needsById = new Map(needs.map(need => [need.id, need]));
      const rows = board.entries.filter(row => {
        const decision = latest.get(row.id);
        return resource === 'watchlist' ? decision?.disposition === 'watching' : !decision || ['watching', 'deferred'].includes(String(decision.disposition)) || (decision.disposition === 'picked' && !proposals.some(proposal => proposal.entry_id === row.id));
      }).map(row => ({ ...row, decision: latest.get(row.id) ?? null, destinations: [...new Set([
        ...proposals.filter(proposal => proposal.entry_id === row.id).map(proposal => proposal.destination),
        ...links.filter(link => link.entry_id === row.id).map(link => needsById.get(link.need_id)?.destination).filter(Boolean),
      ])] }));
      return page(rows, url);
    }
    if (resource === 'candidates') return page((await reader.board()).entries.filter(row => row.stage === 'candidate'), url);
    if (hasWorkflow(resource)) {
      const records = await reader.workflow(resource);
      if (!key) {
        const status = resource === 'needs' ? url.searchParams.get('status') : null;
        const result = page(status ? records.filter(row => row.status === status) : records, url);
        if (resource === 'runs' && result.items.length) {
          const [entries, sources, proposals] = await Promise.all(['run_entries', 'run_sources', 'proposals'].map(table => reader.workflow(table as WorkflowTable)));
          return { ...result, items: result.items.map(run => {
            const ids = new Set(entries.filter(row => row.run_id === run.id).map(row => row.entry_id));
            return { ...run, entry_count: ids.size, source_count: sources.filter(row => row.run_id === run.id).length,
              proposal_count: proposals.filter(row => ids.has(row.entry_id)).length };
          }) };
        }
        if ((resource === 'fit_assessments' || resource === 'needs') && result.items.length) {
          const board = await reader.board();
          const entries = new Map(board.entries.map(row => [row.id, { slug: row.slug, name: row.name, ring: row.ring, stage: row.stage, kind: row.kind }]));
          if (resource === 'fit_assessments') return { ...result, items: result.items.map(row => ({ ...row, entry: entries.get(row.entry_id) })) };
          const links = await reader.workflow('entry_needs');
          return { ...result, items: result.items.map(row => ({ ...row, entries: links.filter(link => link.need_id === row.id).map(link => entries.get(link.entry_id)).filter(Boolean) })) };
        }
        return result;
      }
      const item = requireItem(records.find(row => row.id === key));
      if (resource !== 'runs') return item;
      const [entries, sources, reports, proposals] = await Promise.all(['run_entries', 'run_sources', 'run_reports', 'proposals'].map(table => reader.workflow(table as WorkflowTable)));
      const board = await reader.board();
      const runEntries = entries.filter(row => row.run_id === item.id);
      return { ...item,
        entries: runEntries.map(row => ({ ...row, entry: board.entries.find(entry => entry.id === row.entry_id) })),
        sources: sources.filter(row => row.run_id === item.id).map(row => ({ ...row, source: board.sources.find(source => source.id === row.source_id) })),
        reports: reports.filter(row => row.run_id === item.id),
        proposals: proposals.filter(row => runEntries.some(link => link.entry_id === row.entry_id)),
      };
    }
    return reject(404, 'Owner route not found');
  }
  if (!['POST', 'PATCH'].includes(request.method)) reject(405, 'Method is not supported');
  if (!await ports.rate.consume('owner:' + principal.user, 60_000, 120)) reject(429, 'State write limit reached');
  const input = await body(request);
  const writer = new Writer(scope);
  let result: Row;
  let delivery: string | undefined;
  if (resource === 'submissions' && key) {
    const submission = requireItem(await writer.find('submissions', 'id', key));
    if (!['queued', 'flagged', 'awaiting_approval'].includes(String(submission.state))) reject(409, 'Submission already decided');
    const state = input.state;
    if (!['approved', 'declined'].includes(String(state))) reject(422, 'Invalid decision');
    const reason = value('note', input.decline_reason ?? null);
    if (state === 'declined' && !reason) reject(422, 'A public decline reason is required');
    const duplicate = value('id', input.duplicate_of ?? null);
    if (duplicate === key) reject(422, 'A submission cannot duplicate itself');
    writer.add(q('UPDATE submissions SET state = ?, decline_reason = ?, duplicate_of = coalesce(?, duplicate_of), decided_by = ?, decided_at = ? WHERE id = ? AND state = ?', String(state), reason, duplicate, principal.user, writer.now, key, String(submission.state)));
    writer.event('submission_' + state, { user_id: String(submission.user_id), visibility: 'signed_in' });
    result = { id: key, state };
  } else if (resource === 'assessments' && key) {
    const item = requireItem(await writer.find('assessments', 'id', key));
    const state = value('assessment_status', input.status);
    if (!state) reject(422, 'A publication status is required');
    result = await writer.save('assessments', { status: state, visibility: input.visibility ?? item.visibility }, key);
    if (state === 'published') {
      const scores = await writer.storage.all(q('SELECT DISTINCT entry_id FROM assessment_scores WHERE assessment_id = ?', key));
      for (const score of scores) writer.event('rank_changed', { entry_id: String(score.entry_id), arena_id: String(item.arena_id), visibility: value('visibility', input.visibility ?? item.visibility) });
    }
  } else if (resource === 'private-fields' && key) {
    const permitted = setting(ports.env, 'PRIVATE_FIELDS', 'host-fit,docket-link,leverage-note').split(',');
    const field = value('slug', input.field);
    if (!permitted.includes(String(field))) reject(422, 'Private field is not configured');
    result = await writer.save('entry_fields_private', { ...input, entry_id: key });
  } else if (resource === 'dispositions') {
    const items = input.items ? array(input.items, 40).map(record) : [input];
    if (!items.length) reject(422, 'Select at least one entry');
    result = { items: items.map(item => writer.disposition(item)) };
  } else if (resource === 'triage' && key) {
    const entry = requireItem(await writer.find('entries', 'id', key));
    if (entry.stage !== 'candidate') reject(409, 'Only a candidate can be triaged');
    if (!['tracked', 'archived'].includes(String(input.stage))) reject(422, 'Invalid triage stage');
    result = await writer.save('entries', { stage: input.stage, visibility: input.stage === 'tracked' ? input.visibility ?? 'owner' : 'owner' }, key);
    if (input.stage === 'archived') writer.disposition({ entry_id: key, disposition: 'declined', reason: input.reason ?? null });
  } else if (resource === 'route') {
    result = await writer.save('proposals', input);
    const entry = requireItem(await writer.find('entries', 'id', String(input.entry_id)));
    delivery = writer.id();
    writer.add(insert('notifier_queue', { id: delivery, kind: 'proposal_routed', payload: JSON.stringify({ proposal_id: result.id, entry: { id: entry.id, slug: entry.slug, name: entry.name }, proposal: input }) }));
  } else if (['supersede', 'merge'].includes(resource) && key) {
    const entry = requireItem(await writer.find('entries', 'id', key));
    const newer = requireItem(await writer.find('entries', 'id', String(input.newer)));
    let cursor: Row | undefined = newer;
    const visited = new Set([key]);
    while (cursor) {
      const id = String(cursor.id);
      if (visited.has(id)) reject(409, 'Supersession would create a cycle');
      visited.add(id);
      cursor = cursor.superseded_by ? await writer.find('entries', 'id', String(cursor.superseded_by)) : undefined;
    }
    const reason = value('note', input.reason ?? null);
    writer.add(insert('supersessions', { older: key, newer: String(newer.id), reason, decided_at: writer.now }));
    result = await writer.save('entries', {
      superseded_by: newer.id, house_status: 'superseded', ...(resource === 'merge' ? { stage: 'archived', visibility: 'owner' } : {}),
    }, key);
    if (resource === 'merge') {
      const keep = String(newer.id);
      const levels = ['public', 'signed_in', 'owner'];
      const from = entry.stage === 'tracked' ? levels.indexOf(String(entry.visibility)) : 2;
      const to = newer.stage === 'tracked' ? levels.indexOf(String(newer.visibility)) : 2;
      const rank = Math.max(from, to);
      // Tags and links inherit their entry's visibility and lack independent tiers.
      if (to >= from) writer.add(q('INSERT OR IGNORE INTO entry_tags (entry_id, tag) SELECT ?, tag FROM entry_tags WHERE entry_id = ?', keep, key));
      for (const table of ['entry_facts', 'entry_links', 'sightings']) {
        if (table === 'entry_links' && to < from) continue;
        writer.add(table === 'entry_links' ? q('UPDATE entry_links SET entry_id = ? WHERE entry_id = ?', keep, key) :
          q('UPDATE ' + table + ' SET entry_id = ?, visibility = CASE WHEN visibility = ? OR ? = ? THEN ? WHEN visibility = ? OR ? = ? THEN ? ELSE ? END WHERE entry_id = ?',
            keep, 'owner', rank, 2, 'owner', 'signed_in', rank, 1, 'signed_in', 'public', key));
      }
    }
    writer.event('superseded', { entry_id: key, visibility: entry.visibility === newer.visibility ? String(entry.visibility) : 'owner' });
    const refs = (await reader.workflow('external_refs')).filter(row => row.entry_id === entry.id);
    delivery = writer.id();
    writer.add(insert('notifier_queue', { id: delivery, kind: 'superseded', payload: JSON.stringify({ older: key, newer: newer.id, reason, refs }) }));
  } else if (Object.hasOwn(writable, resource)) {
    result = await writer.save(writable[resource], input, key);
  } else {
    return reject(404, 'Owner route not found');
  }
  const saved = await writer.commit(result, input);
  if (delivery) await deliverRouted(ports, delivery);
  return saved;
}
