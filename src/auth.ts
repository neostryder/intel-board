import { base64url, cookies, escape, hmac, setting, sha256, unbase64 } from './ports';
import type { Clock, Env, HumanCheck, Identity, Principal, Role, Transport } from './ports';

function roleMap(env: Env): Record<string, Role> {
  const parsed = JSON.parse(setting(env, 'SERVICE_TOKENS', '{}')) as Record<string, Role>;
  return Object.assign(Object.create(null), parsed);
}

// The actor is a label, never the Access client ID, so records and responses do not carry the token's identifier.
const service = async (env: Env, subject: string): Promise<Principal | null> => {
  const role = roleMap(env)[subject];
  if (!['ingest', 'reader', 'exporter'].includes(role)) return null;
  const actor = 'svc:' + role + ':' + (await sha256(subject)).slice(0, 8);
  return { tier: role === 'ingest' || role === 'exporter' ? 'owner' : 'signed_in', role, actor };
};
const loopback = (hostname: string) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);

async function user(env: Env, subject: string, email: string): Promise<Principal> {
  const owners = setting(env, 'OWNER_EMAILS').toLowerCase().split(',').map(value => value.trim()).filter(Boolean);
  const id = await sha256(subject);
  return { tier: email && owners.includes(email.toLowerCase()) ? 'owner' : 'signed_in', user: id, actor: id };
}

export function devIdentity(env: Env): Identity {
  if (setting(env, 'LOCAL_DEV') !== 'true') throw new Error('Local identity requires local configuration');
  return {
    async authenticate(request) {
      const origin = new URL(request.url);
      if (!loopback(origin.hostname)) return null;
      const machine = request.headers.get('X-Intel-Dev-Service');
      if (machine) return service(env, machine);
      const subject = request.headers.get('X-Intel-Dev-User');
      return subject ? user(env, subject, request.headers.get('X-Intel-Dev-Email') ?? '') : null;
    },
  };
}

type Jwk = JsonWebKey & { kid?: string };
type Claims = { iss?: string; aud?: string | string[]; exp?: number; nbf?: number; sub?: string; email?: string; common_name?: string; type?: string };
const parse = <T>(part: string): T => JSON.parse(new TextDecoder().decode(unbase64(part))) as T;

export function accessIdentity(env: Env, clock: Clock, transport: Transport): Identity {
  const domain = setting(env, 'ACCESS_TEAM_DOMAIN').toLowerCase();
  const issuer = 'https://' + domain;
  const signInAudience = setting(env, 'ACCESS_SIGN_IN_AUD').trim();
  const ownerAudience = setting(env, 'ACCESS_OWNER_AUD').trim();
  const serviceAudience = setting(env, 'ACCESS_SERVICE_AUD').trim();
  const audiences = [signInAudience, ownerAudience, serviceAudience].filter(Boolean);
  let keys: Jwk[] = [];
  let expires = 0;
  let refreshed = -Infinity;
  let loading: Promise<void> | undefined;

  async function refresh() {
    if (!loading) loading = (async () => {
      refreshed = clock.now().valueOf();
      const response = await transport.fetch(issuer + '/cdn-cgi/access/certs', { redirect: 'manual' });
      if (!response.ok) throw new Error('Key fetch failed');
      const body = await response.json() as { keys: Jwk[] };
      if (!Array.isArray(body.keys)) throw new Error('Invalid key set');
      keys = body.keys;
      expires = refreshed + 300_000;
    })().finally(() => { loading = undefined; });
    return loading;
  }

  return {
    async authenticate(request) {
      const path = new URL(request.url).pathname;
      const ingress = path === '/api/v1/svc' || path.startsWith('/api/v1/svc/');
      const assertion = request.headers.get('Cf-Access-Jwt-Assertion');
      const jwt = assertion ?? (ingress ? null : cookies(request).get('CF_Authorization'));
      if (!jwt || jwt.length > 16_384 || !/^[a-z0-9][a-z0-9.-]+\.[a-z]+$/.test(domain) || new Set(audiences).size !== audiences.length) return null;
      try {
        const parts = jwt.split('.');
        if (parts.length !== 3) return null;
        const [header, payload, signature] = parts;
        const { alg, kid } = parse<{ alg: string; kid: string }>(header);
        const claims = parse<Claims>(payload);
        const now = clock.now().valueOf();
        const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
        const matches = (expected: string) => Boolean(expected) && aud.includes(expected);
        if (alg !== 'RS256' || typeof kid !== 'string' || claims.iss !== issuer || claims.type !== 'app') return null;
        if (ingress) {
          if (!matches(serviceAudience) || matches(signInAudience) || matches(ownerAudience) || claims.sub !== '' || claims.email !== undefined || typeof claims.common_name !== 'string' || !claims.common_name) return null;
        } else {
          if (matches(serviceAudience) || claims.common_name !== undefined || typeof claims.sub !== 'string' || !claims.sub || typeof claims.email !== 'string' || !claims.email) return null;
          const ownerPath = path === '/auth/owner' || path === '/api/v1/owner' || path.startsWith('/api/v1/owner/');
          if (path === '/auth/login' ? !matches(signInAudience) : ownerPath ? !matches(ownerAudience) : !matches(signInAudience) && !matches(ownerAudience)) return null;
        }
        if (typeof claims.exp !== 'number' || claims.exp <= now / 1000 || (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || claims.nbf > now / 1000))) return null;
        if (now >= expires) await refresh();
        let jwk = keys.find(key => key.kid === kid && key.kty === 'RSA');
        if (!jwk && now - refreshed > 5_000) {
          await refresh();
          jwk = keys.find(key => key.kid === kid && key.kty === 'RSA');
        }
        if (!jwk) return null;
        const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
        if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unbase64(signature), new TextEncoder().encode(header + '.' + payload))) return null;
        return ingress ? service(env, claims.common_name!) : user(env, claims.sub!, claims.email!);
      } catch {
        return null;
      }
    },
  };
}

