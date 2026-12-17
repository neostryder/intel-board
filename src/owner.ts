import type { RequestScope } from './gate';
import { body, page, reject, requireItem } from './http';
import { q, setting } from './ports';
import type { Row } from './ports';
import { Reader, workflowKey, workflowTables } from './read';
import type { WorkflowTable } from './read';
import { guardRanking, rankChanges } from './ranking';
import { array, record, value } from './rules';
import type { Table } from './rules';
import { latestDispositions } from './service';
import { deliverRouted } from './signals';
import { mergeLinks } from './supersession';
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
    if (resource === 'submissions') return page(await reader.submissionQueue(), url);
    if (resource === 'events') return page(await reader.ownerEvents(), url);
    if (resource === 'watchlist' || resource === 'decisions') {
      const latest = await latestDispositions(scope);
      const board = await reader.board();
      const proposals = await reader.workflow('proposals');
      const rows = board.entries.filter(row => {
        const decision = latest.get(row.id);
        return resource === 'watchlist' ? decision?.disposition === 'watching' : !decision || ['watching', 'deferred'].includes(String(decision.disposition)) || (decision.disposition === 'picked' && !proposals.some(proposal => proposal.entry_id === row.id));
      }).map(row => ({ ...row, decision: latest.get(row.id) ?? null, destinations: proposals.filter(proposal => proposal.entry_id === row.id).map(proposal => proposal.destination) }));
      return page(rows, url);
    }
    if (resource === 'candidates') return page((await reader.board()).entries.filter(row => row.stage === 'candidate'), url);
    if (hasWorkflow(resource)) {
      const records = await reader.workflowCollection(resource);
      if (!key) return page(records, url, workflowKey);
      const item = requireItem(records.find(row => workflowKey(row) === key));
      if (resource !== 'runs') return item;
      const [entries, sources, reports, proposals] = await Promise.all([
        reader.workflow('run_entries'), reader.workflow('run_sources'), reader.workflow('run_reports'), reader.runProposals(String(item.id)),
      ]);
      const board = await reader.board();
      const runEntries = entries.filter(row => row.run_id === item.id);
      return { ...item,
        entries: runEntries.map(row => ({ ...row, entry: board.entries.find(entry => entry.id === row.entry_id) })),
        sources: sources.filter(row => row.run_id === item.id).map(row => ({ ...row, source: board.sources.find(source => source.id === row.source_id) })),
        reports: reports.filter(row => row.run_id === item.id),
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
    const permitted = setting(ports.env, 'PRIVATE_FIELDS', 'host-fit,docket-link,leverage-note').split(',');
    const field = value('slug', input.field);
    if (!permitted.includes(String(field))) reject(422, 'Private field is not configured');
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
    const existing = requireItem((await reader.workflowCollection('tricks')).find(row => workflowKey(row) === key));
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
