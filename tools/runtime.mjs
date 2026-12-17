import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

export const runtime = {
  transport: new Map([['fetch', (url, init) => fetch(url, init)]]),
  process: new Map([['child', (file, args, cwd) => new Promise((resolve, reject) => {
    execFile(file, args, { cwd, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(new Error('Configured command failed'));
      else resolve(stdout.trim());
    });
  })]]),
  credential: new Map(),
  notifier: new Map(),
};

export function perUserConfig(env = process.env, platform = process.platform) {
  if (platform === 'win32') return join(env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'intel', 'config.json');
  if (platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'intel', 'config.json');
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'intel', 'config.json');
}
export function select(port, name) {
  const adapter = runtime[port].get(name);
  if (!adapter) throw new Error('Unknown ' + port + ' adapter');
  return adapter;
}
export async function config(optionNames, defaults = {}) {
  const options = Object.fromEntries(['config', ...optionNames].map(name => [name, { type: 'string' }]));
  const { values } = parseArgs({ options });
  const path = values.config || process.env.INTEL_CONFIG || perUserConfig();
  let user = {};
  try { user = JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error('Invalid CLI configuration'); }
  const env = Object.fromEntries(optionNames.flatMap(key => {
    const value = process.env['INTEL_' + key.toUpperCase().replaceAll('-', '_')];
    return value === undefined ? [] : [[key, value]];
  }));
  return { process: 'child', transport: 'fetch', credential: 'environment', notifier: 'none', ...defaults, ...user, ...env, ...values };
}

async function runConfigured(settings, key) {
  const [program, ...args] = settings[key] ?? [];
  if (!program || typeof program !== 'string' || !args.every(arg => typeof arg === 'string')) throw new Error('A configured command and arguments are required');
  return select('process', settings.process)(program, args);
}

runtime.credential.set('command', settings => runConfigured(settings, 'credentialCommand'));
runtime.credential.set('keychain', async settings => {
  const account = settings.account || 'default';
  const service = settings.service || 'intel';
  const launch = select('process', settings.process);
  if (process.platform === 'darwin') return launch('security', ['find-generic-password', '-s', service, '-a', account, '-w']);
  if (process.platform === 'linux') return launch('secret-tool', ['lookup', 'service', service, 'account', account]);
  const script = 'param($target) $vault = New-Object Windows.Security.Credentials.PasswordVault; $entry = $vault.Retrieve($target, $env:INTEL_KEYCHAIN_ACCOUNT); $entry.RetrievePassword(); $entry.Password';
  if (!/^[a-zA-Z0-9._-]+$/.test(service) || !/^[a-zA-Z0-9._-]+$/.test(account)) throw new Error('Invalid keychain label');
  return launch('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script.replace('$env:INTEL_KEYCHAIN_ACCOUNT', "'" + account + "'"), service]);
});
runtime.credential.set('environment', async settings => process.env.INTEL_ACCESS_TOKEN || (settings.keychain === 'true' ? select('credential', 'keychain')(settings) : ''));
runtime.notifier.set('none', async () => {});
runtime.notifier.set('command', settings => runConfigured(settings, 'notifierCommand'));
runtime.notifier.set('webhook', async (settings, payload) => {
  if (!settings.webhook) throw new Error('A webhook URL is required');
  const response = await select('transport', settings.transport)(settings.webhook, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  if (!response.ok) throw new Error('The webhook rejected the event');
});

export async function client(settings, webhook = false) {
  const base = new URL(settings.origin);
  if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password) throw new Error('A valid origin is required');
  const secret = await select('credential', settings.credential)(settings);
  if (!secret && !settings['dev-service']) throw new Error('An access credential is required');
  return async (path, data, requestKey) => {
    const headers = { Accept: 'application/json' };
    if (secret && settings['client-id']) {
      headers['CF-Access-Client-Id'] = settings['client-id'];
      headers['CF-Access-Client-Secret'] = secret;
    } else if (secret) headers['Cf-Access-Jwt-Assertion'] = secret;
    if (settings['dev-service']) {
      if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) throw new Error('Local credentials require a loopback origin');
      headers['X-Intel-Dev-Service'] = settings['dev-service'];
    }
    if (data) headers['Content-Type'] = 'application/json';
    if (requestKey) headers['Idempotency-Key'] = requestKey;
    const response = await select('transport', settings.transport)(new URL('/api/v1/svc/' + path, base), { headers, redirect: 'error', method: data ? 'POST' : 'GET', body: data ? JSON.stringify(data) : undefined });
    if (!response.ok) throw new Error('The service returned HTTP ' + response.status);
    const result = await response.json();
    if (webhook) await select('notifier', settings.notifier)(settings, { kind: 'service_request', status: response.status });
    return result;
  };
}
