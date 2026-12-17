import { accountRoute, atom } from './account';
import { discovery } from './discovery';
import { mcp } from './mcp';
import { serviceExport } from './export';
import { context, gate } from './gate';
import { scheduledExport, signals } from './signals';
import type { RequestScope } from './gate';
import { errorResponse, json, reject } from './http';
import { ownerRoute } from './owner';
import { publicRead } from './reads';
import { Reader } from './read';
import { serviceRead, serviceWrite } from './service';
import { privateFieldConfig } from './vocab';
import { ports } from './adapters';
import { setting } from './ports';
import type { Env, ScheduledContext } from './ports';

export async function route(scope: RequestScope): Promise<Response> {
  const { request, url, principal, ports } = scope;
  const read = ['GET', 'HEAD'].includes(request.method);
  const reader = new Reader(ports.storage, principal, principal.tier === 'owner' ? privateFieldConfig(ports.env).chips : undefined);
  try {
    if (url.pathname === '/api/v1/me/feed.atom' && read && !scope.meta) return await atom(scope);
    if (url.pathname === '/mcp') {
      if (principal.role) reject(401, 'Use the service MCP ingress');
      return await mcp(scope);
    }
    if (url.pathname === '/api/v1/svc/mcp') {
      if (!principal.role) reject(401, 'Service authentication required');
      return await mcp(scope);
    }
    if (read && !url.pathname.startsWith('/api/')) {
      const document = await discovery(scope, reader);
      if (document) return document;
    }
    if (scope.meta) reject(404, 'Route not found');
    if (url.pathname.startsWith('/api/v1/')) {
      const path = url.pathname.slice('/api/v1/'.length).split('/').filter(Boolean).map(decodeURIComponent);
      const [group, resource, key] = path;
      if ((group === 'owner' || group === 'svc') && !url.pathname.startsWith('/api/v1/' + group + '/')) reject(404, 'Route not found');
      let output: unknown;
      if (group === 'svc' && path.length <= 3 && resource) {
        if (read && !key) output = resource === 'export' ? await serviceExport(scope) : await serviceRead(scope, resource);
        else if (['POST', 'PATCH', 'PUT'].includes(request.method)) output = await serviceWrite(scope, resource, key);
        else reject(405, 'Method is not supported');
      } else if (group === 'me' && path.length <= 3) {
        output = await accountRoute(scope, reader, resource, key);
      } else if (group === 'owner' && resource && path.length <= 3) {
        output = await ownerRoute(scope, reader, resource, key);
      } else if (path.length <= 2 && read) {
        output = await publicRead(scope, reader, path);
      } else reject(404, 'Route not found');
      return json(request, principal, output);
    }
    if (/^\/(?:api|auth|__human)(?:\/|$)/.test(url.pathname)) reject(404, 'Route not found');
    if (!read) reject(405, 'Method is not supported');
    return await (ports.env.ASSETS?.fetch(request) ?? Promise.resolve(new Response('Page not found', { status: 404 })));
  } catch (error) {
    return errorResponse(error);
  }
}

export default {
  fetch(request: Request, env: Env) { return gate(request, env, route); },
  scheduled(event: { cron?: string }, env: Env, schedule: ScheduledContext) {
    const adapters = context(env);
    const task = event.cron === setting(env, 'EXPORT_CRON', '2 * * * *') ? scheduledExport(adapters) : signals(adapters);
    ports.schedule.select(setting(env, 'SCHEDULE', 'worker'), schedule).enqueue(task);
  },
};
