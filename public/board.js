import { api, chip, empty, entryLink, h, heading, join, panel, paramsFor, persist, presets, register, role, slug, stored, stringJSON, table } from './core.js';
import { settings, savePreferences } from './app.js';

const groups = ['Models', 'Tools', 'Techniques', 'Concepts'];
const rings = ['adopt', 'trial', 'assess', 'watch', 'hold'];
const ringNames = ['Adopted', 'Trial', 'Assess', 'Watch', 'Hold'];
const bounds = [0, 15, 27, 37, 45, 50];
const quadrantStart = [90, 0, 180, 270];
export const title = value => String(value ?? '').replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
const link = (key, value) => '/?' + new URLSearchParams({ [key]: value });
export const ringChip = ring => chip(ringNames[rings.indexOf(ring)] || title(ring), link('ring', ring), ring);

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

function selection(item) {
  return item ? `<div class="chips">${chip(item.quadrant || title(item.kind))}${ringChip(item.ring)}</div><h3>${entryLink(item)}</h3><p>${h(item.summary)}</p><a class="button" href="/e/${slug(item.slug)}">Open dossier</a>` : empty('No entries match the current filters.');
}

class IntelRadar extends HTMLElement {
  connectedCallback() {
    queueMicrotask(() => { if (this.isConnected) this.connect(); });
  }

  connect() {
    const { entries } = stringJSON(this.querySelector('script')?.textContent, { entries: [] });
    const points = entries.map(item => {
      const { x, y, ring } = position(item);
      return `<a class="point" href="/e/${slug(item.slug)}" data-point="${h(item.id)}" data-ring="${ring}" style="--x:${x.toFixed(4)}%;--y:${y.toFixed(4)}%" aria-label="${h(item.name + ', ' + ringNames[ring] + ', ' + item.quadrant)}"><span></span></a>`;
    });
    this.innerHTML = `<div class="radar-layout"><figure class="radar-figure"><div class="radar" aria-label="Technology radar. Each point opens an entry dossier.">${join(bounds.slice(1).map((bound, index) => `<span class="ring" data-ring="${index}" style="--diameter:${bound * 2}%" aria-hidden="true"></span>`))}<span class="axis horizontal" aria-hidden="true"></span><span class="axis vertical" aria-hidden="true"></span>${join(ringNames.map((name, index) => `<span class="ring-label" style="--offset:${50 - (bounds[index] + bounds[index + 1]) / 2}%" aria-hidden="true">${name}</span>`))}${join(groups.map((group, index) => `<span class="quadrant q${index}" aria-hidden="true">${group}</span>`))}${join(points)}</div><figcaption class="chips">${join(rings.map(ringChip))}</figcaption></figure><aside class="radar-preview" aria-label="Selected radar entry">${selection(entries[0])}</aside></div><details class="radar-list"><summary>Radar entries as a list</summary><ul class="clean">${join(entries.map(item => '<li>' + entryLink(item) + ' ' + ringChip(item.ring) + ' ' + h(item.quadrant) + '</li>'))}</ul></details>`;
    const preview = this.querySelector('.radar-preview');
    const show = event => {
      const point = event.target.closest('[data-point]');
      if (!point) return;
      this.querySelector('[data-active]')?.removeAttribute('data-active');
      point.setAttribute('data-active', '');
      preview.innerHTML = selection(entries.find(item => item.id === point.dataset.point));
    };
    this.addEventListener('pointerover', show);
    this.addEventListener('focusin', show);
  }
}
customElements.define('intel-radar', IntelRadar);

const columnNames = { kind: 'Kind', hosting: 'Hosting', license_class: 'License', modality: 'Modality', size_label: 'Size', vendor: 'Vendor', maturity: 'Maturity', cost_class: 'Cost', ring: 'Ring', house_status: 'Status', standings: 'Arena ranks', heat: 'Heat' };
const filterKeys = { license_class: 'license', size_label: 'size', cost_class: 'cost', house_status: 'status' };
export function entryChips(row) {
  return join([
    ...Object.entries(columnNames).filter(([key]) => !['standings', 'heat'].includes(key) && row[key]).map(([key]) => key === 'ring' ? ringChip(row.ring) : chip(title(row[key]), link(filterKeys[key] || key, row[key]))),
    ...(!row.size_label && row.active_params ? [chip(row.active_params + ' active parameters')] : []),
    ...(row.memory_gb ? [chip('Fits ' + row.memory_gb + ' GB', link('memory_max', row.memory_gb))] : []),
    ...(row.tags || []).map(tag => chip(tag, link('tag', tag))),
    ...(row.standings || []).map(rank => chip('#' + rank.rank + ' of ' + rank.of + ' in ' + rank.arena, link('arena', rank.slug))),
    ...(row.private_fields || []).filter(field => ['host-fit', 'docket-link'].includes(field.field)).map(field => chip(field.value)),
  ]);
}

