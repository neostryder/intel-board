import { describe, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { client, perUserConfig, runtime, select } from '../tools/runtime.mjs';
import { fixture } from './fixture';

describe('CLI adapter contracts', () => {
  it('uses environment and loopback credentials with the keychain fallback disabled', async () => {
    const launch = vi.fn();
    runtime.process.set('disabled-keychain', launch);
    runtime.transport.set('disabled-keychain', async (_url, options) => Response.json(options.headers));
    const settings = { origin: 'http://localhost', process: 'disabled-keychain', credential: 'environment', keychain: 'false', transport: 'disabled-keychain' };
    try {
      vi.stubEnv('INTEL_ACCESS_TOKEN', 'fixture-value');
      const authenticated = await client(settings);
      expect(await authenticated('export')).toMatchObject({ 'Cf-Access-Jwt-Assertion': 'fixture-value' });
      vi.stubEnv('INTEL_ACCESS_TOKEN', '');
      await expect(client(settings)).rejects.toThrow('An access credential is required');
      const local = await client({ ...settings, 'dev-service': 'fixture' });
      expect(await local('export')).toMatchObject({ 'X-Intel-Dev-Service': 'fixture' });
      expect(launch).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });

  it.skipIf(process.platform !== 'win32')('queries a missing Windows Credential Manager entry', async () => {
    const value = await select('credential', 'keychain')({ process: 'child', service: 'sample ' + randomUUID(), account: 'fixture' });
    expect(value).toBe('');
  }, 15_000);

  it('locates user configuration without owner-specific state', () => {
    expect(perUserConfig({ XDG_CONFIG_HOME: '/portable space' }, 'linux')).toMatch(/portable space.*intel.*config.json/);
    expect(perUserConfig({ APPDATA: 'portable space' }, 'win32')).toMatch(/portable space.*intel.*config.json/);
  });

  it('uses registered command credentials and a registered transport', async () => {
    const calls = [];
    runtime.process.set('fixture', async (file, args) => {
      calls.push([file, args]);
      return 'fixture-value';
    });
    runtime.transport.set('fixture', async (url, options) => {
      expect(url.hostname).toBe('example.com');
      expect(options.redirect).toBe('error');
      expect(options.headers['CF-Access-Client-Secret']).toBe('fixture-value');
      return Response.json({ ok: true });
    });
    const settings = { origin: 'https://example.com', process: 'fixture', credential: 'command', transport: 'fixture',
      credentialCommand: ['provider', 'read'], notifierCommand: ['notify', 'digest'], 'client-id': 'sample-id' };
    const fetch = await client(settings);
    expect(await fetch('export')).toEqual({ ok: true });
    await select('notifier', 'command')(settings, {});
    expect(calls).toEqual([['provider', ['read']], ['notify', ['digest']]]);
    await select('notifier', 'none')(settings, {});
  });

  it('imports metadata-only CSV runs and preserves an existing run status', async () => {
    const calls = [];
    const server = createServer(async (request, response) => {
      let text = '';
      for await (const chunk of request) text += chunk.toString();
      calls.push({ path: request.url, method: request.method, input: text ? JSON.parse(text) : null });
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(request.method === 'GET' ? { items: [{ id: 'sample-run', status: 'watching' }] } : { id: 'sample-run', action: 'updated' }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const path = join(tmpdir(), 'intel import ' + randomUUID() + '.csv');
    try {
      await writeFile(path, 'run_number,run_kind,run_status,run_summary,slug,name\n1,intake,partial,Sample run,,\n');
      await promisify(execFile)(process.execPath, ['tools/import-ledger', '--config', path + '.json', '--origin', 'http://127.0.0.1:' + server.address().port, '--input', path, '--dev-service', 'seed'], { windowsHide: true, env: { ...process.env, INTEL_ACCESS_TOKEN: '' } });
      const writes = calls.filter(call => call.method !== 'GET');
      expect(writes).toEqual([{ path: '/api/v1/svc/runs', method: 'POST', input: { number: 1, kind: 'intake', summary: 'Sample run' } }]);
    } finally {
      server.close();
      await rm(path, { force: true });
    }
  });

  it('validates the full export before writing and encodes Windows device names', async () => {
    const f = fixture();
    const valid = await f.get('/api/v1/svc/export?tier=public', 'backup');
    valid.entries[0].slug = 'con';
    const wrong = structuredClone(valid);
    wrong.entries[0].facts.push({ ...valid.entries.find(row => row.facts.length).facts[0], visibility: 'owner' });
    let data = wrong;
    const server = createServer((_request, response) => {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(data));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const target = await mkdtemp(join(tmpdir(), 'intel export '));
    const run = promisify(execFile);
    const env = { ...process.env, INTEL_ACCESS_TOKEN: '', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(target, 'empty-config'), GIT_CONFIG_COUNT: '0' };
    const processOptions = { windowsHide: true, env };
    const exportCommand = ['tools/export-to-git', '--config', join(target, 'no-config.json'), '--origin', 'http://127.0.0.1:' + server.address().port,
      '--target', target, '--dev-service', 'backup', '--git-name', 'Sample Export', '--git-email', 'export@example.com'];
    try {
      await run('git', ['init', '--quiet', '--template='], { ...processOptions, cwd: target });
      await expect(run(process.execPath, exportCommand, processOptions)).rejects.toThrow('The export failed');
      expect(await readdir(target)).toEqual(['.git']);
      data = valid;
      expect((await run(process.execPath, exportCommand, processOptions)).stdout).toContain('was committed');
      const index = JSON.parse(await readFile(join(target, 'index.json'), 'utf8'));
      expect(index.find(row => row.slug === 'con')).toMatchObject({ file: 'entries/~con.json' });
      expect(await readdir(join(target, 'entries'))).toContain('~con.json');
      expect((await run(process.execPath, exportCommand, processOptions)).stdout).toContain('is current');
    } finally {
      server.close();
      await rm(target, { recursive: true, force: true });
    }
  });

  it('uses the original local environment file and removes temporary configuration after a failure', async () => {
    const root = await mkdtemp(join(tmpdir(), 'intel runner '));
    const tools = join(root, 'tools');
    const bin = join(root, 'node_modules', 'wrangler', 'bin');
    const scratch = join(root, 'temporary');
    await Promise.all([mkdir(tools), mkdir(bin, { recursive: true }), mkdir(scratch)]);
    try {
      await Promise.all(['local.mjs', 'runtime.mjs'].map(name => cp(new URL('../tools/' + name, import.meta.url), join(tools, name))));
      await writeFile(join(root, '.dev.vars'), 'FIXTURE_VALUE=sample\n');
      await writeFile(join(bin, 'wrangler.js'), `const fs = require('node:fs');
        const path = require('node:path');
        const args = process.argv.slice(2);
        const config = args[args.indexOf('--config') + 1];
        if (fs.existsSync(path.join(path.dirname(config), '.dev.vars'))) process.exit(2);
        if (args[0] === 'dev') {
          if (args[args.indexOf('--env-file') + 1] !== path.join(process.cwd(), '.dev.vars')) process.exit(3);
          process.stdout.write('Original environment file selected.\\n');
          process.exit(1);
        }
      `);
      const run = promisify(execFile);
      const settings = { cwd: root, windowsHide: true, env: { ...process.env, TEMP: scratch, TMP: scratch, TMPDIR: scratch, INTEL_LOCAL_STATE: join(root, 'state') } };
      await run(process.execPath, ['tools/local.mjs', 'seed'], settings);
      expect(await readdir(scratch)).toEqual([]);
      await expect(run(process.execPath, ['tools/local.mjs', 'dev'], settings)).rejects.toMatchObject({ stdout: 'Original environment file selected.\n' });
      expect(await readdir(scratch)).toEqual([]);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
