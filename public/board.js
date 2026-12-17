import { api, bar, chip, date, empty, entryLink, h, heading, icon, join, nextPage, paramsFor, persist, presets, register, role, slug, stored, stringJSON, table } from './core.js';
import { settings, savePreferences } from './app.js';

const groups = ['Models', 'Tools', 'Techniques', 'Concepts'];
const rings = ['adopt', 'trial', 'assess', 'watch', 'hold'];
const ringNames = ['Adopted', 'Trial', 'Assess', 'Watch', 'Hold'];
const ringMeanings = ['In regular use and recommended.', 'Proven enough to use on real work.', 'Worth a closer look and a small test.', 'Tracked for changes, not yet tested.', 'Paused, superseded, or not advised.'];
const bounds = [0, 15, 27, 37, 45, 50];
const quadrantStart = [90, 0, 180, 270];
export const title = value => String(value ?? '').replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
export const ringName = ring => ringNames[rings.indexOf(ring)] || title(ring);
export const ringChip = (ring, query = new URLSearchParams()) => chip(ringName(ring), filterHref(query, 'ring', ring), ring);

function hash(text) {
  let number = 2166136261;
  for (const char of text) number = Math.imul(number ^ char.charCodeAt(0), 16777619);
  return (number >>> 0) / 4294967296;
}
export function position(item) {
  const ring = Math.max(0, rings.indexOf(item.ring));
  const group = Math.max(0, groups.indexOf(item.quadrant));
  const angle = (quadrantStart[group] + 14 + hash(item.slug + ':angle') * 62) * Math.PI / 180;
  const distance = bounds[ring] + (bounds[ring + 1] - bounds[ring]) * (.15 + .7 * hash(item.slug + ':distance'));
  return { x: 50 + distance * Math.cos(angle), y: 50 - distance * Math.sin(angle), ring };
}

const heatLabel = value => 'Heat ' + Number(value || 0).toFixed(2);
function selection(item, maxHeat, query) {
  if (!item) return empty('No entries match the current filters.');
  const extras = [
    item.hosting && chip(title(item.hosting), filterHref(query, 'hosting', item.hosting)),
    item.license_class && chip(title(item.license_class), filterHref(query, 'license', item.license_class)),
    ...(item.standings || []).slice(0, 2).map(rank => chip('#' + rank.rank + ' of ' + rank.of + ' in ' + rank.arena, filterHref(query, 'arena', rank.slug))),
  ].filter(Boolean);
  return `<p class="eyebrow">${h(item.quadrant)} / ${h(title(item.kind))}</p><h3><a href="/e/${slug(item.slug)}">${h(item.name)}</a></h3><div class="chips">${ringChip(item.ring, query)}${chip(title(item.kind), filterHref(query, 'kind', item.kind), 'kind')}${join(extras)}</div><p>${h(item.summary)}</p><div class="card-foot"><a class="button primary" href="/e/${slug(item.slug)}">Open dossier</a>${bar(item.heat ?? 0, maxHeat, heatLabel(item.heat))}</div>`;
}

const dot = ring => `<span class="point" data-ring="${ring}" aria-hidden="true"><span class="dot"></span></span>`;

class IntelRadar extends HTMLElement {
  connectedCallback() {
    queueMicrotask(() => { if (this.isConnected) this.connect(); });
  }