function filterHref(current, key, value) {
  const next = new URLSearchParams(current);
  if (value) next.set(key, value);
  else next.delete(key);
  next.delete('cursor');
  return '/?' + next;
}

function results(data, query) {
  const cols = settings.columns.filter(key => Object.hasOwn(columnNames, key));
  const sort = query.get('sort') ?? 'name';
  const headingSort = (key, text) => {
    const active = key === sort.replace(/^-/, '');
    return `<a href="${h(filterHref(query, 'sort', active && !sort.startsWith('-') ? '-' + key : key))}" aria-label="Sort by ${h(text)}${active ? ', currently ' + (sort.startsWith('-') ? 'descending' : 'ascending') : ''}">${h(text)}${active ? ' ' + (sort.startsWith('-') ? 'v' : '^') : ''}</a>`;
  };
  const cells = (row, key) => {
    const value = row[key];
    if (key === 'ring') return ringChip(value);
    if (key === 'standings') return join(value.map(rank => chip('#' + rank.rank + ' of ' + rank.of + ' in ' + rank.arena, filterHref(query, 'arena', rank.slug))));
    if (key === 'heat') return Number(value).toFixed(2);
    return value ? chip(title(value), filterHref(query, filterKeys[key] || key, value), key === 'house_status' ? row.ring : '') : '<span class="muted">None</span>';
  };
  return table([headingSort('name', 'Entry'), ...cols.map(key => key === 'standings' ? 'Arena ranks' : headingSort(key, columnNames[key]))], data.items.map(row => [
    `<strong>${entryLink(row)}</strong><p class="entry-summary">${h(row.summary)}</p><details><summary>Entry filters</summary><div class="chips">${entryChips(row)}</div></details>`, ...cols.map(key => cells(row, key)),
  ]), 'Entry results') + (data.next_cursor ? `<p><a class="button" href="${h('/?' + new URLSearchParams([...query.entries()].filter(([key]) => key !== 'cursor').concat([['cursor', data.next_cursor]])))}">Next entries</a></p>` : '');
}

class IntelResults extends HTMLElement {
  connectedCallback() {
    queueMicrotask(() => { if (this.isConnected) this.connect(); });
  }

  connect() {
    const form = this.querySelector('form');
    let timer;
    const change = () => {
      const url = new URL(location.href);
      for (const key of ['q', 'include_terms', 'exclude_terms']) {
        const text = form.elements[key].value.trim();
        if (text) url.searchParams.set(key, text);
        else url.searchParams.delete(key);
      }
      url.searchParams.delete('cursor');
      const name = document.activeElement?.name;
      const position = document.activeElement?.selectionStart;
      const app = this.closest('intel-app');
      void app.navigate(url, false).then(() => {
        const input = app.querySelector('intel-results form')?.elements[name];
        if (input) {
          input.focus({ preventScroll: true });
          if (position != null) input.setSelectionRange(position, position);
        }
      });
    };
    form.addEventListener('submit', event => { event.preventDefault(); clearTimeout(timer); change(); });
    form.elements.q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(change, 350); });
    this.querySelectorAll('[data-column]').forEach(input => input.addEventListener('change', () => {
      settings.columns = Object.keys(columnNames).filter(key => this.querySelector('[data-column="' + key + '"]').checked);
      savePreferences();
      const state = stringJSON(this.querySelector('[data-results-state]').textContent, {});
      this.querySelector('[data-result-table]').innerHTML = results(state, new URLSearchParams(location.search));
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
      const query = Object.fromEntries(new URLSearchParams(location.search));
      try {
        if (role.tier === 'public') persist('presets', [...presets(), { name, query }]);
        else await api('me/presets', { method: 'POST', data: { name, scope: 'entries', query } });
        await this.closest('intel-app').render(false);
      } catch { this.querySelector('[data-preset-status]').textContent = 'The preset could not be saved.'; }
    });
  }
}
customElements.define('intel-results', IntelResults);

