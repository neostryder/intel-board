import type { RequestScope } from './gate';
import { body, HttpError, json, reject } from './http';
import type { Row } from './ports';
import { Reader } from './read';
import { publicRead } from './reads';
import { record } from './rules';
import { serviceRead, serviceWrite } from './service';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26'];
const string = { type: 'string' };
const object = { type: 'object' };
const tools = {
  search_entries: { description: 'Search entries using the caller tier.', properties: { q: string, limit: { type: 'integer' } }, required: ['q'] },
  get_entry: { description: 'Read an entry dossier by slug.', properties: { slug: string }, required: ['slug'] },
  list_arenas: { description: 'List visible arenas.', properties: { cursor: string }, required: [] },
  get_arena: { description: 'Read a visible arena and its assessment history.', properties: { slug: string }, required: ['slug'] },
  compare: { description: 'Compare two to four visible entries.', properties: { entries: { type: 'array', items: string, minItems: 2, maxItems: 4 } }, required: ['entries'] },
  recent_changes: { description: 'Read visible changes after a date.', properties: { since: string }, required: [] },
  upsert_entry: { description: 'Create or update an entry.', properties: { entry: object }, required: ['entry'], write: 'entries' },
  add_sighting: { description: 'Attach a sighting to an entry and source.', properties: { sighting: object }, required: ['sighting'], write: 'sightings' },
  post_assessment: { description: 'Append a draft assessment.', properties: { assessment: object }, required: ['assessment'], write: 'assessments' },
  list_pending_submissions: { description: 'List owner-approved submissions.', properties: { cursor: string }, required: [], write: 'pending-submissions' },
  mark_submission_assessed: { description: 'Link an approved submission to an entry.', properties: { id: string, resulting_entry_id: string, run_id: string }, required: ['id', 'resulting_entry_id'], write: 'assessed' },
};
type Tool = keyof typeof tools;

export async function mcp(scope: RequestScope) {
  const { request, principal, url, ports } = scope;
  if (scope.meta) reject(404, 'Route not found');
  if (request.method !== 'POST') reject(405, 'MCP accepts POST');
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) reject(403, 'Origin denied');
  const protocol = request.headers.get('MCP-Protocol-Version');
  if (protocol && !versions.includes(protocol)) reject(400, 'Unsupported protocol version');
  const packet = await body(request);
  const id = packet.id;
  const send = (result: Row) => json(request, principal, { jsonrpc: '2.0', id: id ?? null, ...result });
  const error = (code: number, message: string) => send({ error: { code, message } });
  if (packet.jsonrpc !== '2.0' || typeof packet.method !== 'string' || (id !== undefined && typeof id !== 'string' && typeof id !== 'number')) return error(-32600, 'Invalid request');
  if (id === undefined) return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  try {
    const params = record(packet.params ?? {});
    if (packet.method === 'initialize') return send({ result: {
      protocolVersion: versions.includes(String(params.protocolVersion)) ? params.protocolVersion : versions[0],
      serverInfo: { name: 'intel', version: '1.0.0' }, capabilities: { tools: {} },
    } });
    if (packet.method === 'ping') return send({ result: {} });
    if (packet.method === 'tools/list') return send({ result: { tools: Object.entries(tools).flatMap(([name, tool]) =>
      'write' in tool && principal.role !== 'ingest' ? [] : [{ name, description: tool.description, inputSchema: { type: 'object', additionalProperties: false, properties: tool.properties, required: tool.required } }],
    ) } });
    if (packet.method !== 'tools/call') return error(-32601, 'Method not found');
    const name = String(params.name) as Tool;
    if (!Object.hasOwn(tools, name)) return error(-32602, 'Unknown tool');
    const tool = tools[name];
    if ('write' in tool && principal.role !== 'ingest') return error(-32602, 'Tool unavailable');
    const args = record(params.arguments ?? {});
    if (tool.required.some(key => args[key] === undefined) || Object.keys(args).some(key => !Object.hasOwn(tool.properties, key))) return error(-32602, 'Invalid tool arguments');
    const alternate = new URL(url);
    for (const key of ['q', 'since', 'cursor', 'limit']) if (typeof args[key] === 'string' || typeof args[key] === 'number') alternate.searchParams.set(key, String(args[key]));
    if (Array.isArray(args.entries)) for (const key of args.entries) if (typeof key === 'string') alternate.searchParams.append('entries', key);
    let result: unknown;
    const reader = new Reader(ports.storage, principal);
    const call = { ...scope, url: alternate };
    if (name === 'search_entries') result = await publicRead(call, reader, ['search']);
    else if (name === 'get_entry') result = await publicRead(call, reader, ['entries', String(args.slug)]);
    else if (name === 'get_arena') result = await publicRead(call, reader, ['arenas', String(args.slug)]);
    else if (name === 'list_arenas') result = await publicRead(call, reader, ['arenas']);
    else if (name === 'compare') result = await publicRead(call, reader, ['compare']);
    else if (name === 'recent_changes') result = await publicRead(call, reader, ['changes']);
    else if (name === 'list_pending_submissions') result = await serviceRead(call, 'pending-submissions');
    else if ('write' in tool) {
      const key = name === 'mark_submission_assessed' ? String(args.id) : undefined;
      const input = key ? { resulting_entry_id: args.resulting_entry_id, ...(args.run_id ? { run_id: args.run_id } : {}) } : record(args[tool.required[0]]);
      alternate.pathname = '/api/v1/svc/' + tool.write + (key ? '/' + encodeURIComponent(key) : '');
      result = await serviceWrite(call, tool.write, key, input);
    }
    return send({ result: { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result } });
  } catch (errorValue) {
    return error(errorValue instanceof HttpError ? -32602 : -32603, errorValue instanceof HttpError ? errorValue.message : 'Tool execution failed');
  }
}
