import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import type { HTMLAnchorElement, HTMLButtonElement, HTMLInputElement } from 'happy-dom';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { fixture, id } from './fixture';
import type { Caller } from './fixture';
import type { Row } from '../src/ports';

const window = new Window({ url: 'http://localhost', settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true } });
beforeAll(() => {
  const globals = ['document', 'navigator', 'location', 'history', 'HTMLElement', 'customElements', 'CustomEvent', 'localStorage', 'sessionStorage', 'FormData'] as const;
  for (const name of globals) vi.stubGlobal(name, window[name]);
  vi.stubGlobal('window', window);
  vi.stubGlobal('matchMedia', window.matchMedia.bind(window));
  vi.stubGlobal('getComputedStyle', window.getComputedStyle.bind(window));
});
afterAll(async () => {
  window.document.body.innerHTML = '';
  await window.happyDOM.close();
  vi.unstubAllGlobals();
});

it('renders every registered page from the real seeded API in a DOM', async () => {
  const f = fixture();
  f.db.exec(`INSERT INTO run_reports(id,run_id,kind,body,visibility)
    VALUES ('${id(804)}','${id(801)}','report','Sample shareable report.','public');
    INSERT INTO proposals(id,entry_id,destination,disposition)
    VALUES ('${id(890)}','${id(1)}','Field handbook','watch');
    UPDATE external_refs SET url = 'https://example.com/record', state = 'open' WHERE id = '${id(813)}';
    UPDATE entries SET kind = 'model' WHERE id = '${id(15)}';
    INSERT INTO fit_assessments(id,entry_id,host_profile_id,tier,basis,quant,assessed_at) VALUES
    ('${id(891)}','${id(1)}','${id(820)}','runs_now','estimated','Q8','2026-12-16T12:00:00.000Z'),
    ('${id(892)}','${id(15)}','${id(820)}','runs_now','estimated','Q4','2026-12-16T12:00:00.000Z');
    UPDATE submissions SET state = 'approved' WHERE id = '${id(850)}';
    UPDATE submissions SET state = 'assessed', resulting_entry_id = '${id(1)}' WHERE id = '${id(850)}';
    INSERT INTO events(id,kind,entry_id,occurred_at,visibility)
    VALUES ('${id(893)}','status_changed','${id(1)}','2026-12-17T12:00:00.000Z','public');`);
  let caller: Caller = 'owner';
  let delaySearch = false;
  let releaseSearch: (() => void) | undefined;
  let lateResponse: Promise<Response> | undefined;
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const data = typeof init?.body === 'string' ? JSON.parse(init.body) as Row : undefined;
    if (delaySearch && path === '/api/v1/entries?q=Amber') {
      await new Promise<void>(resolve => { releaseSearch = resolve; });
      lateResponse = f.request(path, caller, init?.method, data, init?.headers);
      return lateResponse;
    }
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
  const visit = (path: string) => app.navigate(new URL(path, window.location.href));
  const main = () => window.document.querySelector('main')!;
  await visit('/?fields=name&q=Amber&include_terms=model&exclude_terms=pricing&sort=-name');
  expect(main().querySelector('h1')?.textContent).toBe('Technology radar');
  expect(main().querySelector('th[aria-sort="descending"]')?.textContent).toBe('Entry');
  const filter = main().querySelector('td[data-label="Status"] a') as unknown as HTMLAnchorElement;
  const statusQuery = new URL(filter.href).searchParams;
  expect(Object.fromEntries(statusQuery)).toMatchObject({ q: 'Amber', include_terms: 'model', exclude_terms: 'pricing', sort: '-name' });
  expect(statusQuery.has('fields')).toBe(false);
  expect(filter.dataset.group).toBe(statusQuery.get('status'));
  expect(main().querySelectorAll('[data-point][tabindex="0"]')).toHaveLength(1);
  expect(main().querySelector('[data-point]')?.getAttribute('aria-description')).toContain('model');
  await visit('/');
  const search = main().querySelector<HTMLInputElement>('[name="q"]')!;
  const density = main().querySelector<HTMLButtonElement>('[data-density]')!;
  const historySize = window.history.length;
  delaySearch = true;
  search.value = 'Amber';
  search.dispatchEvent(new window.Event('input'));
  await vi.waitFor(() => expect(releaseSearch).toBeTypeOf('function'));
  search.value = 'Slate';
  search.dispatchEvent(new window.Event('input'));
  density.focus();
  await vi.waitFor(() => expect(window.location.search).toBe('?q=Slate'));
  releaseSearch!();
  await vi.waitFor(() => expect(lateResponse).toBeDefined());
  await lateResponse;
  expect(main().querySelector('[name="q"]')).toBe(search);
  expect(search.value).toBe('Slate');
  expect(window.document.activeElement).toBe(density);
  expect(window.history.length).toBe(historySize);
  window.document.querySelector<HTMLButtonElement>('[data-modal="search"]')!.click();
  const palette = window.document.querySelector<HTMLInputElement>('[data-palette]')!;
  palette.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  expect(palette.getAttribute('aria-activedescendant')).toBe('palette-option-0');
  expect(window.document.activeElement).toBe(palette);
  window.document.querySelector('dialog')!.close();
  await visit('/?q=Amber&tag=local&tag=notes');
  const preset = main().querySelector('form[data-save-preset]')!;
  preset.querySelector('input')!.value = 'Reading list';
  preset.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(preset.querySelector('[role="status"]')?.textContent).toBe('Preset saved.'));
  await visit('/me');
  const saved = [...main().querySelectorAll<HTMLAnchorElement>('a')].find(link => link.textContent === 'Reading list');
  expect(new URL(saved!.href).searchParams.getAll('tag')).toEqual(['local', 'notes']);
  await visit('/decisions');
  const duplicate = [...main().querySelectorAll(`input[value="${id(1)}"]`)];
  expect(duplicate).toHaveLength(2);
  (duplicate[0] as unknown as HTMLInputElement).checked = true;
  duplicate[0].dispatchEvent(new window.Event('change', { bubbles: true }));
  expect((duplicate[1] as unknown as HTMLInputElement).checked).toBe(true);
  expect(main().querySelector('[data-selected-count]')?.textContent).toBe('1 entry selected');
  await visit('/runs?limit=1');
  const more = [...main().querySelectorAll<HTMLAnchorElement>('a')].find(link => link.textContent === 'More runs');
  expect(more?.href).toContain('cursor=');
  await visit(more!.href);
  expect(main().querySelector('.run-link')?.textContent).toBe('Run 2');
  await visit('/fit');
  expect(main().querySelector('[data-tier="runs_now"] h3 small')?.textContent).toBe('2');
  expect(main().querySelector('.fit-card a[href="/e/spruce-boundary"]')?.textContent).toBe('Spruce Boundary');
  await visit('/tricks');
  expect(main().querySelector('.trick-card a[href="/e/amber-loom"]')?.textContent).toBe('Amber Loom');
  expect(main().querySelector('.trick-card td[data-label="Host"]')?.textContent).toBeTruthy();
  await visit('/e/amber-loom');
  const reference = main().querySelector('a[href="https://example.com/record"]');
  expect(reference?.textContent).toContain('Sample record');
  expect(reference?.parentElement?.textContent).toContain('Open');
  await visit('/sources?kind=paper&limit=1');
  expect(main().querySelector('.source-card .eyebrow')?.textContent).toMatch(/paper/i);
  caller = 'member';
  await visit('/runs');
  expect(window.document.activeElement?.textContent).toBe('Owner access is required');
  expect(main().querySelector('[data-reload]')).toBeNull();
  const core = await import(new URL('../public/core.js', import.meta.url).href);
  core.role.tier = 'signed_in';
  await visit('/me?limit=1');
  const watchActivity = main().querySelector('.timeline a[href="/e/amber-loom"]');
  expect(watchActivity?.textContent).toBe('Amber Loom');
  expect(watchActivity?.parentElement?.textContent).toContain('Status Changed');
  expect(main().querySelector(`a[href="/submit?submission=${id(850)}"]`)).toBeTruthy();
  await visit('/changes');
  expect(main().querySelector('.changes-feed a[href="/e/amber-loom"]')?.textContent).toBe('Amber Loom');
  await visit('/e/amber-loom');
  expect(main().querySelector('textarea[name="note"]')?.textContent).toContain('CANARY_MEMBER_NOTE_INTEL');
  expect(main().textContent).not.toContain('CANARY_EXTERNAL_INTEL');
  const status = window.document.querySelector('[data-app-status]')!;
  const note = main().querySelector('form[data-mutation^="me/notes/"]')!;
  note.querySelector('textarea')!.value = 'Updated reading note';
  note.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(status.textContent).toBe('Saved.'));
  expect(note.isConnected).toBe(false);
  expect(main().querySelector('textarea[name="note"]')?.textContent).toBe('Updated reading note');
  caller = 'fresh';
  await visit('/');
  expect(window.document.activeElement?.textContent).toBe('Human verification required');
  expect(main().querySelector('[data-reload]')?.textContent).toBe('Verify access');
  caller = 'guest';
  window.history.replaceState(null, '', '/submit');
  window.document.body.innerHTML = '<intel-app></intel-app>';
  core.role.tier = 'public';
  await vi.waitFor(() => expect(window.document.querySelector('main h1')?.textContent).toBe('Sign in required'));
});

