import { api, empty, h, icon, join, logo, persist, role, routes, slug, stored, stringJSON } from './core.js';

const skeleton = '<div class="skeleton" aria-hidden="true"><span class="sk sk-title"></span><span class="sk sk-line"></span><span class="sk sk-line short"></span><div class="sk-grid"><span class="sk sk-block"></span><span class="sk sk-block"></span></div></div><p role="status" class="sr-only">Loading the board...</p>';
const dark = matchMedia('(prefers-color-scheme: dark)');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const defaults = { theme: 'system', style: 'decorative', motion: 'system', density: 'comfortable', display: 'serif', accent: '', grain: false, flourish: true, frames: true, vignette: true, ornaments: true, columns: ['kind', 'hosting', 'license_class', 'ring', 'house_status', 'standings', 'heat'] };
export const settings = { ...defaults, ...stored('prefs', {}) };
const accentPresets = [['', 'Codex gold'], ['rose', 'Rose'], ['sage', 'Sage'], ['lapis', 'Lapis'], ['copper', 'Copper']];
const effects = [
  ['frames', 'Double frames', 'Inset double rules around panels.'],
  ['vignette', 'Vignette', 'Warm light at the top and bottom of the page.'],
  ['flourish', 'Diamond rule', 'A gold rule and diamond under the header.'],
  ['ornaments', 'Ornaments', 'Small diamonds beside headings and lists.'],
  ['grain', 'Paper grain', 'A fine paper texture over the page.'],
];
const modifier = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '') ? 'Cmd' : 'Ctrl';
const segmented = (key, label, values) => `<fieldset class="setting"><legend>${h(label)}</legend><div class="segmented">${join(values.map(([value, text]) => `<label><input type="radio" name="${key}" value="${h(value)}"${settings[key] === value ? ' checked' : ''}><span>${h(text)}</span></label>`))}</div></fieldset>`;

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
  const motion = reduced.matches || settings.motion === 'reduced' ? 'reduced' : 'full';
  Object.assign(root.dataset, { theme, motion, style: settings.style, density: settings.density, display: settings.display,
    grain: settings.grain, frames: settings.frames, vignette: settings.vignette, flourish: settings.flourish, ornaments: settings.ornaments });
  root.style.removeProperty('--custom-accent');
  const style = getComputedStyle(root);
  const hex = resolveAccent(settings.accent, style);
  const valid = !settings.accent || (/^#[a-f\d]{6}$/i.test(hex) &&
    ['--bg', '--panel'].every(token => contrast(hex, style.getPropertyValue(token).trim()) >= 4.5));
  // A preset stays a token reference so it follows the light and dark palettes.
  if (valid && settings.accent) root.style.setProperty('--custom-accent', hex === settings.accent ? hex : 'var(--accent-' + settings.accent + ')');
  document.querySelectorAll('[data-action="style"]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.value === settings.style)));
  const toggle = document.querySelector('[data-action="theme"]');
  if (toggle) {
    toggle.setAttribute('aria-pressed', String(theme === 'dark'));
    toggle.innerHTML = icon(theme === 'dark' ? 'sun' : 'moon');
  }
  return valid;
}