  connect() {
    const { entries, rings: ringCounts = {}, quadrants = {}, details = {} } = stringJSON(this.querySelector('script')?.textContent, { entries: [] });
    const query = boardQuery(new URLSearchParams(location.search));
    const items = entries.map(item => ({ ...details[item.id], ...item }));
    const maxHeat = Math.max(1, ...items.map(item => Number(item.heat) || 0));
    const points = items.map((item, index) => {
      const { x, y, ring } = position(item);
      const side = x < 22 ? 'start' : x > 78 ? 'end' : 'center';
      return `<a class="point" href="/e/${slug(item.slug)}" data-point="${h(item.id)}" data-ring="${ring}" data-side="${side}" style="--x:${x.toFixed(4)}%;--y:${y.toFixed(4)}%" tabindex="${index === 0 ? 0 : -1}" aria-label="${h(item.name + ', ' + ringNames[ring] + ', ' + item.quadrant)}" aria-description="${h(item.summary)}"><span class="dot" aria-hidden="true"></span><span class="tip" aria-hidden="true">${h(item.name)}</span></a>`;
    });
    const grid = `<svg class="radar-grid" viewBox="0 0 100 100" aria-hidden="true" focusable="false">${join(bounds.slice(1).map((bound, index) => `<circle class="band band-${index}" cx="50" cy="50" r="${bound - .3}"/>`).reverse())}${join(bounds.slice(1).map((bound, index) => `<circle class="ring-${index}${index === 4 ? ' outer' : ''}" cx="50" cy="50" r="${bound - .3}"/>`))}<circle class="outer-2" cx="50" cy="50" r="48.6"/><line x1="0" y1="50" x2="100" y2="50"/><line x1="50" y1="0" x2="50" y2="100"/></svg>`;
    const quadrantLabels = join(groups.map((group, index) => `<a class="quadrant q${index}" href="${h(filterHref(query, 'quadrant', query.get('quadrant') === group ? '' : group))}"><span>${group}</span><small>${quadrants[group] ?? 0} ${quadrants[group] === 1 ? 'entry' : 'entries'}</small></a>`));
    const ringLabels = join(ringNames.map((name, index) => `<span class="ring-label" data-ring="${index}" style="--offset:${50 - (bounds[index] + bounds[index + 1]) / 2}%" aria-hidden="true">${name}</span>`));
    const legend = join(rings.map((ring, index) => `<li><a href="${h(filterHref(query, 'ring', query.get('ring') === ring ? '' : ring))}"${query.get('ring') === ring ? ' aria-current="true"' : ''}>${dot(index)}<b>${ringNames[index]}</b><span class="count">${ringCounts[ring] ?? 0}</span><small>${ringMeanings[index]}</small></a></li>`));
    const picker = items.length > 1 ? '<label class="radar-picker">Select a radar entry<select data-radar-picker>' + join(items.map(item => '<option value="' + h(item.id) + '">' + h(item.name) + '</option>')) + '</select></label>' : '';
    this.innerHTML = `<div class="radar-layout"><figure class="radar-figure"><div class="radar" role="group" aria-label="Technology radar with ${items.length} entries. Arrow keys move between points, and each point opens an entry dossier.">${grid}${ringLabels}${quadrantLabels}${join(points)}</div><figcaption class="sr-only">Rings from the center outward: ${ringNames.join(', ')}. Quadrants: ${groups.join(', ')}.</figcaption></figure><aside class="radar-card" aria-label="Selected radar entry">${picker}<div data-radar-preview>${selection(items[0], maxHeat, query)}</div></aside><ul class="radar-legend" aria-label="Rings">${legend}</ul></div><p class="radar-note">Each point is one entry. The ring shows its adoption stage, and the shape of each point repeats the ring. Select a ring or quadrant to filter the board.</p><details class="radar-list"><summary>Radar entries as a list</summary><ul class="clean">${join(items.map(item => '<li>' + entryLink(item) + ' ' + ringChip(item.ring, query) + ' <small>' + h(item.quadrant) + '</small></li>'))}</ul></details>`;
    const preview = this.querySelector('.radar-card');
    const detailsCard = preview.querySelector('[data-radar-preview]');
    const select = preview.querySelector('[data-radar-picker]');
    const all = [...this.querySelectorAll('[data-point]')];
    let hover;
    const show = point => {
      if (!point || point.hasAttribute('data-active')) return;
      this.querySelector('[data-active]')?.removeAttribute('data-active');
      point.setAttribute('data-active', '');
      if (select) select.value = point.dataset.point;
      detailsCard.innerHTML = selection(items[all.indexOf(point)], maxHeat, query);
    };
    all[0]?.setAttribute('data-active', '');
    select?.addEventListener('change', () => {
      clearTimeout(hover);
      show(all[select.selectedIndex]);
    });
    this.addEventListener('pointerover', event => {
      clearTimeout(hover);
      const point = event.target.closest?.('[data-point]');
      if (point && !preview.contains(document.activeElement) && !all.includes(document.activeElement)) {
        hover = setTimeout(() => show(point), 150);
      }
    });
    this.addEventListener('pointerout', () => clearTimeout(hover));
    this.addEventListener('focusin', event => {
      clearTimeout(hover);
      const point = event.target.closest?.('[data-point]');
      if (!point) return;
      this.querySelector('[data-point][tabindex="0"]').tabIndex = -1;
      point.tabIndex = 0;
      show(point);
    });
    this.addEventListener('keydown', event => {
      const point = event.target.closest?.('[data-point]');
      if (!point) return;
      const index = all.indexOf(point);
      const next = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: all.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      all[(next + all.length) % all.length].focus();
    });
  }
}
customElements.define('intel-radar', IntelRadar);