export const noHumanCheck: HumanCheck = { verify: async () => true, widget: () => '' };
export function turnstile(env: Env, transport: Transport): HumanCheck {
  return {
    async verify(token, hostname) {
      if (!token || !setting(env, 'TURNSTILE_SECRET')) return false;
      try {
        const response = await transport.fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
          method: 'POST', redirect: 'manual',
          body: new URLSearchParams({ secret: setting(env, 'TURNSTILE_SECRET'), response: token }),
        });
        const result = await response.json() as { success?: boolean; hostname?: string };
        return response.ok && result.success === true && (result.hostname === hostname || setting(env, 'LOCAL_DEV') === 'true');
      } catch { return false; }
    },
    widget: key => '<div class="cf-turnstile" data-sitekey="' + escape(key) + '"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" defer></script>',
  };
}

let localCookieKey: string | undefined;
export async function humanSession(request: Request, env: Env, clock: Clock, renew = false) {
  let secret = setting(env, 'HUMAN_COOKIE_SECRET');
  if (!secret && setting(env, 'LOCAL_DEV') === 'true' && setting(env, 'IDENTITY') === 'dev-header' && loopback(new URL(request.url).hostname)) {
    localCookieKey ??= base64url(crypto.getRandomValues(new Uint8Array(32)));
    secret = localCookieKey;
  }
  const now = Math.floor(clock.now().valueOf() / 1000);
  const hours = Number(setting(env, 'HUMAN_TTL_HOURS', '12'));
  const ttl = Number.isFinite(hours) && hours > 0 ? Math.floor(hours * 3600) : 43200;
  const [issued, nonce, signature] = (cookies(request).get('intel_human') ?? '').split('.');
  if (!secret || secret.length < 24) return { valid: false, cookie: '' };
  const age = now - Number(issued);
  const expected = nonce && signature ? await hmac(secret, issued + '.' + nonce) : '';
  let difference = (signature?.length ?? 0) ^ expected.length;
  for (let i = 0; i < expected.length; i++) difference |= (signature?.charCodeAt(i) || 0) ^ expected.charCodeAt(i);
  const valid = Boolean(expected) && difference === 0 && age >= 0 && age < ttl;
  if (!renew && (!valid || age < ttl / 2)) return { valid, cookie: '' };
  const value = now + '.' + base64url(crypto.getRandomValues(new Uint8Array(18)));
  return { valid, cookie: 'intel_human=' + value + '.' + await hmac(secret, value) + '; Path=/; Max-Age=' + ttl + '; HttpOnly; Secure; SameSite=Lax' };
}

export function nextPath(value: string | null, request: Request) {
  if (!value?.startsWith('/') || /[\\\u0000-\u0020]/.test(value)) return '/';
  const target = new URL(value, request.url);
  return target.origin === new URL(request.url).origin && !target.pathname.startsWith('//') ? target.pathname + target.search + target.hash : '/';
}

export function isBot(request: Request, env: Env) {
  const trusted = setting(env, 'TRUSTED_BOT_HEADER');
  if (trusted && request.headers.get(trusted) === '1') return true;
  const agent = (request.headers.get('User-Agent') ?? '').toLowerCase();
  return setting(env, 'BOT_UA_ALLOWLIST').split(',').map(value => value.trim().toLowerCase()).some(value => value && agent.includes(value));
}
