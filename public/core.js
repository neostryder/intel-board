export const h = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
export const pretty = value => String(value ?? '').replaceAll('_', ' ');
export const slug = value => encodeURIComponent(value ?? '');
export const join = values => values.join('');
export const role = { tier: 'public' };
export const routes = new Map();
export const renderers = new Map();
export const register = (name, render) => routes.set(name, render);
export const registerRenderer = (name, render) => renderers.set(name, render);
export const panel = (title, content, className = '') => `<section class="panel${className ? ' ' + h(className) : ''}"><h2>${h(title)}</h2>${content}</section>`;
export const heading = (title, description = '', eyebrow = '') => `<div class="page-heading">${eyebrow ? '<p class="eyebrow">' + eyebrow + '</p>' : ''}<h1>${h(title)}</h1>${description ? '<p class="lede">' + h(description) + '</p>' : ''}</div>`;
export const empty = label => `<p class="empty"><span class="empty-mark" aria-hidden="true"></span><span>${h(label)}</span></p>`;

const iconPaths = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>',
  moon: '<path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a6.6 6.6 0 0 0 10.7 10.7z"/>',
  settings: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  same: '<path d="M5 12h14"/>',
  spark: '<path d="M12 4v4M12 16v4M4 12h4M16 12h4"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  alert: '<path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6M12 16.8v.1"/>',
  print: '<path d="M7 9V4h10v5M7 17H4v-7h16v7h-3"/><path d="M7 14h10v6H7z"/>',
  retry: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9"/><path d="M4.5 4.5V9H9"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.1M9.5 10h.1M13 10h.1M16.5 10h.1M7.5 14h9"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  file: '<path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7z"/><path d="M14 3v4h4M9 13h6M9 17h4"/>',
  compare: '<path d="M8 4v16M16 4v16M4 8h8M12 16h8"/>',
};
export const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${iconPaths[name] ?? ''}</svg>`;
// The mark repeats the radar geometry so the brand reads as the product at any size.
export const logo = (className = 'logo') => `<svg class="${className}" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><rect class="logo-tile" x="1" y="1" width="30" height="30" rx="5"/><circle class="logo-line" cx="16" cy="16" r="11.5"/><circle class="logo-line logo-dash" cx="16" cy="16" r="7.5"/><path class="logo-line" d="M16 3.5v25M3.5 16h25"/><circle class="logo-core" cx="16" cy="16" r="3.4"/><path class="logo-gem" d="m22.6 6.6 2.4 2.4-2.4 2.4-2.4-2.4z"/></svg>`;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export function bar(value, max, label = '', options = {}) {
  const { className = '', unit = '' } = options;
  const number = Number(value);
  const share = Number.isFinite(number) && max > 0 ? clamp(number / max, 0, 1) : 0;
  return `<span class="meter${className ? ' ' + h(className) : ''}"${label ? ' title="' + h(label) + '"' : ''}><span class="meter-track" aria-hidden="true"><span class="meter-fill" style="--share:${(share * 100).toFixed(1)}%"></span></span><span class="meter-value">${h(Number.isFinite(number) ? +number.toFixed(2) : value)}${h(unit)}</span></span>`;
}
export function rankChange(prior, rank) {
  if (prior == null) return `<span class="delta" data-trend="new">${icon('spark')}New</span>`;
  if (prior === rank) return `<span class="delta" data-trend="same">${icon('same')}Same</span>`;
  const up = prior > rank;
  return `<span class="delta" data-trend="${up ? 'up' : 'down'}">${icon(up ? 'up' : 'down')}${up ? 'Up' : 'Down'} ${Math.abs(prior - rank)}</span>`;
}
export function sparkline(values, label) {
  if (!values.length) return '';
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? 100 / (values.length - 1) : 100;
  const points = values.map((value, index) => (index * step).toFixed(1) + ',' + (22 - value / max * 20).toFixed(1));
  return `<svg class="sparkline" viewBox="0 0 100 24" preserveAspectRatio="none" role="img" aria-label="${h(label)}"><polyline class="spark-area" points="0,24 ${points.join(' ')} 100,24"/><polyline class="spark-line" points="${points.join(' ')}"/></svg>`;
}
export const date = value => {
  const time = new Date(value);
  return value && !Number.isNaN(time.valueOf()) ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(time) : '';
};
export const url = value => {
  try { const parsed = new URL(value); return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.href : '#'; }
  catch { return '#'; }
};

function ownerSignInError() {
  const ownerSignIn = '/auth/owner?next=' + slug(location.pathname + location.search);
  const error = Object.assign(new Error('Owner sign-in could not be completed.'), { ownerSignIn });
  try {
    const now = Date.now();
    if (Number(sessionStorage.getItem('intel.ownerSignInUntil')) > now) return error;
    sessionStorage.setItem('intel.ownerSignInUntil', String(now + 60_000));
  } catch { return error; }
  location.assign(ownerSignIn);
  return error;
}

export async function api(path, options = {}) {
  const { method = 'GET', data, signal } = options;
  const body = data === undefined ? undefined : JSON.stringify(data);
  const ownerRequest = () => role.tier === 'owner' && /^owner(?:[/?]|$)/.test(path);
  let response;
  try {
    response = await fetch('/api/v1/' + path, { method, signal, headers: data === undefined ? {} : { 'Content-Type': 'application/json' }, body });
  } catch (error) {
    if (error instanceof TypeError && ownerRequest()) throw ownerSignInError();
    throw error;
  }
  if (response.ok) return response.json();
  if (response.status === 401 && ownerRequest()) throw ownerSignInError();
  const result = await response.json().catch(() => ({}));
  throw Object.assign(new Error(result.title || 'The request failed'), {
    status: response.status, verification: result.verification === '/__human/verify',
  });
}

export const chip = (text, href = '', group = '') => {
  const attrs = `class="chip" data-group="${h(group)}"`;
  return href ? `<a ${attrs} href="${h(href)}">${h(text)}</a>` : `<span ${attrs}>${h(text)}</span>`;
};

export function table(headers, rows, label = '', options = {}) {
  const { numeric = [], wide = [], layout = 'cards', className = '', scroll = false, sortIndex, descending } = options;
  const labels = headers.map(head => String(head).replace(/<[^>]*>/g, '').trim());
  const cellClass = index => {
    const names = [numeric.includes(index) && 'num', wide.includes(index) && 'wide'].filter(Boolean);
    return names.length ? ' class="' + names.join(' ') + '"' : '';
  };
  return rows.length ? `<div class="table-wrap${className ? ' ' + h(className) : ''}${scroll ? ' scroll' : ''}" data-layout="${h(layout)}" tabindex="0" role="region" aria-label="${h(label || 'Data table')}"><table><thead><tr>${join(headers.map((head, index) => '<th scope="col"' + cellClass(index) + (index === sortIndex ? ' aria-sort="' + (descending ? 'descending' : 'ascending') + '"' : '') + '>' + head + '</th>'))}</tr></thead><tbody>${join(rows.map(row => '<tr>' + join(row.map((cell, index) => '<td' + cellClass(index) + ' data-label="' + h(labels[index]) + '">' + cell + '</td>')) + '</tr>'))}</tbody></table></div>` : empty('No records to show.');
}

export const entryLink = row => `<a href="/e/${slug(row.slug)}">${h(row.name)}</a>`;
export const sourceLink = row => `<a href="/source/${slug(row.id)}">${h(row.title)}</a>`;
export const arenaLink = row => `<a href="/arena/${slug(row.slug)}">${h(row.name)}</a>`;
export const stringJSON = (value, fallback = []) => {
  try { return JSON.parse(value); } catch { return fallback; }
};

export function markdown(value) {
  return join(String(value ?? '').split(/\n{2,}/).filter(Boolean).map(block => {
    const title = block.match(/^#{1,6} (.*)$/);
    if (title) return '<h3>' + h(title[1]) + '</h3>';
    if (block.split('\n').every(line => /^[-*] /.test(line))) return '<ul>' + join(block.split('\n').map(line => '<li>' + h(line.slice(2)) + '</li>')) + '</ul>';
    return '<p>' + h(block).replaceAll('\n', '<br>') + '</p>';
  }));
}

export function persist(name, value) {
  try { localStorage.setItem('intel.' + name, JSON.stringify(value)); } catch { /* Storage can be denied by the browser. */ }
}
export function stored(name, fallback) {
  try { return JSON.parse(localStorage.getItem('intel.' + name)) ?? fallback; }
  catch { return fallback; }
}
export const presets = () => stored('presets', []);
export function paramsFor(query) {
  return new URLSearchParams(Object.entries(query).flatMap(([key, value]) => Array.isArray(value) ? value.map(item => [key, item]) : [[key, value]]));
}
export function nextPage(data, path, current, label = 'More records', key = 'cursor') {
  if (!data.next_cursor) return '';
  const query = new URLSearchParams(current);
  query.set(key, data.next_cursor);
  return `<p class="more-results"><a class="button" href="${h(path + '?' + query)}">${h(label)}</a></p>`;
}
export async function allPages(path, signal) {
  const [resource, search] = path.split('?');
  const query = new URLSearchParams(search);
  query.set('limit', '100');
  const items = [];
  let cursor;
  do {
    if (cursor) query.set('cursor', cursor);
    const page = await api(resource + '?' + query, { signal });
    items.push(...page.items);
    cursor = page.next_cursor;
  } while (cursor);
  return items;
}