const columnNames = { kind: 'Kind', hosting: 'Hosting', license_class: 'License', modality: 'Modality', size_label: 'Size', vendor: 'Vendor', maturity: 'Maturity', cost_class: 'Cost', ring: 'Ring', house_status: 'Status', standings: 'Arena ranks', heat: 'Heat' };
const filterKeys = { license_class: 'license', size_label: 'size', cost_class: 'cost', house_status: 'status' };
const filterNames = { q: 'Search', include_terms: 'Include', exclude_terms: 'Exclude', quadrant: 'Quadrant', ring: 'Ring', kind: 'Kind', status: 'Status', hosting: 'Hosting', license: 'License', maturity: 'Maturity', cost: 'Cost', vendor: 'Vendor', modality: 'Modality', size: 'Size', stage: 'Stage', tag: 'Tag', arena: 'Arena', due: 'Recheck due', memory_max: 'Fits in GB' };
const standingChip = (rank, href) => chip('#' + rank.rank + ' of ' + rank.of + ' in ' + rank.arena, href);
export function entryChips(row, skip = [], query = new URLSearchParams()) {
  const link = (key, value) => filterHref(query, key, value);
  return join([
    ...Object.entries(columnNames).filter(([key]) => !['standings', 'heat', ...skip].includes(key) && row[key]).map(([key]) => key === 'ring' ? ringChip(row.ring, query) : chip(title(row[key]), link(filterKeys[key] || key, row[key]), key === 'kind' ? 'kind' : key === 'house_status' ? row[key] : '')),
    ...(!row.size_label && row.active_params ? [chip(row.active_params + ' active parameters')] : []),
    ...(row.memory_gb ? [chip('Fits ' + row.memory_gb + ' GB', link('memory_max', row.memory_gb))] : []),
    ...(row.tags || []).map(tag => chip('#' + tag, link('tag', tag))),
    ...(skip.includes('standings') ? [] : (row.standings || []).map(rank => standingChip(rank, link('arena', rank.slug)))),
    ...(row.private_fields || []).filter(field => ['host-fit', 'docket-link'].includes(field.field)).map(field => chip(field.value)),
  ]);
}

const boardQuery = params => new URLSearchParams([...params].filter(([key]) => Object.hasOwn(filterNames, key) || ['sort', 'limit', 'cursor'].includes(key)));

function filterHref(current, key, value) {
  const next = new URLSearchParams(current);
  if (key === 'tag' && value) {
    if (!next.getAll(key).includes(String(value))) next.append(key, value);
  } else if (value) next.set(key, value);
  else next.delete(key);
  next.delete('cursor');
  return '/?' + next;
}

