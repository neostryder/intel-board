import { adapters } from './adapters';
import type { Adapters } from './adapters';
import { humanSession, isBot, nextPath } from './auth';
import { errorResponse, requestText } from './http';
import { cookies, escape, problem, q, setting, sha256 } from './ports';
import type { Env, Principal } from './ports';

const publicPrincipal: Principal = { tier: 'public' };
const secure = (response: Response, cookie = '') => {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  headers.set('Referrer-Policy', 'same-origin');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (cookie) {
    headers.append('Set-Cookie', cookie);
    headers.set('Cache-Control', 'private, no-store');
  }
  return new Response(response.body, { status: response.status, headers });
};

let lastEnv: Env | undefined;
let lastAdapters: Adapters | undefined;
export function context(env: Env) {
  if (env !== lastEnv || !lastAdapters) {
    lastAdapters = adapters(env);
    lastEnv = env;
  }
  return lastAdapters;
}

export interface RequestScope {
  request: Request;
  url: URL;
  ports: Adapters;
  principal: Principal;
  meta: boolean;
}

function interstitial(ports: Adapters, next: string, failed = false) {
  const name = escape(setting(ports.env, 'SITE_NAME', 'Intel'));
  const widget = ports.human.widget(setting(ports.env, 'TURNSTILE_SITE_KEY'));
  return new Response(`<!doctype html><html lang="en" data-theme="dark" data-style="simple"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Verify access | ${name}</title><link rel="stylesheet" href="/tokens.css"><link rel="stylesheet" href="/app.css"></head><body><main class="gate panel"><h1>${name}</h1><p>Verify access to open the board.</p>${failed ? '<p role="alert">Verification failed. Please try again.</p>' : ''}<form method="post" action="/__human/verify"><input type="hidden" name="next" value="${escape(next)}">${widget}<button type="submit">Open the board</button></form><p><a href="/auth/login?next=${encodeURIComponent(next)}">Sign in</a></p></main></body></html>`, {
    status: failed ? 403 : 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

async function verify(request: Request, ports: Adapters) {
  if (request.method !== 'POST') return problem(405, 'Verification requires POST');
  const url = new URL(request.url);
  if (request.headers.get('Origin') && request.headers.get('Origin') !== url.origin) return problem(403, 'Origin denied');
  const hash = await sha256(request.headers.get('CF-Connecting-IP') ?? 'local');
  if (!await ports.rate.consume('verify:' + hash, 60_000, 12)) return problem(429, 'Verification limit reached');
  const raw = await requestText(request, 4096);
  const data = new URLSearchParams(raw);
  const next = nextPath(data.get('next'), request);
  if (!await ports.human.verify(data.get('cf-turnstile-response') ?? '', url.hostname)) return interstitial(ports, next, true);
  const session = await humanSession(request, ports.env, ports.clock, true);
  if (!session.cookie) return problem(503, 'Human verification is unavailable');
  return secure(new Response(null, { status: 303, headers: { Location: next } }), session.cookie);
}

export async function gate(request: Request, env: Env, route: (scope: RequestScope) => Promise<Response>) {
  try {
    const ports = context(env);
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname === '/__human/verify') return secure(await verify(request, ports));
    if (pathname === '/tokens.css' || pathname === '/app.css' || /^\/fonts\/[a-z0-9-]+\.woff2$/.test(pathname)) {
      return secure(await (env.ASSETS?.fetch(request) ?? problem(404, 'Asset not found')));
    }
    const identity = await ports.identity.authenticate(request);
    if (identity?.user) await ports.storage.batch([q(
      'INSERT INTO users (id, created_at) VALUES (?, ?) ON CONFLICT(id) DO NOTHING',
      identity.user, ports.clock.now().toISOString(),
    )]);
    if (pathname === '/auth/login' || pathname === '/auth/owner') {
      const owner = pathname === '/auth/owner';
      if (owner && request.method !== 'GET') return secure(problem(405, 'Owner sign-in requires GET', { Allow: 'GET' }));
      if (!identity?.user) return secure(problem(401, 'Verified sign-in required'));
      if (owner && identity.tier !== 'owner') return secure(problem(403, 'Owner access is required'));
      return secure(new Response(null, { status: 303, headers: { Location: nextPath(url.searchParams.get('next'), request), 'Cache-Control': 'no-store' } }));
    }
    if (pathname === '/auth/logout') {
      if (request.method !== 'POST') return secure(problem(405, 'Logout requires POST', { Allow: 'POST' }));
      if (request.headers.get('Origin') !== url.origin || request.headers.get('Sec-Fetch-Site') === 'cross-site') return secure(problem(403, 'Origin denied'));
      const logout = setting(env, 'LOCAL_DEV') === 'true' ? '/' : '/cdn-cgi/access/logout';
      const headers = new Headers({ Location: logout, 'Cache-Control': 'no-store', 'Clear-Site-Data': '"storage"' });
      for (const name of ['intel_human', 'CF_Authorization']) {
        if (cookies(request).has(name)) headers.append('Set-Cookie', name + '=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax');
      }
      return secure(new Response(null, { status: 303, headers }));
    }
    const svc = pathname === '/api/v1/svc' || pathname.startsWith('/api/v1/svc/');
    if (svc && !identity?.role) return secure(problem(401, 'Service authentication required'));
    if (identity && !['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      const origin = request.headers.get('Origin');
      if (origin && origin !== url.origin) return secure(problem(403, 'Origin denied'));
      if (!identity.role && !origin && request.headers.get('Sec-Fetch-Site') === 'cross-site') return secure(problem(403, 'Origin denied'));
    }
    if (identity) {
      const response = await route({ request, url, ports, principal: identity, meta: false });
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'private, no-store');
      return secure(new Response(response.body, { status: response.status, headers }));
    }
    if (pathname === '/api/v1/me/feed.atom' && url.searchParams.has('token')) {
      return secure(await route({ request, url, ports, principal: publicPrincipal, meta: false }));
    }
    if (isBot(request, env)) return secure(await route({ request, url, ports, principal: publicPrincipal, meta: true }));
    const session = await humanSession(request, env, ports.clock);
    if (!session.valid) {
      if (pathname.startsWith('/api/') || pathname === '/mcp') return secure(problem(403, 'Human verification required', undefined, true));
      return secure(interstitial(ports, nextPath(pathname + url.search, request)));
    }
    return secure(await route({ request, url, ports, principal: publicPrincipal, meta: false }), session.cookie);
  } catch (error) {
    return secure(errorResponse(error));
  }
}
