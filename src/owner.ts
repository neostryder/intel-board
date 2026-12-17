import type { RequestScope } from './gate';
import { body, reject, requireItem } from './http';
import { q } from './ports';
import type { Row } from './ports';
import { Reader, workflowTables } from './read';
import type { WorkflowTable } from './read';
import { idsOf, inIds, readPage } from './read-queries';
import { guardRanking, rankChanges } from './ranking';
import { array, record, value } from './rules';
import type { Table } from './rules';
import { deliverRouted } from './signals';
import { mergeLinks } from './supersession';
import { privateFieldConfig } from './vocab';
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
    if (resource === 'submissions' && !key) return reader.submissionQueue(url);
    if (resource === 'events' && !key) return reader.ownerEvents(url);
    if (['watchlist', 'decisions', 'candidates'].includes(resource) && !key) {
      const latest = '(SELECT disposition FROM dispositions WHERE entry_id = e.id ORDER BY decided_at DESC, id DESC LIMIT 1)';
      const filter = resource === 'watchlist' ? latest + " = 'watching'" :
        `coalesce(${latest}, 'watching') IN ('watching','deferred') OR (${latest} = 'picked'
          AND NOT EXISTS (SELECT 1 FROM proposals p WHERE p.entry_id = e.id))`;
      const result = await readPage(ports.storage, url, reader.entrySelect(q(resource === 'candidates' ? "e.stage = 'candidate'" : filter)), [{ column: 'id' }]);
      const items = await reader.entries(result.items);
      if (resource === 'candidates' || !items.length) return { ...result, items };
      const ids = idsOf(items);
      const [decisions, proposals, needs] = await Promise.all([
        ports.storage.all(q('SELECT * FROM current_dispositions WHERE entry_id ' + inIds, ids)),
        reader.workflow('proposals', q('r.entry_id ' + inIds, ids)),
        ports.storage.all(q('SELECT l.entry_id, n.destination FROM entry_needs l JOIN needs n ON n.id = l.need_id WHERE l.entry_id ' + inIds, ids)),
      ]);
      const latestByEntry = new Map(decisions.map(row => [row.entry_id, row]));
      return { ...result, items: items.map(row => ({ ...row, decision: latestByEntry.get(row.id) ?? null,
        destinations: [...new Set([...proposals, ...needs].filter(link => link.entry_id === row.id).map(link => link.destination))] })) };
    }
    if (hasWorkflow(resource)) {
      const run = url.searchParams.get('run_id');
      if (!key) {
        const status = resource === 'needs' ? url.searchParams.get('status') : null;
        const filter = run && ['run_entries', 'run_sources', 'run_reports'].includes(resource) ? q('r.run_id = ?', run) :
          status ? q('r.status = ?', status) : undefined;
        const result = await reader.workflowPage(resource, url, filter);
        if (!result.items.length || (resource !== 'fit_assessments' && resource !== 'needs')) return result;
        const links = resource === 'needs' ? await reader.workflow('entry_needs', q('r.need_id ' + inIds, idsOf(result.items))) : result.items;
        const ids = JSON.stringify([...new Set(links.map(row => row.entry_id))]);
        const entries = await ports.storage.all(q('SELECT id, slug, name, ring, stage, kind FROM entries WHERE id ' + inIds, ids));
        const entriesById = new Map(entries.map(({ id, ...labels }) => [id, labels]));
        return { ...result, items: result.items.map(row => resource === 'fit_assessments' ? { ...row, entry: entriesById.get(row.entry_id) } : {
          ...row, entries: links.filter(link => link.need_id === row.id).map(link => entriesById.get(link.entry_id)).filter(Boolean),
        }) };
      }
      const item = requireItem(await reader.workflowItem(resource, key));
      if (resource !== 'runs') return item;
      const runId = String(item.id);
      const links = q('r.run_id = ?', runId);
      const [runEntries, runSources, reports, proposals, entries, sources] = await Promise.all([
        reader.workflow('run_entries', links), reader.workflow('run_sources', links), reader.workflow('run_reports', links), reader.runProposals(runId),
        ports.storage.all(reader.entrySelect(q('e.id IN (SELECT entry_id FROM run_entries WHERE run_id = ?)', runId))).then(rows => reader.entries(rows)),
        ports.storage.all(reader.sourceSelect(q('s.id IN (SELECT source_id FROM run_sources WHERE run_id = ?)', runId))).then(rows => reader.sources(rows)),
      ]);
      const entriesById = new Map(entries.map(row => [row.id, row]));
      const sourcesById = new Map(sources.map(row => [row.id, row]));
      return { ...item,
        entries: runEntries.map(row => ({ ...row, entry: entriesById.get(row.entry_id) })),
        sources: runSources.map(row => ({ ...row, source: sourcesById.get(row.source_id) })),
        reports,
        proposals,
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
    writer.add(q('UPDATE submissions SET state = CASE WHEN state = ? THEN ? ELSE NULL END, decline_reason = ?, duplicate_of = coalesce(?, duplicate_of), decided_by = ?, decided_at = ? WHERE id = ?', String(submission.state), String(state), reason, duplicate, principal.user, writer.now, key));
    writer.event('submission_' + state, { user_id: String(submission.user_id), visibility: 'signed_in' });
    result = { id: key, state };
  } else if (resource === 'assessments' && key) {
    const item = requireItem(await writer.find('assessments', 'id', key));
    const state = value('assessment_status', input.status);
    if (!state) reject(422, 'A publication status is required');
    const tier = value('visibility', input.visibility ?? item.visibility);
    const arena = String(item.arena_id);
    if (state !== item.status || tier !== item.visibility) {
      if (state === 'published') await rankChanges(writer, key, arena, tier);
      else guardRanking(writer, arena, Number(requireItem(await writer.find('arenas', 'id', arena)).ranking_revision));
    }
    result = await writer.save('assessments', { status: state, visibility: tier }, key);
  } else if (resource === 'private-fields' && key) {
    const { permitted } = privateFieldConfig(ports.env);
    const field = value('slug', input.field);
    if (!permitted.has(String(field))) reject(422, 'Private field is not configured');
    result = await writer.save('entry_fields_private', { ...input, entry_id: key });
  } else if (resource === 'dispositions') {
    const items = input.items ? array(input.items, 40).map(record) : [input];
    if (!items.length) reject(422, 'Select at least one entry');
    result = { items: writer.dispositions(items) };
  } else if (resource === 'triage' && key) {
    const entry = requireItem(await writer.find('entries', 'id', key));
    if (entry.stage !== 'candidate') reject(409, 'Only a candidate can be triaged');
    if (!['tracked', 'archived'].includes(String(input.stage))) reject(422, 'Invalid triage stage');
    result = await writer.save('entries', { stage: input.stage, visibility: input.stage === 'tracked' ? input.visibility ?? 'owner' : 'owner' }, key);
    if (input.stage === 'archived') writer.disposition({ entry_id: key, disposition: 'declined', reason: input.reason ?? null });
  } else if (resource === 'route' && (key ? request.method === 'PATCH' : request.method === 'POST')) {
    ({ result, delivery } = await writer.route(input, key));
  } else if (resource === 'tricks' && key) {
    const existing = requireItem(await reader.workflowItem('tricks', key));
    if (input.entry_id !== undefined && input.entry_id !== existing.entry_id) reject(422, 'A trick belongs to its original entry');
    result = await writer.save('tricks', { trick_status: existing.trick_status, ...input, entry_id: existing.entry_id });
  } else if (['supersede', 'merge'].includes(resource) && key) {
    const entry = requireItem(await writer.find('entries', 'id', key));
    const newer = requireItem(await writer.find('entries', 'id', String(input.newer)));
    if (entry.superseded_by || newer.stage === 'archived') reject(409, 'Supersession requires an unresolved entry and an active replacement');
    const reason = value('note', input.reason ?? null);
    writer.add(insert('supersessions', { older: key, newer: String(newer.id), reason, decided_at: writer.now }));
    const refs = await reader.supersessionRefs(key);
    result = await writer.save('entries', {
      ...(resource === 'merge' ? { stage: 'archived', visibility: 'owner' } : {}),
    }, key);
    if (resource === 'merge') mergeLinks(writer, entry, newer);
    writer.event('superseded', { entry_id: key, replacement_id: String(newer.id), visibility: entry.visibility === newer.visibility ? String(entry.visibility) : 'owner' });
    delivery = writer.id();
    writer.add(insert('notifier_queue', { id: delivery, kind: 'superseded', payload: JSON.stringify({ older: key, newer: newer.id, reason, refs }) }));
  } else if (Object.hasOwn(writable, resource)) {
    result = await writer.save(writable[resource], input, key);
  } else {
    return reject(404, 'Owner route not found');
  }
  const saved = await writer.commit(result, input);
  if (delivery) await deliverRouted(ports, delivery).catch(() => { /* The committed outbox can retry after a delivery error. */ });
  return saved;
}