function results(data, query) {
  const cols = settings.columns.filter(key => Object.hasOwn(columnNames, key));
  const sort = query.get('sort') ?? 'name';
  const maxHeat = Math.max(1, ...data.items.map(row => Number(row.heat) || 0));
  const headingSort = (key, text) => {
    const active = key === sort.replace(/^-/, '');
    const descending = sort.startsWith('-');
    return `<a href="${h(filterHref(query, 'sort', active && !descending ? '-' + key : key))}"${active ? ' class="sorted"' : ''} aria-label="Sort by ${h(text)}${active ? ', currently ' + (descending ? 'descending' : 'ascending') : ''}">${h(text)}${active ? icon(descending ? 'down' : 'up') : ''}</a>`;
  };
  const cells = (row, key) => {
    const value = row[key];
    if (key === 'ring') return ringChip(value, query);
    if (key === 'standings') return value?.length ? `<div class="chips tight">${join(value.map(rank => standingChip(rank, filterHref(query, 'arena', rank.slug))))}</div>` : '<span class="muted">Unranked</span>';
    if (key === 'heat') return bar(value ?? 0, maxHeat, heatLabel(value));
    return value ? chip(title(value), filterHref(query, filterKeys[key] || key, value), key === 'house_status' ? value : key === 'kind' ? 'kind' : '') : '<span class="muted">None</span>';
  };
  const numeric = cols.includes('heat') ? [cols.indexOf('heat') + 1] : [];
  const wide = ['standings', 'heat'].filter(key => cols.includes(key)).map(key => cols.indexOf(key) + 1);
  const rows = data.items.map(row => {
    const extra = entryChips(row, cols, query);
    return [`<div class="entry-cell"><a class="entry-name" href="/e/${slug(row.slug)}">${h(row.name)}</a>${row.version ? '<span class="entry-meta">v' + h(row.version) + '</span>' : ''}<p class="entry-summary">${h(row.summary)}</p>${extra ? '<div class="chips tight">' + extra + '</div>' : ''}</div>`, ...cols.map(key => cells(row, key))];
  });
  const sortIndex = ['name', ...cols].indexOf(sort.replace(/^-/, ''));
  const markup = table([headingSort('name', 'Entry'), ...cols.map(key => key === 'standings' ? 'Arena ranks' : headingSort(key, columnNames[key]))], rows, 'Entry results', { numeric, wide, sortIndex, descending: sort.startsWith('-'), className: 'results-table', scroll: true });
  const more = nextPage(data, '/', query, 'Next entries');
  return (data.items.length ? markup : empty('No entries match these filters. Remove a filter or clear them all.')) + more;
}

function activeFilters(query) {
  const active = [...query.entries()].filter(([key]) => Object.hasOwn(filterNames, key));
  if (!active.length) return '';
  return `<div class="active-filters" aria-label="Active filters"><span class="label muted">Filtered by</span>${join(active.map(([key, value]) => {
    const next = new URLSearchParams([...query.entries()].filter(([name, item]) => name !== 'cursor' && !(name === key && item === value)));
    const text = filterNames[key] + ': ' + (key === 'ring' ? ringName(value) : key === 'due' ? 'yes' : title(value));
    return `<a class="chip" href="/?${h(next)}" aria-label="Remove filter ${h(text)}">${h(text)}<span class="x" aria-hidden="true">&times;</span></a>`;
  }))}<a class="clear" href="/">Clear all</a></div>`;
}

class IntelResults extends HTMLElement {
  connectedCallback() {
    queueMicrotask(() => { if (this.isConnected) this.connect(); });
  }

