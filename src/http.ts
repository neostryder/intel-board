import { base64url, problem, sha256, unbase64 } from './ports';
import type { Principal, Row } from './ports';

export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export function reject(status: number, message: string): never { throw new HttpError(status, message); }
export function errorResponse(error: unknown) {
  return error instanceof HttpError ? problem(error.status, error.message) : problem(500, 'The request could not be completed');
}
export async function requestText(request: Request, limit: number) {
  if (Number(request.headers.get('Content-Length')) > limit) reject(413, 'Request body too large');
  const stream = request.body?.getReader();
  if (!stream) return '';
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { value, done } = await stream.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await stream.cancel();
      reject(413, 'Request body too large');
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

export async function body(request: Request, limit = 256_000): Promise<Row> {
  if (!request.headers.get('Content-Type')?.split(';')[0].trim().match(/^application\/json$/i)) reject(415, 'JSON is required');
  const text = await requestText(request, limit);
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Row;
  } catch { reject(400, 'Invalid JSON'); }
  return reject(400, 'A JSON object is required');
}

export async function representation(request: Request, principal: Principal, content: string, type: string, status = 200, cache = false) {
  const headers = new Headers({
    'Content-Type': type,
    'Cache-Control': cache ? 'public, max-age=300' : 'private, no-store',
    Vary: 'Cookie, Cf-Access-Jwt-Assertion, User-Agent',
  });
  if (status === 200 && !principal.user && !principal.role && (request.method === 'GET' || request.method === 'HEAD')) {
    const tag = '"' + await sha256(content) + '"';
    headers.set('ETag', tag);
    if (request.headers.get('If-None-Match')?.split(/,\s*/).includes(tag)) return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === 'HEAD' ? null : content, { status, headers });
}
export function json(request: Request, principal: Principal, value: unknown, status = 200) {
  return representation(request, principal, JSON.stringify(value), 'application/json; charset=utf-8', status);
}

export function page(items: Row[], url: URL, key = (row: Row) => String(row.id)) {
  const limitValue = Number(url.searchParams.get('limit') ?? 50);
  const limit = Number.isSafeInteger(limitValue) ? Math.max(1, Math.min(100, limitValue)) : 50;
  let start = 0;
  const cursor = url.searchParams.get('cursor');
  if (cursor) {
    try {
      const id = new TextDecoder().decode(unbase64(cursor));
      start = items.findIndex(item => key(item) === id) + 1;
      if (!start) reject(400, 'Cursor no longer matches this result');
    } catch { reject(400, 'Cursor no longer matches this result'); }
  }
  return {
    items: items.slice(start, start + limit),
    next_cursor: start + limit < items.length ? base64url(new TextEncoder().encode(key(items[start + limit - 1]))) : null,
    total: items.length,
  };
}
export function requireItem(item: Row | undefined) {
  if (!item) reject(404, 'Record not found');
  return item;
}

export function safeURL(value: string) {
  if (value.length > 2048) reject(422, 'URL is too long');
  let url: URL;
  try { url = new URL(value); } catch { return reject(422, 'A valid URL is required'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) reject(422, 'An HTTP or HTTPS URL is required');
  url.hash = '';
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$|mc_(cid|eid)$)/i.test(name)) url.searchParams.delete(name);
  }
  const video = url.hostname === 'youtu.be' ? url.pathname.slice(1) : ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname) ? url.searchParams.get('v') ?? url.pathname.match(/^\/(?:shorts|embed)\/([^/]+)$/)?.[1] : null;
  if (video && /^[\w-]{11}$/.test(video)) return 'https://www.youtube.com/watch?v=' + video;
  url.searchParams.sort();
  return url.toString();
}

export function words(value: unknown) {
  return new Set(String(value ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
}
export function similarity(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  const common = [...a].filter(word => b.has(word)).length;
  return common / (a.size + b.size - common);
}
export function cosine(a: number[], b: number[]) {
  if (a.length !== b.length || !a.length) return 0;
  const dot = a.reduce((sum, value, index) => sum + value * b[index], 0);
  const magnitude = Math.sqrt(a.reduce((sum, value) => sum + value ** 2, 0) * b.reduce((sum, value) => sum + value ** 2, 0));
  return magnitude ? dot / magnitude : 0;
}
