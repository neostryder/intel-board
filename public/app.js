import { api, empty, entryLink, h, join, persist, register, role, routes, slug, stored, stringJSON } from './core.js';

const dark = matchMedia('(prefers-color-scheme: dark)');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const defaults = { theme: 'system', style: 'decorative', motion: 'system', density: 'comfortable', display: 'serif', accent: '', grain: false, flourish: true, frames: true, vignette: true, columns: ['kind', 'hosting', 'license_class', 'ring', 'house_status', 'standings', 'heat'] };
export const settings = { ...defaults, ...stored('prefs', {}) };
const selected = (group, value) => settings[group] === value ? ' selected' : '';
const options = (key, values) => join(values.map(item => '<option value="' + h(item) + '"' + selected(key, item) + '>' + h(item) + '</option>'));

function luminance(hex) {
  const values = [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return .2126 * values[0] + .7152 * values[1] + .0722 * values[2];
}
export function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((first, second) => second - first);
  return (values[0] + .05) / (values[1] + .05);
}

function apply() {
  const root = document.documentElement;
  const theme = settings.theme === 'system' ? (dark.matches ? 'dark' : 'light') : settings.theme;
  const motion = settings.motion === 'system' ? (reduced.matches ? 'reduced' : 'full') : settings.motion;
  Object.assign(root.dataset, { theme, motion, style: settings.style, density: settings.density, display: settings.display,
    grain: settings.grain, frames: settings.frames, vignette: settings.vignette, flourish: settings.flourish });
  root.style.removeProperty('--custom-accent');
  const style = getComputedStyle(root);
  const valid = !settings.accent || (/^#[a-f\d]{6}$/i.test(settings.accent) &&
    ['--bg', '--panel'].every(token => contrast(settings.accent, style.getPropertyValue(token).trim()) >= 4.5));
  if (valid && settings.accent) root.style.setProperty('--custom-accent', settings.accent);
  return valid;
}

let saveTimer;
export function savePreferences() {
  persist('prefs', settings);
  if (role.tier !== 'public') {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => api('me', { method: 'PATCH', data: { prefs: settings } }).catch(() => {}), 250);
  }
  return apply();
}

class IntelApp extends HTMLElement {
  connectedCallback() {
    this.addEventListener('click', this.click);
    window.addEventListener('popstate', this.pop);
    window.addEventListener('keydown', this.shortcuts);
    window.addEventListener('offline', this.connection);
    window.addEventListener('online', this.connection);
    dark.addEventListener('change', apply);
    reduced.addEventListener('change', apply);
    apply();
    void this.start();
  }

  disconnectedCallback() {
    this.removeEventListener('click', this.click);
    window.removeEventListener('popstate', this.pop);
    window.removeEventListener('keydown', this.shortcuts);
    window.removeEventListener('offline', this.connection);
    window.removeEventListener('online', this.connection);
    dark.removeEventListener('change', apply);
    reduced.removeEventListener('change', apply);
    this.controller?.abort();
  }

  async start() {
    this.shell();
    try {
      Object.assign(role, await api('me'));
      Object.assign(settings, stringJSON(role.prefs_json, {}));
      apply();
      this.shell();
    } catch { /* The board supports a verified guest. */ }
    await this.render(false);
    persist('visit', new Date().toISOString());
    if (role.tier !== 'public') await api('me', { method: 'PATCH', data: { visit: true } }).catch(() => {});
  }

  shell() {
    this.innerHTML = `<header class="site"><div class="shell"><a href="/" class="brand" aria-label="Intel home">Intel</a><nav aria-label="Main navigation">${join([['/', 'Board'], ['/arenas', 'Arenas'], ['/sources', 'Sources'], ['/changes', 'Changes'], ['/tricks', 'Tricks'], ...(role.tier === 'owner' ? [['/runs', 'Runs']] : [])].map(([href, label]) => `<a href="${href}">${label}</a>`))}</nav><div class="actions"><button class="search-launch" type="button" data-modal="search">Search <kbd>Ctrl / Cmd K</kbd></button><button type="button" data-action="theme">Theme</button><button type="button" data-action="style">Style</button><button type="button" data-modal="settings">Settings</button><button type="button" data-modal="account">Account</button></div></div></header><main id="main" class="shell" tabindex="-1" aria-busy="true"><p role="status">Loading the board...</p></main><footer><div class="shell"><span>Intel</span><a href="/llms.txt">Site guide</a><button type="button" data-modal="help">Keyboard shortcuts</button><span role="status" data-connection></span></div></footer><dialog aria-labelledby="dialog-title"></dialog>`;
    this.connection();
  }