  connect() {
    const form = this.querySelector('.result-filters');
    const app = this.closest('intel-app');
    const routeSignal = app.controller.signal;
    const searchStatus = this.querySelector('[data-search-error]');
    let timer;
    let request;
    const change = async replace => {
      if (routeSignal.aborted || !this.isConnected) return;
      const query = boardQuery(new URLSearchParams(location.search));
      for (const key of ['q', 'include_terms', 'exclude_terms']) {
        const text = form.elements[key].value.trim();
        if (text === query.getAll(key).join(',')) continue;
        if (text) query.set(key, text);
        else query.delete(key);
      }
      query.delete('cursor');
      request = new AbortController();
      const signal = AbortSignal.any([routeSignal, request.signal]);
      searchStatus.textContent = '';
      try {
        const [radar, entries] = await boardResults(query, signal);
        if (signal.aborted) return;
        const address = query.size ? '/?' + query : '/';
        if (address !== location.pathname + location.search) history[replace ? 'replaceState' : 'pushState'](null, '', address);
        const active = document.activeElement;
        const radarPanel = app.querySelector('.board-radar');
        const resultTable = this.querySelector('[data-result-table]');
        const filters = this.querySelector('[data-active-filters]');
        if ([radarPanel, resultTable, filters].some(region => region.contains(active))) this.querySelector('h2').focus({ preventScroll: true });
        radarPanel.querySelector('.radar-filters').innerHTML = quadrantFilters(radar, query);
        const graph = document.createElement('intel-radar');
        graph.innerHTML = radarData(radar, entries);
        radarPanel.querySelector('intel-radar').replaceWith(graph);
        this.querySelector('.result-count').textContent = resultCount(entries);
        this.querySelector('[data-results-state]').textContent = JSON.stringify(entries);
        filters.innerHTML = activeFilters(query);
        resultTable.innerHTML = results(entries, query);
        this.querySelectorAll('.presets a[href^="/?"]').forEach(link => {
          if (new URL(link.href).searchParams.toString() === query.toString()) link.setAttribute('aria-current', 'true');
          else link.removeAttribute('aria-current');
        });
      } catch (error) {
        if (!signal.aborted) searchStatus.textContent = error.message;
      }
    };
    const cancel = () => { clearTimeout(timer); request?.abort(); };
    routeSignal.addEventListener('abort', cancel, { once: true });
    form.addEventListener('submit', event => { event.preventDefault(); cancel(); void change(false); });
    form.elements.q.addEventListener('input', event => {
      cancel();
      if (!event.isComposing) timer = setTimeout(() => change(true), 350);
    });
    form.elements.q.addEventListener('compositionend', () => {
      cancel();
      timer = setTimeout(() => change(true), 350);
    });
    this.querySelectorAll('[data-column]').forEach(input => input.addEventListener('change', () => {
      settings.columns = Object.keys(columnNames).filter(key => this.querySelector('[data-column="' + key + '"]').checked);
      savePreferences();
      const state = stringJSON(this.querySelector('[data-results-state]').textContent, {});
      this.querySelector('[data-result-table]').innerHTML = results(state, boardQuery(new URLSearchParams(location.search)));
    }));
    this.querySelector('[data-density]').addEventListener('click', () => {
      settings.density = settings.density === 'compact' ? 'comfortable' : 'compact';
      savePreferences();
      this.querySelector('[data-density]').setAttribute('aria-pressed', settings.density === 'compact');
    });
    this.querySelector('[data-save-preset]').addEventListener('submit', async event => {
      event.preventDefault();
      const input = event.target.elements.name;
      if (!input.value.trim()) return;
      const name = input.value.trim();
      const params = boardQuery(new URLSearchParams(location.search));
      params.delete('cursor');
      const query = Object.fromEntries(Object.entries(Object.groupBy([...params], ([key]) => key)).map(([key, pairs]) => [
        key, pairs.length === 1 ? pairs[0][1] : pairs.map(([, value]) => value),
      ]));
      const message = this.querySelector('[data-preset-status]');
      message.textContent = 'Saving...';
      try {
        if (role.tier === 'public') persist('presets', [...presets(), { name, query }]);
        else await api('me/presets', { method: 'POST', data: { name, scope: 'entries', query } });
        this.querySelector('.presets').insertAdjacentHTML('beforeend', chip(name, '/?' + paramsFor(query)));
        input.value = '';
        message.textContent = 'Preset saved.';
      } catch { message.textContent = 'The preset could not be saved.'; }
    });
  }
}
customElements.define('intel-results', IntelResults);