it('navigates once for owner API failures and offers a sign-in link when they persist', async () => {
  const f = fixture();
  const path = '/runs?limit=1&view=all';
  const next = '/auth/owner?next=%2Fruns%3Flimit%3D1%26view%3Dall';
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  let networkFailure = true;
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/v1/owner/')) {
      if (networkFailure) throw new TypeError('Failed to fetch');
      return new Response(null, { status: 401 });
    }
    return f.request(path, 'owner', init?.method);
  });
  const core = await import(new URL('../public/core.js', import.meta.url).href);
  await import(new URL('../public/accounts.js', import.meta.url).href);
  try {
    window.history.replaceState(null, '', path);
    window.document.body.innerHTML = '<intel-app></intel-app>';
    await vi.waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(next));

    networkFailure = false;
    window.document.body.innerHTML = '<intel-app></intel-app>';
    const alert = () => window.document.querySelector('main [role="alert"]');
    await vi.waitFor(() => expect(alert()?.querySelector('h1')?.textContent).toBe('Owner sign-in could not be completed.'));
    expect(alert()?.querySelector(`a[href="${next}"]`)?.textContent).toBe('Try again.');
    expect(assign).toHaveBeenCalledTimes(1);

    clock.mockReturnValue(now + 60_001);
    for (const tier of ['public', 'signed_in']) {
      core.role.tier = tier;
      await expect(core.api('owner/runs')).rejects.toMatchObject({ status: 401 });
    }
    expect(assign).toHaveBeenCalledTimes(1);
    core.role.tier = 'owner';
    await expect(core.api('owner/runs')).rejects.toMatchObject({ ownerSignIn: next });
    expect(assign).toHaveBeenCalledTimes(2);
  } finally {
    window.document.body.innerHTML = '';
    window.sessionStorage.clear();
    core.role.tier = 'public';
    clock.mockRestore();
    assign.mockRestore();
  }
});