export function resolveAccent(value, style = getComputedStyle(document.documentElement)) {
  if (!value) return style.getPropertyValue('--accent').trim();
  return accentPresets.some(([key]) => key && key === value) ? style.getPropertyValue('--accent-' + value).trim() : value;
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
    window.addEventListener('beforeprint', this.printing);
    window.addEventListener('afterprint', this.printed);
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
    window.removeEventListener('beforeprint', this.printing);
    window.removeEventListener('afterprint', this.printed);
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
    const links = [['/', 'Board'], ['/arenas', 'Arenas'], ['/sources', 'Sources'], ['/changes', 'Changes'], ['/tricks', 'Tricks'], ...(role.tier === 'owner' ? [['/runs', 'Runs']] : [])];
    const account = role.tier === 'public' ? 'Sign in' : role.tier === 'owner' ? 'Owner' : 'Account';
    this.innerHTML = `<header class="site"><div class="shell"><a href="/" class="brand" aria-label="Intel home">${logo()}<span class="brand-text"><span class="brand-name">Intel</span><span class="brand-tag">Technology and ideas, tracked</span></span></a><nav class="site-nav" aria-label="Main navigation">${join(links.map(([href, label]) => `<a href="${href}">${label}</a>`))}</nav><div class="actions"><button class="search-launch" type="button" data-modal="search" aria-label="Search" aria-keyshortcuts="Control+K Meta+K /">${icon('search')}<span class="search-label">Search</span><kbd>${modifier} K</kbd></button><div class="segmented compact style-switch" role="group" aria-label="Panel style"><button type="button" data-action="style" data-value="simple" aria-pressed="${settings.style === 'simple'}">Simple</button><button type="button" data-action="style" data-value="decorative" aria-pressed="${settings.style === 'decorative'}">Decorative</button></div><button class="icon-button" type="button" data-action="theme" aria-keyshortcuts="T" aria-label="Dark theme">${icon('sun')}</button><button class="icon-button" type="button" data-modal="settings" aria-label="Settings" aria-keyshortcuts=",">${icon('settings')}</button><button class="account-button" type="button" data-modal="account" aria-label="${account}">${icon('user')}<span>${account}</span></button></div></div></header><main id="main" class="shell" tabindex="-1" aria-busy="true">${skeleton}</main><footer class="site"><div class="shell"><span class="footer-brand">${logo('logo small')}Intel</span><a href="/llms.txt">Site guide</a><a href="/changes">Recent changes</a><button type="button" class="link-button" data-modal="help" aria-keyshortcuts="?">${icon('keyboard')}Keyboard shortcuts</button><span role="status" data-connection></span></div></footer><p class="sr-only" role="status" data-app-status></p><dialog aria-labelledby="dialog-title"></dialog>`;
    apply();
    this.connection();
  }

  connection = () => {
    const message = this.querySelector('[data-connection]');
    if (message) message.textContent = navigator.onLine ? '' : 'Offline. Local preferences are available.';
    if (navigator.onLine && this.querySelector('main > [role="alert"]')) void this.render(false);
  };

  pop = () => this.render();

  announce(message) {
    this.querySelector('[data-app-status]').textContent = message;
  }

  navigate(url, focus = true) {
    if (url.href !== location.href) history.pushState(null, '', url);
    return this.render(focus);
  }

  async render(focus = true) {
    this.controller?.abort();
    this.announce('');
    this.controller = new AbortController();
    const controller = this.controller;
    const url = new URL(location.href);
    const [group = '', ...parts] = url.pathname.slice(1).split('/').map(value => {
      try { return decodeURIComponent(value); } catch { return value; }
    });
    const main = this.querySelector('main');
    main.setAttribute('aria-busy', 'true');
    if (!main.querySelector('h1')) main.innerHTML = skeleton;
    this.querySelectorAll('header nav a').forEach(link => {
      const current = link.pathname === url.pathname || (link.pathname !== '/' && url.pathname.startsWith(link.pathname + '/'));
      if (current) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    try {
      const render = routes.get(group);
      const result = render ? await render({ app: this, url, parts, signal: controller.signal }) : `<section class="panel state-panel"><span class="state-icon">${icon('question')}</span><h1>Page not found</h1><p class="lede">No page matches this address.</p><div class="actions"><a class="button primary" href="/">Open the board</a><button type="button" data-modal="search">${icon('search')}Search</button></div></section>`;
      if (controller.signal.aborted) return;
      main.innerHTML = result;
      main.classList.remove('entering');
      if (focus) {
        void main.offsetWidth;
        main.classList.add('entering');
      }
      document.title = (main.querySelector('h1')?.textContent || 'Board') + ' | Intel';
      main.dispatchEvent(new CustomEvent('intel:render', { bubbles: true }));
      if (focus) (main.querySelector('h1[tabindex="-1"]') ?? main).focus({ preventScroll: true });
    } catch (error) {
      if (controller.signal.aborted) return;
      const title = navigator.onLine || error.ownerSignIn ? (error.message || 'The page could not load') : 'The board is offline';
      const verify = error.status === 403 && error.verification;
      const retry = ![401, 403, 404].includes(error.status);
      const action = error.ownerSignIn ? '<a class="button primary" href="' + h(error.ownerSignIn) + '" data-reload>Try again.</a>' : verify ? '<a class="button primary" href="' + h(url.pathname + url.search) + '" data-reload>Verify access</a>' : retry ? '<button type="button" class="primary" data-action="retry">' + icon('retry') + 'Try again</button>' : '';
      const detail = !navigator.onLine ? 'Local preferences still work. The board reloads when the connection returns.' : verify ? 'Verification is required to continue.' : error.status === 403 ? 'This account does not have permission to open this page.' : error.status === 404 ? 'The record may have moved, or it is not visible to this account.' : 'The board could not complete the request.';
      main.innerHTML = `<section class="panel state-panel" role="alert"><span class="state-icon">${icon('alert')}</span><h1 tabindex="-1">${h(title)}</h1><p class="lede">${h(detail)}</p><div class="actions">${action}<a class="button" href="/">Open the board</a></div></section>`;
      document.title = title + ' | Intel';
      main.querySelector('h1').focus({ preventScroll: true });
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
      settings.style = element.dataset.value || (settings.style === 'simple' ? 'decorative' : 'simple');
      return void savePreferences();
    }
    if (action === 'print') return void window.print();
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
    else if (event.key === '/') { event.preventDefault(); this.open('search'); }
    else if (event.key === ',') this.open('settings');
    else if (event.key.toLowerCase() === 't' && !event.shiftKey) {
      settings.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      savePreferences();
    }
  };

  printing = () => {
    for (const details of this.querySelectorAll('main details:not([open])')) {
      details.open = true;
      details.dataset.printOpened = '';
    }
  };

  printed = () => {
    for (const details of this.querySelectorAll('main details[data-print-opened]')) {
      details.open = false;
      delete details.dataset.printOpened;
    }
  };

  open(name) {
    const dialog = this.querySelector('dialog');
    if (dialog.open && dialog.dataset.modal === name) return;
    if (dialog.open) dialog.close();
    dialog.dataset.modal = name;
    const titles = { search: 'Search Intel', settings: 'Settings', account: role.tier === 'public' ? 'Sign in' : 'Account', help: 'Keyboard shortcuts' };
    const next = encodeURIComponent(location.pathname + location.search);
    const ownerLinks = [['/runs', 'Runs'], ['/watchlist', 'Watch list'], ['/decisions', 'Awaiting decision'], ['/candidates', 'Candidates'], ['/fit', 'Fit board'], ['/needs', 'Needs']];
    const keys = [[[modifier, 'K', 'or', '/'], 'Open search.'], [['T'], 'Switch between the light and dark themes.'], [[','], 'Open settings.'], [['?'], 'Open this guide.'], [['Esc'], 'Close the active dialog.'], [['Tab'], 'Move between controls and enter or leave the radar.'], [['Arrow keys'], 'Move between radar points and search results.'], [['Home', 'End'], 'Jump to the first or last radar point.']];
    const bodies = {
      search: `<label class="field search-field"><span class="sr-only">Search entries, arenas, and sources</span>${icon('search')}<input type="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="palette-options" data-palette autofocus autocomplete="off" placeholder="Search entries, arenas, and sources"></label><ul class="palette-list" id="palette-options" role="listbox" aria-label="Search results and quick actions" hidden></ul><p role="status" data-search-status></p>`,
      settings: `<form class="settings" data-settings><section class="setting-group"><h3>Appearance</h3>${segmented('theme', 'Theme', [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']])}${segmented('style', 'Style', [['simple', 'Simple'], ['decorative', 'Decorative']])}${segmented('display', 'Display type', [['serif', 'Serif italic'], ['sans', 'Sans']])}</section><section class="setting-group"><h3>Accent</h3><fieldset class="setting"><legend>Accent color for links, focus, and highlights</legend><div class="swatches">${join(accentPresets.map(([value, text]) => `<label class="swatch" style="--swatch:var(--accent${value ? '-' + value : ''})"><input type="radio" name="accent" value="${value}"${settings.accent === value ? ' checked' : ''}><span class="swatch-dot" aria-hidden="true"></span><span>${text}</span></label>`))}</div></fieldset><div class="accent-custom"><label class="field">Custom hex color<input name="accent" data-accent-text placeholder="#8a5708" value="${h(/^#/.test(settings.accent) ? settings.accent : '')}" aria-describedby="contrast" spellcheck="false" autocomplete="off"></label><label class="color-pick"><span class="sr-only">Pick a custom color</span><input type="color" data-accent-picker value="${h(/^#[a-f\d]{6}$/i.test(settings.accent) ? settings.accent : '#8a5708')}"></label></div><p id="contrast" class="contrast-note" role="status"></p></section><section class="setting-group"><h3>Layout and motion</h3>${segmented('density', 'Row density', [['comfortable', 'Comfortable'], ['compact', 'Compact']])}${segmented('motion', 'Motion', [['system', 'System'], ['full', 'Full'], ['reduced', 'Reduced']])}</section><section class="setting-group effects"><h3>Decorative effects</h3><p class="muted" data-effects-note></p>${join(effects.map(([key, label, hint]) => `<label class="switch"><input type="checkbox" role="switch" name="${key}"${settings[key] ? ' checked' : ''}><span class="switch-track" aria-hidden="true"></span><span class="switch-text"><span>${label}</span><small>${hint}</small></span></label>`))}</section><p><button type="button" data-reset-settings>Restore defaults</button></p></form>`,
      account: role.tier === 'public' ? `<p>You are viewing the public board. Signing in adds personal states, notes, watches, saved presets, and a private feed.</p><p><a class="button primary" href="/auth/login?next=${next}" data-reload>${icon('user')}Sign in</a></p>` : `<p class="eyebrow">${role.tier === 'owner' ? 'Owner' : 'Signed in'}</p><nav class="account-links" aria-label="Account"><a href="/me">My board</a><a href="/submit">Submit</a>${role.tier === 'owner' ? join(ownerLinks.map(([path, text]) => '<a href="' + path + '">' + h(text) + '</a>')) : ''}</nav><form action="/auth/logout" method="post"><button type="submit">Sign out</button></form>`,
      help: `<dl class="shortcuts">${join(keys.map(([combo, text]) => `<div><dt>${join(combo.map(key => key === 'or' ? '<span class="muted">or</span>' : '<kbd>' + h(key) + '</kbd>'))}</dt><dd>${h(text)}</dd></div>`))}</dl><p class="muted">Single-key shortcuts pause while a text field has focus.</p>`,
    };
    dialog.innerHTML = `<section class="panel"><header><h2 id="dialog-title">${titles[name]}</h2><button type="button" class="icon-button" data-close aria-label="Close"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button></header>${bodies[name]}</section>`;
    if (!dialog.open) dialog.showModal();
    if (name === 'search') this.palette(dialog);
    if (name === 'settings') this.settingsForm(dialog);
  }

  settingsForm(dialog) {
    const form = dialog.querySelector('[data-settings]');
    const text = form.querySelector('[data-accent-text]');
    const picker = form.querySelector('[data-accent-picker]');
    const note = form.querySelector('#contrast');
    const report = accepted => {
      const style = getComputedStyle(document.documentElement);
      const hex = resolveAccent(settings.accent, style);
      const ratios = ['--bg', '--panel'].map(token => /^#[a-f\d]{6}$/i.test(hex) ? contrast(hex, style.getPropertyValue(token).trim()) : 0);
      note.dataset.state = accepted ? 'pass' : 'fail';
      note.textContent = !accepted ? 'This accent needs a 4.5:1 contrast ratio against the page and panels in the current theme, so the default accent stays active.'
        : 'Contrast ' + ratios[0].toFixed(1) + ':1 on the page and ' + ratios[1].toFixed(1) + ':1 on panels. Passes WCAG AA.';
      form.querySelector('[data-effects-note]').textContent = settings.style === 'decorative' ? 'Each effect is independent.' : 'Effects apply in the Decorative style.';
      form.querySelector('.effects').toggleAttribute('data-inactive', settings.style !== 'decorative');
    };
    form.addEventListener('change', event => {
      const target = event.target;
      if (target === picker) {
        text.value = picker.value;
        settings.accent = picker.value;
      } else if (target.name) settings[target.name] = target.type === 'checkbox' ? target.checked : target.value.trim();
      if (target.name === 'accent' && target.type === 'radio') text.value = '';
      if (target === text || target === picker) form.querySelectorAll('input[type="radio"][name="accent"]').forEach(input => { input.checked = false; });
      report(savePreferences());
    });
    form.querySelector('[data-reset-settings]').addEventListener('click', () => {
      const columns = settings.columns;
      Object.assign(settings, defaults, { columns });
      savePreferences();
      this.querySelector('dialog').close();
      this.open('settings');
    });
    report(savePreferences());
  }

  palette(dialog) {
    const input = dialog.querySelector('[data-palette]');
    const results = dialog.querySelector('#palette-options');
    const status = dialog.querySelector('[data-search-status]');
    const actions = [
      { label: 'View recent changes', href: '/changes' },
      { label: 'Browse arenas', href: '/arenas' },
      { label: 'Make a submission', href: '/submit' },
      { label: 'Open settings', modal: 'settings' },
      { label: 'Keyboard shortcuts', modal: 'help' },
    ];
    let timer;
    let request;
    let items = [];
    let active = -1;
    const show = (options, message = '') => {
      items = options;
      active = -1;
      input.removeAttribute('aria-activedescendant');
      input.setAttribute('aria-expanded', String(items.length > 0));
      results.hidden = !items.length;
      results.innerHTML = join(items.map(({ label, type }, index) => '<li id="palette-option-' + index + '" role="option" aria-selected="false"><span>' + h(label) + '</span>' + (type ? '<small>' + h(type) + '</small>' : '') + '</li>'));
      status.textContent = message;
    };
    const choose = index => {
      const item = items[index];
      if (!item) return;
      dialog.close();
      if (item.modal) this.open(item.modal);
      else {
        void this.navigate(new URL(item.href, location.href));
        window.scrollTo(0, 0);
      }
    };
    show(actions);
    input.focus();
    input.addEventListener('keydown', event => {
      if (event.isComposing || !items.length) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        choose(Math.max(0, active));
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        results.children[active]?.setAttribute('aria-selected', 'false');
        active = event.key === 'ArrowDown' ? (active + 1) % items.length : (active < 0 ? items.length - 1 : (active - 1 + items.length) % items.length);
        const option = results.children[active];
        option.setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', option.id);
        option.scrollIntoView({ block: 'nearest' });
      }
    });
    results.addEventListener('mousedown', event => event.preventDefault());
    results.addEventListener('click', event => choose([...results.children].indexOf(event.target.closest('[role="option"]'))));
    const close = () => {
      if (dialog.open && dialog.contains(input)) return;
      clearTimeout(timer);
      request?.abort();
      dialog.removeEventListener('close', close);
    };
    dialog.addEventListener('close', close);
    input.addEventListener('input', () => {
      clearTimeout(timer);
      request?.abort();
      const term = input.value.trim();
      if (!term) { show(actions); return; }
      show([], 'Searching...');
      const controller = new AbortController();
      request = controller;
      timer = setTimeout(async () => {
        try {
          const data = await api('search?limit=8&q=' + slug(term), { signal: controller.signal });
          if (controller.signal.aborted) return;
          const options = [
            ...data.items.map(row => ({ label: row.name, href: '/e/' + slug(row.slug), type: 'Entry' })),
            ...data.arenas.map(row => ({ label: row.name, href: '/arena/' + slug(row.slug), type: 'Arena' })),
            ...data.sources.map(row => ({ label: row.title, href: '/source/' + slug(row.id), type: 'Source' })),
          ];
          show(options, options.length ? options.length + (options.length === 1 ? ' result.' : ' results.') : 'No results.');
        } catch {
          if (!controller.signal.aborted) show([], 'Search is unavailable.');
        }
      }, 180);
    });
  }
}


customElements.define('intel-app', IntelApp);
