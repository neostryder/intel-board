import { describe, expect, it } from 'vitest';
import { client, perUserConfig, runtime, select } from '../tools/runtime.mjs';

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
});