  connection = () => {
    const message = this.querySelector('[data-connection]');
    if (message) message.textContent = navigator.onLine ? '' : 'Offline. Local preferences are available.';
  };

  pop = () => this.render();

  navigate(url, focus = true) {
    if (url.href !== location.href) history.pushState(null, '', url);
    return this.render(focus);
  }

  async render(focus = true) {
    this.controller?.abort();
    this.controller = new AbortController();
    const controller = this.controller;
    const url = new URL(location.href);
    const [group = '', ...parts] = url.pathname.slice(1).split('/').map(value => {
      try { return decodeURIComponent(value); } catch { return value; }
    });
    const main = this.querySelector('main');
    main.setAttribute('aria-busy', 'true');
    if (!main.querySelector('h1')) main.innerHTML = '<p role="status">Loading the board...</p>';
    this.querySelectorAll('header nav a').forEach(link => {
      const current = link.pathname === url.pathname || (link.pathname !== '/' && url.pathname.startsWith(link.pathname + '/'));
      if (current) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    try {
      const render = routes.get(group);
      const result = render ? await render({ app: this, url, parts, signal: controller.signal }) : '<h1>Page not found</h1><p><a href="/">Open the board</a></p>';
      if (controller.signal.aborted) return;
      main.innerHTML = result;
      document.title = (main.querySelector('h1')?.textContent || 'Board') + ' | Intel';
      main.dispatchEvent(new CustomEvent('intel:render', { bubbles: true }));
      if (focus) main.focus({ preventScroll: true });
    } catch (error) {
      if (controller.signal.aborted) return;
      const title = navigator.onLine ? (error.message || 'The page could not load') : 'The board is offline';
      const action = error.status === 403 ? '<a href="' + h(url.pathname + url.search) + '" data-reload>Verify access</a>' : '<button type="button" data-action="retry">Try again</button>';
      main.innerHTML = `<section class="panel" role="alert"><h1>${h(title)}</h1>${action}</section>`;
    } finally {
      if (!controller.signal.aborted) main.setAttribute('aria-busy', 'false');
    }
  }

  click = event => {
    const element = event.target.closest('a,button');
    if (!element) return;
    const action = element.dataset.action;
    if (action === 'retry') return void this.render();
    if (action === 'theme') {
      settings.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      return void savePreferences();
    }
    if (action === 'style') {
      settings.style = settings.style === 'simple' ? 'decorative' : 'simple';
      return void savePreferences();
    }
    if (element.dataset.modal) return this.open(element.dataset.modal);
    if (element.dataset.close !== undefined) return this.querySelector('dialog').close();
    if (element.tagName !== 'A' || event.defaultPrevented || element.hasAttribute('download') || element.hasAttribute('data-reload') || element.target || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = new URL(element.href);
    if (target.origin !== location.origin || target.hash || /^\/(auth\/|api\/|llms|robots|sitemap)/.test(target.pathname) || /\.(json|md|svg)$/.test(target.pathname)) return;
    event.preventDefault();
    this.querySelector('dialog').close();
    void this.navigate(target);
    window.scrollTo(0, 0);
  };

  shortcuts = event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      this.open('search');
      return;
    }
    if (event.target.closest?.('input, textarea, select, [contenteditable]') || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '?') this.open('help');
  };

  open(name) {
    const dialog = this.querySelector('dialog');
    if (dialog.open && dialog.dataset.modal === name) return;
    if (dialog.open) dialog.close();
    dialog.dataset.modal = name;
    const titles = { search: 'Search Intel', settings: 'Settings', account: 'Account', help: 'Keyboard shortcuts' };
    const next = encodeURIComponent(location.pathname + location.search);
    const ownerLinks = ['/runs', '/watchlist', '/decisions', '/fit', '/needs', '/candidates'];
    const bodies = {
      search: '<label class="field">Search entries, arenas, and sources<input type="search" data-palette autofocus autocomplete="off"></label><div data-search-results role="status"></div>',
      settings: `<form class="stack" data-settings><div class="form-grid">${join(Object.entries({ theme: ['system', 'light', 'dark'], style: ['simple', 'decorative'], motion: ['system', 'full', 'reduced'], density: ['comfortable', 'compact'], display: ['serif', 'sans'] }).map(([key, values]) => `<label>${h(key[0].toUpperCase() + key.slice(1))}<select name="${key}">${options(key, values)}</select></label>`))}</div><label class="field">Accent override<input name="accent" placeholder="#8a5708" value="${h(settings.accent)}" aria-describedby="contrast"></label><p id="contrast" role="status"></p><fieldset><legend>Decorative effects</legend><div class="form-grid">${join(['grain', 'frames', 'vignette', 'flourish'].map(key => `<label><span><input type="checkbox" name="${key}"${settings[key] ? ' checked' : ''}> ${key[0].toUpperCase() + key.slice(1)}</span></label>`))}</div></fieldset></form>`,
      account: role.tier === 'public' ? `<p>You are viewing the public board.</p><a class="button primary" href="/auth/login?next=${next}" data-reload>Sign in</a>` : `<p>${role.tier === 'owner' ? 'Owner' : 'Signed in'}</p><div class="chips"><a href="/me">My board</a><a href="/submit">Submit</a>${role.tier === 'owner' ? join(ownerLinks.map(path => '<a href="' + path + '">' + h(path.slice(1)) + '</a>')) : ''}</div><p><a href="/auth/logout" data-reload>Sign out</a></p>`,
      help: '<dl><dt><kbd>Ctrl</kbd> or <kbd>Cmd</kbd> + <kbd>K</kbd></dt><dd>Open search.</dd><dt><kbd>?</kbd></dt><dd>Open this guide.</dd><dt><kbd>Esc</kbd></dt><dd>Close the active dialog.</dd><dt><kbd>Tab</kbd></dt><dd>Move between links and radar points.</dd></dl>',
    };
    dialog.innerHTML = `<section class="panel"><header><h2 id="dialog-title">${titles[name]}</h2><button type="button" data-close>Close</button></header>${bodies[name]}</section>`;
    if (!dialog.open) dialog.showModal();
    if (name === 'search') this.palette(dialog);
    if (name === 'settings') dialog.querySelector('[data-settings]').addEventListener('change', event => {
      const { name, type, checked, value } = event.target;
      settings[name] = type === 'checkbox' ? checked : value.trim();
      const accepted = savePreferences();
      dialog.querySelector('#contrast').textContent = accepted ? '' : 'The accent needs a 4.5:1 contrast ratio against the current theme.';
    });
  }

  palette(dialog) {
    const input = dialog.querySelector('[data-palette]');
    const results = dialog.querySelector('[data-search-results]');
    let timer;
    const actions = '<ul class="palette-list"><li><a href="/changes">View recent changes</a></li><li><a href="/submit">Make a submission</a></li><li><button type="button" data-modal="settings">Open settings</button></li></ul>';
    results.innerHTML = actions;
    input.focus();
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const term = input.value.trim();
      if (!term) { results.innerHTML = actions; return; }
      timer = setTimeout(async () => {
        try {
          const data = await api('search?limit=8&q=' + slug(term));
          if (input.value.trim() !== term) return;
          const links = [...data.items.map(entryLink), ...data.arenas.map(row => `<a href="/arena/${slug(row.slug)}">${h(row.name)} <small>Arena</small></a>`), ...data.sources.map(row => `<a href="/source/${slug(row.id)}">${h(row.title)} <small>Source</small></a>`)];
          results.innerHTML = links.length ? '<ul class="palette-list">' + join(links.map(link => '<li>' + link + '</li>')) + '</ul>' : empty('No results.');
        } catch { results.textContent = 'Search is unavailable.'; }
      }, 180);
    });
  }
}

register('', () => '<h1>Technology radar</h1>');
customElements.define('intel-app', IntelApp);
