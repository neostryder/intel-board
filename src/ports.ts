export type Value = string | number | boolean | null | ArrayBuffer;
export type Row = Record<string, unknown>;
export type Query = { sql: string; values: Value[] };

export interface Storage {
  all<T extends Row = Row>(query: Query): Promise<T[]>;
  batch(queries: Query[]): Promise<void>;
}

interface D1Statement {
  bind(...values: Value[]): D1Statement;
  all<T extends Row>(): Promise<{ results: T[] }>;
}

export interface D1 {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<unknown>;
}

export interface Assets { fetch(request: Request): Promise<Response> }
export interface Env { [key: string]: string | Assets | D1 | undefined; DB?: D1; ASSETS?: Assets }
export interface Clock { now(): Date; id(): string }
export type Tier = 'public' | 'signed_in' | 'owner';
export type Role = 'ingest' | 'reader' | 'exporter';
export interface Principal { tier: Tier; user?: string; role?: Role; actor?: string }
export interface Identity { authenticate(request: Request): Promise<Principal | null> }
export interface HumanCheck { verify(token: string, hostname: string): Promise<boolean>; widget(key: string): string }
export interface Scanner { scan(text: string): Promise<{ verdict: 'clear' | 'flagged'; score: number }> }
export interface Embedder { embed(text: string): Promise<number[] | null> }
export interface Notifier { notify(payload: Row): Promise<void> }
export interface Exporter { deliver(payload: Row, deliveryKey?: string): Promise<void> }
export interface RateLimit { consume(key: string, window: number, limit: number): Promise<boolean> }
export interface Transport { fetch(input: string, init?: RequestInit): Promise<Response> }
export interface Schedule { enqueue(task: Promise<unknown>): void }
export interface ScheduledContext { waitUntil(task: Promise<unknown>): void }

export const q = (sql: string, ...values: Value[]): Query => ({ sql, values });
export function registry<T, C>() {
  const factories = new Map<string, (context: C) => T>();
  return {
    register(name: string, factory: (context: C) => T) { factories.set(name, factory); },
    select(name: string, context: C): T {
      const factory = factories.get(name);
      if (!factory) throw new Error('Unknown configured adapter');
      return factory(context);
    },
  };
}

export function setting(env: Env, name: string, fallback = '') {
  return typeof env[name] === 'string' ? env[name] : fallback;
}

export function d1Storage(db: D1): Storage {
  const statement = (query: Query) => db.prepare(query.sql).bind(...query.values);
  return {
    async all<T extends Row>(query: Query) { return (await statement(query).all<T>()).results; },
    async batch(queries) { if (queries.length) await db.batch(queries.map(statement)); },
  };
}

const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function ulid(now: number, entropy: Uint8Array) {
  let time = BigInt(now);
  let id = '';
  for (let i = 0; i < 10; i++) {
    id = alphabet[Number(time & 31n)] + id;
    time >>= 5n;
  }
  let random = 0n;
  for (const byte of entropy) random = (random << 8n) | BigInt(byte);
  for (let i = 15; i >= 0; i--) id += alphabet[Number((random >> BigInt(i * 5)) & 31n)];
  return id;
}

export const systemClock: Clock = {
  now: () => new Date(),
  id: () => ulid(Date.now(), crypto.getRandomValues(new Uint8Array(10))),
};

export function fixedClock(at: Date): Clock {
  let counter = 0n;
  return {
    now: () => new Date(at),
    id() {
      const bytes = new Uint8Array(10);
      new DataView(bytes.buffer).setBigUint64(2, ++counter);
      return ulid(at.valueOf(), bytes);
    },
  };
}

export async function sha256(value: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function unbase64(value: string) {
  if (!/^[\w-]+$/.test(value)) throw new Error('Invalid encoding');
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
}

export async function hmac(secret: string, text: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text))));
}

export const escape = (text: unknown) => String(text ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char] ?? char);

export function cookies(request: Request) {
  return new Map((request.headers.get('Cookie') ?? '').split(';').map(cookie => {
    const [key, ...value] = cookie.trim().split('=');
    return [key, value.join('=')] as const;
  }));
}

export function problem(status: number, title: string, headers?: HeadersInit, verification = false) {
  return new Response(JSON.stringify({ type: 'about:blank', title, status, ...(verification ? { verification: '/__human/verify' } : {}) }), {
    status, headers: { ...Object.fromEntries(new Headers(headers)), 'Content-Type': 'application/problem+json', 'Cache-Control': 'no-store' },
  });
}
