import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { afterAll, expect, it, vi } from 'vitest';
import { fixture, id } from './fixture';
import type { Caller } from './fixture';
import type { Row } from '../src/ports';

const window = new Window({ url: 'http://localhost', settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true } });
afterAll(async () => {
  window.document.body.innerHTML = '';
  await window.happyDOM.close();
  vi.unstubAllGlobals();
});

it('renders every registered page from the real seeded API in a DOM', async () => {
  const f = fixture();
  f.db.exec(`INSERT INTO run_reports(id,run_id,kind,body,visibility)
    VALUES ('${id(804)}','${id(801)}','report','Sample shareable report.','public')`);
  const globals = ['document', 'navigator', 'location', 'history', 'HTMLElement', 'customElements', 'CustomEvent', 'localStorage'] as const;
  for (const name of globals) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
  vi.stubGlobal('matchMedia', window.matchMedia.bind(window));
  vi.stubGlobal('getComputedStyle', window.getComputedStyle.bind(window));
  let caller: Caller = 'owner';
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const data = typeof init?.body === 'string' ? JSON.parse(init.body) as Row : undefined;
    return f.request(path, caller, init?.method, data, init?.headers);
  });
  await import(new URL('../public/accounts.js', import.meta.url).href);
  window.document.body.innerHTML = '<intel-app></intel-app>';
  const app = window.document.querySelector('intel-app') as unknown as { navigate(url: URL): Promise<void> };
  await vi.waitFor(() => expect(window.document.querySelector('main h1')?.textContent).toBe('Technology radar'));
  const pages = [
    ['/', 'Technology radar'], ['/e/amber-loom', 'Amber Loom'], ['/arenas', 'Arenas'], ['/arena/local-language', 'Local language models'],
    ['/compare?entries=amber-loom,slate-model', 'Compare entries'], ['/sources', 'Sources'], ['/source/' + id(101), 'Field Letters: Evidence markers'],
    ['/changes', 'Changes'], ['/report/' + id(804), 'Report'], ['/submit', 'Submit'], ['/me', 'My board'], ['/runs', 'Runs'], ['/runs/' + id(801), 'Run 1'],
    ['/watchlist', 'Watch list'], ['/decisions', 'Awaiting your decision'], ['/fit', 'Fit board'], ['/needs', 'Needs'], ['/candidates', 'Candidates'], ['/tricks', 'Tricks'],
  ];
  for (const [path, heading] of pages) {
    await app.navigate(new URL(path, 'http://localhost'));
    expect(window.document.querySelector('main h1')?.textContent, path).toBe(heading);
    expect(window.document.querySelector('main')?.getAttribute('aria-busy'), path).toBe('false');
  }
  caller = 'guest';
  window.history.replaceState(null, '', '/submit');
  window.document.body.innerHTML = '<intel-app></intel-app>';
  const core = await import(new URL('../public/core.js', import.meta.url).href);
  core.role.tier = 'public';
  await vi.waitFor(() => expect(window.document.querySelector('main h1')?.textContent).toBe('Sign in required'));
});

it('meets AA contrast for text and chip foregrounds in both token palettes', () => {
  const css = readFileSync(new URL('../public/tokens.css', import.meta.url), 'utf8');
  const lum = (color: string) => [1, 3, 5].map((index, channel) => {
    const value = Number.parseInt(color.slice(index, index + 2), 16) / 255;
    return (value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][channel];
  }).reduce((a, b) => a + b);
  const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + .05) / (Math.min(lum(a), lum(b)) + .05);
  for (const theme of ['dark', 'light']) {
    const block = css.split('data-theme="' + theme + '"]')[1].split('}')[0];
    const tokens = Object.fromEntries([...block.matchAll(/--([a-z0-9-]+): (#[0-9a-f]{6});/g)].map(match => [match[1], match[2]]));
    for (const foreground of ['fg', 'muted', 'accent', 'accent-2', 'ok', 'warn', 'bad']) {
      for (const background of ['bg', 'panel']) expect(ratio(tokens[foreground], tokens[background]), theme + ' ' + foreground + ' on ' + background).toBeGreaterThanOrEqual(4.5);
    }
    expect(ratio(tokens['accent-fill'], tokens['on-fill'])).toBeGreaterThanOrEqual(4.5);
  }
});