it('filters personal and owner queues before paging and scopes activity subjects to the caller', async () => {
  const f = fixture();
  const now = '2026-12-16T12:00:00.000Z';
  const user = `(SELECT user_id FROM watches WHERE entry_id = '${id(1)}')`;
  for (let i = 0; i < 101; i++) {
    const entry = id(1000 + i);
    f.db.exec(`
      INSERT INTO entries(id,slug,name,kind,visibility,created_at,updated_at)
        VALUES ('${entry}','field-note-${i}','Field note ${i}','concept','public','${now}','${now}');
      INSERT INTO user_notes(user_id,entry_id,note,updated_at)
        VALUES (${user},'${entry}','Reading note ${i}','${now}');
      INSERT INTO submissions(id,user_id,note,state,created_at)
        VALUES ('${id(2000 + i)}',${user},'Resolved field note','declined','${now}');
      INSERT INTO sources(id,kind,title,visibility)
        VALUES ('${id(3000 + i)}','paper','Field study ${i}','public');
      INSERT INTO run_sources(run_id,source_id)
        VALUES ('${id(801)}','${id(3000 + i)}');
    `);
  }
  const notes = await f.get('/api/v1/me/notes?limit=100', 'member');
  expect(notes.total).toBe(102);
  expect(notes.next_cursor).toBeTruthy();
  const note = await f.get('/api/v1/me/notes?entry=' + id(1100), 'member');
  expect(note.items).toMatchObject([{ note: 'Reading note 100' }]);
  expect((await f.get('/api/v1/me/notes?entry=' + id(1100), 'other')).items).toEqual([]);
  const queue = await f.get('/api/v1/owner/submissions?pending=true&limit=1', 'owner');
  expect(queue.total).toBe(3);
  const queueNext = await f.get('/api/v1/owner/submissions?pending=true&limit=1&cursor=' + queue.next_cursor, 'owner');
  expect(queueNext.items).not.toEqual(queue.items);
  expect((await f.get('/api/v1/owner/runs?limit=1', 'owner')).items).toMatchObject([{ id: id(801), source_count: 102 }]);
  const papers = await f.get('/api/v1/sources?kind=paper&limit=100');
  expect(papers.next_cursor).toBeTruthy();
  const papersNext = await f.get('/api/v1/sources?kind=paper&limit=100&cursor=' + papers.next_cursor);
  expect(papersNext.items).toMatchObject([{ kind: 'paper' }, { kind: 'paper' }]);
  expect(papersNext.next_cursor).toBeNull();
  const path = '/api/v1/changes?activity=true&limit=100';
  const before = await f.request(path);
  expect(before.status).toBe(200);
  expect((await before.json()).items).toContainEqual(expect.objectContaining({ entry: { slug: 'amber-loom', name: 'Amber Loom', ring: 'adopt' } }));
  f.db.exec(`UPDATE entries SET visibility = 'signed_in' WHERE id = '${id(1)}'`);
  const after = await f.request(path, 'guest', 'GET', undefined, { 'If-None-Match': before.headers.get('ETag')! });
  expect(after.status).toBe(200);
  expect((await after.json()).items).not.toContainEqual(expect.objectContaining({ entry_id: id(1) }));
  const member = await f.request(path, 'member');
  expect(member.headers.get('Cache-Control')).toBe('private, no-store');
  expect((await member.json()).items).toContainEqual(expect.objectContaining({ entry_id: id(1) }));
});

it('meets AA contrast for text, chip foregrounds, and radar axes in both token palettes', () => {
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
    const wash = '#' + [1, 3, 5].map(index => Math.round(
      Number.parseInt(tokens.accent.slice(index, index + 2), 16) * .14 +
      Number.parseInt(tokens.panel.slice(index, index + 2), 16) * .86,
    ).toString(16).padStart(2, '0')).join('');
    for (const background of [tokens.panel, wash]) expect(ratio(tokens['radar-axis'], background), theme + ' radar axis').toBeGreaterThanOrEqual(3);
  }
});
