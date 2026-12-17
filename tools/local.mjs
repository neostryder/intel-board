import { access, cp, mkdir, mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { perUserConfig } from './runtime.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const command = process.argv[2];
const fontPackages = {
  'cormorant-garamond': ['600-italic', '700-italic'],
  'alegreya-sans': ['400-normal', '500-normal', '700-normal'],
  'ibm-plex-mono': ['400-normal', '500-normal'],
};
async function fonts() {
  const output = join(root, 'public', 'fonts');
  await mkdir(output, { recursive: true });
  for (const [family, variants] of Object.entries(fontPackages)) {
    const packageDir = fileURLToPath(new URL('../node_modules/@fontsource/' + family + '/', import.meta.url));
    for (const variant of variants) {
      const file = family + '-latin-' + variant + '.woff2';
      await cp(join(packageDir, 'files', file), join(output, file));
    }
    await cp(join(packageDir, 'LICENSE'), join(output, family + '-LICENSE.txt'));
  }
}

function wrangler(config, state, args) {
  return new Promise((resolve, reject) => {
    const interrupt = new AbortController();
    const abort = () => interrupt.abort();
    const cleanup = () => { process.off('SIGINT', abort); process.off('SIGTERM', abort); };
    const child = spawn(process.execPath, [join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), ...args, '--config', config, '--persist-to', state], {
      cwd: root, stdio: 'inherit', windowsHide: true, signal: interrupt.signal,
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_INCLUDE_PROCESS_ENV: 'false' },
    });
    process.once('SIGINT', abort);
    process.once('SIGTERM', abort);
    child.once('error', error => { cleanup(); reject(error); });
    child.once('exit', code => { cleanup(); if (code === 0) resolve(); else reject(new Error('The local Worker command failed')); });
  });
}

async function local() {
  await fonts();
  if (command === 'fonts') return;
  if (!['dev', 'seed'].includes(command)) throw new Error('Use dev, seed, or fonts');
  const settingsFile = perUserConfig();
  const state = process.env.INTEL_LOCAL_STATE || join(settingsFile, '..', 'local-state');
  await mkdir(state, { recursive: true });
  const port = Number(process.env.INTEL_LOCAL_PORT || 8787);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid local port');
  const slash = path => path.replaceAll('\\', '/');
  const vars = {
    LOCAL_DEV: 'true', IDENTITY: 'dev-header', HUMAN_CHECK: 'none', OWNER_EMAILS: 'owner@example.com',
    SERVICE_TOKENS: '{"seed":"ingest","backup":"exporter","reader":"reader"}',
    BOT_UA_ALLOWLIST: 'previewbot', SITE_ORIGIN: 'http://localhost:' + port,
  };
  const settings = {
    name: 'intel', main: slash(join(root, 'src', 'worker.ts')), compatibility_date: '2026-12-17',
    assets: { directory: slash(join(root, 'public')), binding: 'ASSETS', run_worker_first: true, not_found_handling: 'single-page-application' },
    d1_databases: [{ binding: 'DB', database_name: 'intel', database_id: 'local-intel', migrations_dir: slash(join(root, 'migrations')) }],
    dev: { ip: 'localhost', port }, vars,
  };
  const configDir = await mkdtemp(join(tmpdir(), 'intel-local-'));
  const config = join(configDir, 'wrangler.json');
  try {
    await writeFile(config, JSON.stringify(settings), { flag: 'wx', mode: 0o600 });
    await wrangler(config, state, ['d1', 'migrations', 'apply', 'intel', '--local']);
    if (command === 'seed') await wrangler(config, state, ['d1', 'execute', 'intel', '--local', '--file', join(root, 'seed', 'sample.sql')]);
    else {
      const devVars = join(root, '.dev.vars');
      const present = await access(devVars).then(() => true, (error) => { if (error.code !== 'ENOENT') throw error; return false; });
      await wrangler(config, state, ['dev', '--local', ...(present ? ['--env-file', devVars] : [])]);
    }
  } finally {
    await unlink(config).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(configDir);
  }
}

try { await local(); }
catch (error) {
  process.stderr.write('Local command failed (' + (error.code ?? error.name) + ').\n');
  process.exitCode = 1;
}