export const scriptData = (name, value) => `<script type="application/json" ${name}>${JSON.stringify(value).replaceAll('<', '\\u003c')}</script>`;
const resultCount = entries => entries.total + (entries.total === 1 ? ' entry' : ' entries');
const quadrantFilters = (radar, query) => join(['', ...groups].map(key => `<a class="chip" ${(query.get('quadrant') || '') === key ? 'aria-current="true"' : ''} href="${h(filterHref(query, 'quadrant', key))}">${key || 'All'}${key ? ' <small>' + (radar.quadrants[key] ?? 0) + '</small>' : ''}</a>`));
const radarData = (radar, entries) => scriptData('', { ...radar, details: Object.fromEntries(entries.items.map(row => [
  row.id, { hosting: row.hosting, license_class: row.license_class, standings: row.standings, version: row.version },
])) });
function boardResults(query, signal) {
  const params = new URLSearchParams(query);
  for (const key of ['include_terms', 'exclude_terms']) {
    if (params.getAll(key).length > 1) params.set(key, params.getAll(key).join(','));
  }
  const radar = new URLSearchParams(params);
  radar.delete('cursor');
  return Promise.all([api('radar?' + radar, { signal }), api('entries?' + params, { signal })]);
}
const changeLabels = { entry_created: ['new entry', 'new entries'], ring_changed: ['ring move', 'ring moves'], rank_changed: ['rank change', 'rank changes'], status_changed: ['status change', 'status changes'], superseded: ['supersession', 'supersessions'], recheck_due: ['due for recheck', 'due for recheck'], new_sighting: ['new sighting', 'new sightings'] };
register('', async ({ url, signal }) => {
  const query = boardQuery(url.searchParams);
  const since = role.tier === 'public' ? stored('visit', '') : '';
  const changeQuery = new URLSearchParams({ limit: '20', ...(role.tier === 'public' ? { since } : { visit: 'true', watch: 'true' }) });
  const [[radar, entries], changes, saved, needs] = await Promise.all([
    boardResults(query, signal), api('changes?' + changeQuery, { signal }),
    role.tier === 'public' ? { items: presets() } : api('me/presets', { signal }).then(result => ({
      ...result, items: result.items.map(row => ({ name: row.name, query: stringJSON(row.query_json, {}) })),
    })),
    role.tier === 'owner' ? api('owner/needs?status=open&limit=20', { signal }).then(result =>
      [...new Map(result.items.flatMap(need => need.entries).map(entry => [entry.slug, entry])).values()].slice(0, 6)) : [],
  ]);
  const grouped = Object.entries(Object.groupBy(changes.items, event => event.kind)).filter(([kind]) => Object.hasOwn(changeLabels, kind));
  const ribbon = grouped.length ? join(grouped.map(([kind, items]) => `<a class="chip" href="/changes"><b>${items.length}</b> ${changeLabels[kind][items.length === 1 ? 0 : 1]}</a>`)) : '<span class="muted">You are up to date. Nothing new has arrived since your last visit.</span>';
  const range = since ? 'Since ' + date(since) : role.tier === 'public' ? 'Recent activity' : 'Your watches since your last visit';
  const built = [{ name: 'Trial or better', query: { ring: 'adopt,trial' } }, { name: 'Fits 16 GB', query: { memory_max: '16' } }, { name: 'Due for recheck', query: { due: 'true' } }];
  const presetHref = item => '/?' + paramsFor(item.query);
  const current = '/?' + query;
  const filterForm = `<form class="result-filters"><label class="search-input">Search entries<span class="sr-only">, including tags, facts, and sources</span><span class="input-icon">${icon('search')}<input type="search" name="q" value="${h(query.getAll('q').join(','))}" placeholder="Names, facts, tags, and sources"></span></label><label>Include terms<input name="include_terms" value="${h(query.getAll('include_terms').join(','))}" placeholder="Comma-separated"></label><label>Exclude terms<input name="exclude_terms" value="${h(query.getAll('exclude_terms').join(','))}" placeholder="Comma-separated"></label><button type="submit">Apply</button></form>`;
  const tools = `<div class="results-tools"><details><summary>Columns</summary><div class="column-picker" role="group" aria-label="Visible columns">${join(Object.entries(columnNames).map(([key, label]) => `<label><input type="checkbox" data-column="${key}"${settings.columns.includes(key) ? ' checked' : ''}><span>${label}</span></label>`))}</div></details><details><summary>Save this view as a preset</summary><form class="preset-form" data-save-preset><label class="field">Preset name<input name="name" maxlength="80" required></label><button type="submit">Save preset</button><p role="status" data-preset-status></p></form></details><button type="button" class="density" data-density aria-pressed="${settings.density === 'compact'}">Compact rows</button></div>`;
  return `<div class="stack"><section class="ribbon" aria-label="Changes since your last visit"><div class="ribbon-title"><strong>Since your last visit</strong><span>${h(range)}</span></div><div class="chips">${ribbon}</div><a href="/changes">All changes</a></section>${needs.length ? `<section class="ribbon needs" aria-label="For our products"><div class="ribbon-title"><strong>For our products</strong><span>Finds that match an open need</span></div><div class="chips">${join(needs.map(row => chip(row.name, '/e/' + slug(row.slug))))}</div><a href="/needs">Open needs</a></section>` : ''}<section class="panel board-radar"><div class="panel-head">${heading('Technology radar', 'Where each technology and idea stands, at a glance.')}<nav class="chips radar-filters" aria-label="Radar quadrants">${quadrantFilters(radar, query)}</nav></div><intel-radar>${radarData(radar, entries)}</intel-radar></section><section class="panel" id="entries" aria-labelledby="entries-title"><intel-results><div class="results-head"><h2 id="entries-title" tabindex="-1">Entries</h2><p class="result-count" role="status">${resultCount(entries)}</p></div><nav class="chips presets" aria-label="Filter presets"><span class="label">Presets</span>${join([{ name: 'All entries', query: {} }, ...built, ...saved.items].map(item => `<a class="chip" href="${h(presetHref(item))}"${presetHref(item) === current ? ' aria-current="true"' : ''}>${h(item.name)}</a>`))}${saved.next_cursor ? '<a class="chip" href="/me">All saved presets</a>' : ''}</nav>${filterForm}<p role="status" data-search-error></p>${tools}<div data-active-filters>${activeFilters(query)}</div><div data-result-table>${results(entries, query)}</div>${scriptData('data-results-state', entries)}</intel-results></section></div>`;
});