export const scriptData = (name, value) => `<script type="application/json" ${name}>${JSON.stringify(value).replaceAll('<', '\\u003c')}</script>`;
register('', async ({ url, signal }) => {
  const query = url.searchParams;
  const changeQuery = new URLSearchParams({ limit: '20', ...(role.tier === 'public' ? { since: stored('visit', '') } : { visit: 'true', watch: 'true' }) });
  const [radar, entries, changes, saved, needs] = await Promise.all([
    api('radar?' + query, { signal }), api('entries?' + query, { signal }), api('changes?' + changeQuery, { signal }),
    role.tier === 'public' ? presets() : api('me/presets', { signal }).then(result => result.items.map(row => ({ name: row.name, query: stringJSON(row.query_json, {}) }))),
    role.tier === 'owner' ? Promise.all(['owner/needs?limit=20', 'owner/entry_needs?limit=40', 'entries?limit=100'].map(path => api(path, { signal }))).then(([needs, links, entries]) =>
      needs.items.filter(row => row.status === 'open').flatMap(need => links.items.filter(link => link.need_id === need.id)
        .map(link => entries.items.find(entry => entry.id === link.entry_id))).filter(Boolean).slice(0, 6)) : [],
  ]);
  const grouped = Object.groupBy(changes.items, event => event.kind);
  const labels = { entry_created: 'new entries', ring_changed: 'ring moves', rank_changed: 'rank changes', status_changed: 'status changes', superseded: 'supersessions', recheck_due: 'due for recheck', new_sighting: 'new sightings' };
  const ribbon = Object.keys(grouped).length ? join(Object.entries(grouped).filter(([kind]) => Object.hasOwn(labels, kind)).map(([kind, items]) => chip(items.length + ' ' + labels[kind], '/changes')))  : '<span class="muted">You are up to date.</span>';
  const built = [{ name: 'Trial or better', query: { ring: 'adopt,trial' } }, { name: 'Fits 16 GB', query: { memory_max: '16' } }, { name: 'Due for recheck', query: { due: 'true' } }];
  const kinds = [['', 'All entries'], ...groups.map(group => [group, group])];
  return `<div class="stack"><section class="ribbon" aria-label="Changes since your last visit"><strong>Since your last visit</strong><div class="chips">${ribbon || '<span class="muted">You are up to date.</span>'}</div><a href="/changes">View changes</a></section>${needs.length ? `<section class="ribbon" aria-label="For our products"><strong>For our products</strong><div class="chips">${join(needs.map(row => chip(row.name, '/e/' + slug(row.slug))))}</div><a href="/needs">Open needs</a></section>` : ''}<section class="panel board-radar">${heading('Technology radar', 'Explore the technologies and ideas on the board.')}<nav class="chips radar-filters" aria-label="Radar quadrants">${join(kinds.map(([key, label]) => `<a class="chip" ${(query.get('quadrant') || '') === key ? 'aria-current="true"' : ''} href="${h(filterHref(query, 'quadrant', key))}">${label}${key ? ' <small>' + radar.quadrants[key] + '</small>' : ''}</a>`))}</nav><intel-radar>${scriptData('', radar)}</intel-radar></section><section class="panel"><h2>Entries</h2><intel-results><div class="toolbar"><div class="chips">${chip('All entries', '/')} ${join([...built, ...saved].map(item => chip(item.name, '/?' + paramsFor(item.query))))}</div><button type="button" data-density aria-pressed="${settings.density === 'compact'}">Compact rows</button></div><form class="result-filters form-grid"><label>Search entries<input type="search" name="q" value="${h(query.get('q'))}" placeholder="Names, facts, tags, and sources"></label><label>Include terms<input name="include_terms" value="${h(query.get('include_terms'))}" placeholder="Comma-separated terms"></label><label>Exclude terms<input name="exclude_terms" value="${h(query.get('exclude_terms'))}" placeholder="Comma-separated terms"></label><button type="submit">Apply filters</button></form><div class="toolbar"><details><summary>Choose columns</summary><div class="form-grid">${join(Object.entries(columnNames).map(([key, label]) => `<label><span><input type="checkbox" data-column="${key}"${settings.columns.includes(key) ? ' checked' : ''}> ${label}</span></label>`))}</div></details><details><summary>Save this preset</summary><form data-save-preset><label>Name <input name="name" maxlength="80" required></label> <button type="submit">Save</button><p role="status" data-preset-status></p></form></details></div><p class="label muted" role="status">${entries.total} entries</p><div data-result-table>${results(entries, query)}</div>${scriptData('data-results-state', entries)}</intel-results></section></div>`;
});

register('changes', async ({ url, signal }) => {
  const query = new URLSearchParams(url.search);
  if (!query.has('limit')) query.set('limit', '30');
  const result = await api('changes?' + query, { signal });
  return heading('Changes', 'New entries, sightings, rankings, and rechecks.') + panel('Activity',
    '<form method="get" action="/changes"><label>Since <input type="date" name="since" value="' + h(query.get('since')) + '"></label> <button>Apply</button></form>' + table(['Change', 'Date'], result.items.filter(row => !String(row.kind).startsWith('write_')).map(row => [h(title(row.kind)), '<time datetime="' + h(row.occurred_at) + '">' + h(row.occurred_at.slice(0, 10)) + '</time>']), 'Activity') +
    (result.next_cursor ? '<a class="button" href="/changes?' + h(new URLSearchParams({ ...Object.fromEntries(query), cursor: result.next_cursor })) + '">Older changes</a>' : ''));
});
