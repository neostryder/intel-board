import { readFileSync } from 'node:fs';
import { ports } from '../src/adapters';
import { base64url, q } from '../src/ports';
import type { Env, Row } from '../src/ports';
import worker from '../src/worker';
import { sqlite } from './sqlite';

export const id = (number: number) => String(number).padStart(26, '0');
const sample = readFileSync(new URL('../seed/sample.sql', import.meta.url), 'utf8');
const index = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
export type Caller = 'guest' | 'member' | 'other' | 'owner' | 'bot' | 'fresh' | 'seed' | 'backup' | 'reader';
let instance = 0;

export async function accessSigner(kid: string) {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...await crypto.subtle.exportKey('jwk', pair.publicKey), kid };
  const encode = (data: unknown) => base64url(new TextEncoder().encode(JSON.stringify(data)));
  return { jwk, async sign(claims: Row) {
    const token = encode({ alg: 'RS256', kid }) + '.' + encode({ iss: 'https://team.example', type: 'app', ...claims });
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(token));
    return token + '.' + base64url(new Uint8Array(signature));
  } };
}
export function fixture() {
  const { db, storage } = sqlite();
  db.exec(sample);
  db.exec("UPDATE entries SET summary = summary || ' CANARY_PUBLIC_INTEL' WHERE slug = 'amber-loom';");
  const key = 'fixture-' + ++instance;
  ports.storage.register(key, () => storage);
  const env: Env = {
    STORAGE: key, CLOCK: 'fixed', FIXED_TIME: '2026-12-17T12:00:00Z', LOCAL_DEV: 'true', IDENTITY: 'dev-header',
    SITE_ORIGIN: 'http://localhost', OWNER_EMAILS: 'owner@example.com', HUMAN_CHECK: 'none',
    HUMAN_COOKIE_SECRET: 'local-fixture-secret-for-tests', BOT_UA_ALLOWLIST: 'previewbot',
    SERVICE_TOKENS: '{"seed":"ingest","backup":"exporter","reader":"reader"}',
    ASSETS: { async fetch() { return new Response(index, { headers: { 'Content-Type': 'text/html' } }); } },
  };
  let cookie = '';
  let operation = 0;
  const account = new Set(['member', 'other', 'owner']);
  async function request(path: string, caller: Caller = 'guest', method = 'GET', data?: Row, init?: HeadersInit) {
    if (caller === 'guest' && !cookie) {
      const verified = await worker.fetch(new Request('http://localhost/__human/verify', { method: 'POST', body: 'next=/' }), env);
      cookie = verified.headers.get('Set-Cookie')?.split(';')[0] ?? '';
    }
    const headers = new Headers(init);
    if (caller === 'guest') headers.set('Cookie', cookie);
    if (caller === 'bot') headers.set('User-Agent', 'fixture previewbot');
    if (account.has(caller)) {
      headers.set('X-Intel-Dev-User', 'sample-' + caller);
      headers.set('X-Intel-Dev-Email', caller + '@example.com');
    }
    if (['seed', 'backup', 'reader'].includes(caller)) headers.set('X-Intel-Dev-Service', caller);
    if (caller === 'seed' && !['GET', 'HEAD'].includes(method) && !headers.has('Idempotency-Key')) headers.set('Idempotency-Key', 'fixture-' + ++operation);
    if (data) headers.set('Content-Type', 'application/json');
    return worker.fetch(new Request('http://localhost' + path, { method, headers, body: data ? JSON.stringify(data) : undefined }), env);
  }

  const get = async (path: string, caller?: Caller) => (await request(path, caller)).json() as Promise<Row>;
  const rpc = (name: string, args: Row, caller?: Caller) => request('/mcp', caller, 'POST', { jsonrpc: '2.0', method: 'tools/call', id: 1, params: { name, arguments: args } });
  return { env, db, storage, request, get, rpc, q };
}
