import { describe, expect, it } from 'vitest';
import { accessIdentity, devIdentity, humanSession, nextPath } from '../src/auth';
import { fixedClock, base64url } from '../src/ports';
import { accessSigner, fixture } from './fixture';
import { ports } from '../src/adapters';
import worker from '../src/worker';

const origin = 'https://example.com';
const clock = fixedClock(new Date('2026-01-01T00:00:00Z'));
const env = { ACCESS_TEAM_DOMAIN: 'team.example', ACCESS_SIGN_IN_AUD: 'board', ACCESS_OWNER_AUD: 'owner', ACCESS_SERVICE_AUD: 'service', SERVICE_TOKENS: '{"worker":"ingest"}', OWNER_EMAILS: 'owner@example.com' };

describe('identity and human access', () => {
  it('verifies signed claims, rejects invalid claims, and maps the service role', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    const key = { ...await crypto.subtle.exportKey('jwk', pair.publicKey), kid: 'key' };
    let fetches = 0;
    const identity = accessIdentity(env, clock, { async fetch(_url, init) { expect(init?.redirect).not.toBe('error'); fetches++; return Response.json({ keys: [key] }); } });
    const encode = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));
    async function request(claims: Record<string, unknown>, tamper = false) {
      const service = claims.common_name !== undefined;
      const token = encode({ alg: 'RS256', kid: 'key' }) + '.' + encode({
        type: 'app', iss: 'https://team.example', aud: [service ? 'service' : 'board'], sub: '', exp: clock.now().valueOf() / 1000 + 600, ...claims,
      });
      const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(token)));
      if (tamper) signature[0] ^= 1;
      return identity.authenticate(new Request(origin + (service ? '/api/v1/svc/mcp' : '/'), { headers: { 'Cf-Access-Jwt-Assertion': token + '.' + base64url(signature) } }));
    }
    expect(await request({ sub: 'person', email: 'owner@example.com' })).toMatchObject({ tier: 'owner' });
    expect(await request({ sub: 'person', email: 'member@example.com' })).toMatchObject({ tier: 'signed_in' });
    expect(await request({ common_name: 'worker' })).toMatchObject({ role: 'ingest' });
    const principal = await request({ common_name: 'worker' });
    expect(principal?.actor).toMatch(/^svc:ingest:[0-9a-f]{8}$/);
    expect(principal?.actor).not.toContain('worker');
    expect(await request({ common_name: 'unknown' })).toBeNull();
    expect(await request({ common_name: 'worker', aud: 'elsewhere' })).toBeNull();
    expect(await request({ common_name: 'worker', exp: 0 })).toBeNull();
    expect(await request({ common_name: 'worker', nbf: 2e9 })).toBeNull();
    expect(await request({ common_name: 'worker' }, true)).toBeNull();
    expect(fetches).toBe(1);
  });

  it('restricts local credentials and redirect paths', async () => {
    expect(() => devIdentity({})).toThrow();
    const identity = devIdentity({ ...env, LOCAL_DEV: 'true' });
    expect(await identity.authenticate(new Request(origin, { headers: { 'X-Intel-Dev-Service': 'worker' } }))).toBeNull();
    for (const target of ['//example.net', '/\\example.net', 'https://example.net', '/\n/example.net']) expect(nextPath(target, new Request(origin))).toBe('/');
    expect(nextPath('/e/sample?x=1', new Request(origin))).toBe('/e/sample?x=1');
  });

  it('binds signed application assertions to their principal and ingress', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    const key = { ...await crypto.subtle.exportKey('jwk', pair.publicKey), kid: 'key' };
    const identity = accessIdentity({ ...env, ACCESS_SIGN_IN_AUD: 'board', ACCESS_OWNER_AUD: 'owner', ACCESS_SERVICE_AUD: 'service' }, clock, { async fetch() { return Response.json({ keys: [key] }); } });
    const encode = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));
    async function authenticate(path: string, claims: Record<string, unknown>, cookie = false) {
      const token = encode({ alg: 'RS256', kid: 'key' }) + '.' + encode({ type: 'app', iss: 'https://team.example', exp: clock.now().valueOf() / 1000 + 600, ...claims });
      const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(token));
      const signed = token + '.' + base64url(new Uint8Array(signature));
      return identity.authenticate(new Request(origin + path, { headers: cookie ? { Cookie: 'CF_Authorization=' + signed } : { 'Cf-Access-Jwt-Assertion': signed } }));
    }
    const service = { sub: '', common_name: 'worker' };
    const human = { sub: 'person', email: 'owner@example.com' };
    expect(await authenticate('/api/v1/svc/mcp', { ...service, aud: ['board'] })).toBeNull();
    expect(await authenticate('/api/v1/svc/mcp', { ...service, aud: ['service'] })).toMatchObject({ role: 'ingest' });
    expect(await authenticate('/api/v1/svc/mcp', { ...service, aud: ['service'] }, true)).toBeNull();
    expect(await authenticate('/api/v1/svc/mcp', { ...service, aud: ['service'], sub: 'person' })).toBeNull();
    expect(await authenticate('/api/v1/svc/mcp', { ...service, aud: ['service'], type: 'org' })).toBeNull();
    expect(await authenticate('/api/v1/owner/events', { ...human, aud: ['board'] })).toBeNull();
    expect(await authenticate('/api/v1/owner/events', { ...human, aud: ['owner'] })).toMatchObject({ tier: 'owner' });
    expect(await authenticate('/auth/login', { ...human, aud: ['owner'] })).toBeNull();
    expect(await authenticate('/auth/login', { ...human, aud: ['board'] })).toMatchObject({ tier: 'owner' });
    expect(await authenticate('/auth/owner', { ...human, aud: ['board'] }, true)).toBeNull();
    expect(await authenticate('/auth/owner', { ...human, aud: ['owner'] }, true)).toMatchObject({ tier: 'owner' });
    expect(await authenticate('/auth/owner', { ...service, aud: ['service'] })).toBeNull();
    expect(await authenticate('/mcp', { ...human, aud: ['board'], iss: 'https://wrong.example' })).toBeNull();
    expect(await authenticate('/mcp', { ...human, aud: ['board'] }, true)).toMatchObject({ tier: 'owner' });
    expect(await authenticate('/mcp', { ...human, aud: ['owner'] }, true)).toMatchObject({ tier: 'owner' });
  });

  it('completes the owner sign-in hop with an owner Access cookie and a same-origin next path', async () => {
    const f = fixture();
    const { jwk, sign } = await accessSigner('owner-hop');
    ports.transport.register('owner-hop-fixture', () => ({ async fetch() { return Response.json({ keys: [jwk] }); } }));
    Object.assign(f.env, env, { IDENTITY: 'access', CLOCK: 'system', LOCAL_DEV: 'false', TRANSPORT: 'owner-hop-fixture' });
    const claims = { sub: 'person', email: 'owner@example.com', exp: Date.now() / 1000 + 600 };
    const request = (next: string, token: string) => worker.fetch(new Request(origin + '/auth/owner?next=' + encodeURIComponent(next), {
      headers: { Cookie: 'CF_Authorization=' + token },
    }), f.env);
    const owner = await sign({ ...claims, aud: ['owner'] });
    const next = '/runs?limit=1';
    const response = await request(next, owner);
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe(next);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const external = await request('//example.net/runs', owner);
    expect(external.status).toBe(303);
    expect(external.headers.get('Location')).toBe('/');
    expect((await request(next, await sign({ ...claims, aud: ['board'] }))).status).toBe(401);
    expect((await request(next, await sign({ ...claims, aud: ['owner'], email: 'member@example.com' }))).status).toBe(403);
    expect((await worker.fetch(new Request(origin + '/auth/owner'), f.env)).status).toBe(401);
  });

  it('allows the owner sign-in hop with loopback development credentials', async () => {
    const f = fixture();
    const local = await f.request('/auth/owner?next=%2Fruns', 'owner');
    expect(local.status).toBe(303);
    expect(local.headers.get('Location')).toBe('/runs');
    expect((await f.request('/auth/owner', 'seed')).status).toBe(401);
    const post = await f.request('/auth/owner', 'owner', 'POST');
    expect(post.status).toBe(405);
    expect(post.headers.get('Allow')).toBe('GET');
    expect(await (await f.request('/robots.txt', 'bot')).text()).toContain('Disallow: /auth/owner\n');
  });

  it('verifies, rotates, and expires session cookies', async () => {
    const config = { HUMAN_COOKIE_SECRET: 'local-fixture-secret-for-tests' };
    const start = new Request(origin);
    expect((await humanSession(start, config, clock)).valid).toBe(false);
    const { cookie } = await humanSession(start, config, clock, true);
    expect(cookie).toContain('HttpOnly; Secure; SameSite=Lax');
    const withCookie = new Request(origin, { headers: { Cookie: cookie.split(';')[0] } });
    expect(await humanSession(withCookie, config, clock)).toEqual({ valid: true, cookie: '' });
    const later = fixedClock(new Date('2026-01-01T07:00:00Z'));
    expect((await humanSession(withCookie, config, later)).cookie).toContain('intel_human=');
    expect((await humanSession(withCookie, config, fixedClock(new Date('2026-01-01T12:00:00Z')))).valid).toBe(false);
  });

  it('uses an in-memory human signing key only for explicit loopback development', async () => {
    const config = { LOCAL_DEV: 'true', IDENTITY: 'dev-header' };
    const local = new Request('http://localhost');
    const { cookie } = await humanSession(local, config, clock, true);
    expect(cookie).toContain('intel_human=');
    const session = new Request(local.url, { headers: { Cookie: cookie.split(';')[0] } });
    expect((await humanSession(session, config, clock)).valid).toBe(true);
    expect((await humanSession(new Request(origin), config, clock, true)).cookie).toBe('');
    expect((await humanSession(local, {}, clock, true)).cookie).toBe('');
  });

  it('refreshes an expired key set and accepts a rotated signing key', async () => {
    const { jwk: older, sign: oldSign } = await accessSigner('old');
    const { jwk: rotated, sign: newSign } = await accessSigner('rotated');
    let now = clock.now().valueOf();
    let keys = [older];
    let fetches = 0;
    const identity = accessIdentity(env, { now: () => new Date(now), id: clock.id }, { async fetch(_url, init) { expect(init?.redirect).not.toBe('error'); fetches++; return Response.json({ keys }); } });
    const claims = { sub: 'sample-person', email: 'member@example.com', aud: ['unrelated', 'board'], exp: now / 1000 + 1200 };
    const read = (token: string) => identity.authenticate(new Request(origin, { headers: { 'Cf-Access-Jwt-Assertion': token } }));
    const original = await oldSign(claims);
    expect(await read(original)).toMatchObject({ tier: 'signed_in' });
    keys = [older, rotated];
    now += 6000;
    const current = await newSign(claims);
    expect(await read(current)).toMatchObject({ tier: 'signed_in' });
    expect(fetches).toBe(2);
    keys = [rotated];
    now += 300_001;
    expect(await read(original)).toBeNull();
    expect(await read(current)).toMatchObject({ tier: 'signed_in' });
    expect(fetches).toBe(3);
  });

  it('rejects failed Turnstile checks and limits attempts by caller', async () => {
    const f = fixture();
    let hostname = 'example.com';
    let calls = 0;
    ports.transport.register('turnstile-fixture', () => ({ async fetch(_url, init) {
      expect(init?.redirect).not.toBe('error');
      calls++;
      return Response.json({ success: true, hostname });
    } }));
    Object.assign(f.env, { IDENTITY: 'access', CLOCK: 'system', LOCAL_DEV: 'false', HUMAN_CHECK: 'turnstile', TRANSPORT: 'turnstile-fixture', TURNSTILE_SECRET: 'fixture-only' });
    const verify = (address: string) => worker.fetch(new Request('http://localhost/__human/verify', {
      method: 'POST', headers: { Origin: 'http://localhost', 'CF-Connecting-IP': address }, body: new URLSearchParams({ 'cf-turnstile-response': 'fixture' }),
    }), f.env);
    for (let attempt = 0; attempt < 12; attempt++) {
      const blocked = await verify('192.0.2.10');
      expect(blocked.status).toBe(403);
      expect(blocked.headers.has('Set-Cookie')).toBe(false);
    }
    expect((await verify('192.0.2.10')).status).toBe(429);
    expect(calls).toBe(12);
    hostname = 'localhost';
    const passed = await verify('192.0.2.11');
    expect(passed.status).toBe(303);
    expect(passed.headers.get('Set-Cookie')).toContain('HttpOnly; Secure; SameSite=Lax');
  });
});