const changeText = { entry_created: 'Entry added', ring_changed: 'Moved to a new ring', rank_changed: 'Arena rank changed', status_changed: 'Status changed', superseded: 'Superseded', recheck_due: 'Due for recheck', new_sighting: 'New sighting' };
register('changes', async ({ url, signal }) => {
  const query = new URLSearchParams(url.search);
  if (!query.has('limit')) query.set('limit', '30');
  query.set('activity', 'true');
  const result = await api('changes?' + query, { signal });
  const days = Object.entries(Object.groupBy(result.items, row => String(row.occurred_at).slice(0, 10)));
  const subject = ({ entry, arena }) => entry ? entryLink(entry) + ' ' + ringChip(entry.ring) : arena ? `<a href="/arena/${slug(arena.slug)}">${h(arena.name)}</a>` : '';
  const feed = days.length ? '<div class="changes-feed">' + join(days.map(([day, items]) => `<section class="change-day"><h3><time datetime="${h(day)}">${h(date(day))}</time></h3><ul class="timeline">${join(items.map(row => `<li data-kind="${h(row.kind)}"><span class="eyebrow">${h(changeText[row.kind] || title(row.kind))}</span><div class="row-line">${subject(row)}</div></li>`))}</ul></section>`)) + '</div>' : empty('No changes in this period.');
  return `<div class="stack">${heading('Changes', 'New entries, sightings, rankings, and rechecks.')}<section class="panel"><div class="panel-head"><h2>Activity</h2><form method="get" action="/changes" class="inline-form"><label>Since <input type="date" name="since" value="${h(query.get('since'))}"></label><button type="submit">Apply</button></form></div>${feed}${nextPage(result, '/changes', url.searchParams, 'Older changes')}</section></div>`;
});
