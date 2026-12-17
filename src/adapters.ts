import { accessIdentity, devIdentity, noHumanCheck, turnstile } from './auth';
import { d1Storage, fixedClock, hmac, q, registry, setting, systemClock } from './ports';
import type { Clock, Embedder, Env, Exporter, HumanCheck, Identity, Notifier, RateLimit, Row, Scanner, Schedule, ScheduledContext, Storage, Transport } from './ports';

type Context = { env: Env; clock: Clock; storage: Storage; transport: Transport };
export const ports = {
  storage: registry<Storage, Env>(),
  clock: registry<Clock, Env>(),
  transport: registry<Transport, Env>(),
  identity: registry<Identity, Context>(),
  human: registry<HumanCheck, Context>(),
  scanner: registry<Scanner, Context>(),
  embedder: registry<Embedder, Context>(),
  notifier: registry<Notifier, Context>(),
  exporter: registry<Exporter, Context>(),
  rate: registry<RateLimit, Context>(),
  schedule: registry<Schedule, ScheduledContext>(),
};

async function post(context: Context, name: string, payload: Row, secretName = '', deliveryKey?: string) {
  const url = setting(context.env, name);
  if (!url || !['https:', 'http:'].includes(new URL(url).protocol)) throw new Error('Invalid adapter URL');
  const body = JSON.stringify(payload);
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (deliveryKey) headers.set('Idempotency-Key', deliveryKey);
  const secret = setting(context.env, secretName);
  if (secret) headers.set('X-Intel-Signature', await hmac(secret, body));
  const response = await context.transport.fetch(url, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('Adapter request failed');
  return response;
}

ports.storage.register('d1', env => {
  if (!env.DB) throw new Error('The DB binding is required');
  return d1Storage(env.DB);
});
ports.clock.register('system', () => systemClock);
ports.clock.register('fixed', env => {
  if (setting(env, 'LOCAL_DEV') !== 'true') throw new Error('Fixed clock requires local configuration');
  return fixedClock(new Date(setting(env, 'FIXED_TIME', '2026-01-01T00:00:00.000Z')));
});
ports.transport.register('fetch', () => ({ fetch: (url, init) => fetch(url, init) }));
ports.identity.register('access', ({ env, clock, transport }) => accessIdentity(env, clock, transport));
ports.identity.register('dev-header', ({ env }) => devIdentity(env));
ports.human.register('none', () => noHumanCheck);
ports.human.register('turnstile', ({ env, transport }) => turnstile(env, transport));
ports.scanner.register('heuristic', () => ({
  async scan(text) {
    const patterns = [/ignore (all |previous |prior )*(instructions|rules)/i, /system (prompt|message)/i, /reveal.{0,40}(secret|credentials)/i, /<\/?(script|iframe|system)\b/i];
    const score = Math.min(1, patterns.filter(pattern => pattern.test(text)).length * 0.6);
    return { verdict: score >= 0.6 ? 'flagged' : 'clear', score };
  },
}));
ports.scanner.register('http', context => {
  if (setting(context.env, 'SCANNER_PREAPPROVAL_POLICY') !== 'non-model') throw new Error('The scanner must be a non-model control');
  return {
    async scan(text) {
      const result = await (await post(context, 'SCANNER_URL', { text })).json() as { verdict: string; score: number };
      if (!['clear', 'flagged'].includes(result.verdict) || !Number.isFinite(result.score) || result.score < 0 || result.score > 1) throw new Error('Invalid scan result');
      return { verdict: result.verdict === 'flagged' || result.score >= 0.6 ? 'flagged' : 'clear', score: result.score };
    },
  };
});
ports.embedder.register('none', () => ({ embed: async () => null }));
ports.embedder.register('http', context => ({
  async embed(text) {
    try {
      const { vector } = await (await post(context, 'EMBEDDER_URL', { text })).json() as { vector: number[] };
      return Array.isArray(vector) && vector.length > 0 && vector.length <= 4096 && vector.every(Number.isFinite) ? vector : null;
    } catch { return null; }
  },
}));
ports.notifier.register('none', () => ({ notify: async () => {} }));
ports.notifier.register('webhook', context => ({ async notify(payload) { await post(context, 'NOTIFY_WEBHOOK_URL', payload, 'NOTIFY_WEBHOOK_SECRET', typeof payload.id === 'string' ? payload.id : undefined); } }));
ports.exporter.register('pull', () => ({ deliver: async () => {} }));
ports.exporter.register('webhook', context => ({ async deliver(payload, deliveryKey) { await post(context, 'EXPORT_WEBHOOK_URL', payload, 'EXPORT_WEBHOOK_SECRET', deliveryKey); } }));
ports.schedule.register('worker', context => ({ enqueue: task => context.waitUntil(task) }));
ports.rate.register('d1', ({ storage, clock }) => ({
  async consume(key, window, limit) {
    const bucket = Math.floor(clock.now().valueOf() / window);
    const [row] = await storage.all(q(
      'INSERT INTO rate_limits (key, bucket, hits) VALUES (?, ?, 1) ON CONFLICT(key) DO UPDATE SET hits = CASE WHEN bucket = excluded.bucket THEN hits + 1 ELSE 1 END, bucket = excluded.bucket RETURNING hits',
      key, bucket,
    ));
    return Number(row.hits) <= limit;
  },
}));

export function adapters(env: Env) {
  const context = {
    env,
    clock: ports.clock.select(setting(env, 'CLOCK', 'system'), env),
    storage: ports.storage.select(setting(env, 'STORAGE', 'd1'), env),
    transport: ports.transport.select(setting(env, 'TRANSPORT', 'fetch'), env),
  };
  return {
    ...context,
    identity: ports.identity.select(setting(env, 'IDENTITY', 'access'), context),
    human: ports.human.select(setting(env, 'HUMAN_CHECK', 'turnstile'), context),
    scanner: ports.scanner.select(setting(env, 'SCANNER', 'heuristic'), context),
    embedder: ports.embedder.select(setting(env, 'EMBEDDER', setting(env, 'EMBEDDER_URL') ? 'http' : 'none'), context),
    notifier: ports.notifier.select(setting(env, 'NOTIFIER', setting(env, 'NOTIFY_WEBHOOK_URL') ? 'webhook' : 'none'), context),
    exporter: ports.exporter.select(setting(env, 'EXPORTER', 'pull'), context),
    rate: ports.rate.select(setting(env, 'RATE_LIMIT', 'd1'), context),
  };
}
export type Adapters = ReturnType<typeof adapters>;
