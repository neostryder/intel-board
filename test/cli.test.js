import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { client, perUserConfig, runtime, select } from '../tools/runtime.mjs';
import { fixture } from './fixture';

describe('CLI adapter contracts', () => {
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
});
