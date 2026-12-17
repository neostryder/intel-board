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
export const panel = (title, content) => `<section class="panel"><h2>${h(title)}</h2>${content}</section>`;
export const heading = (title, description = '') => `<div class="page-heading"><h1>${h(title)}</h1>${description ? '<p class="muted">' + h(description) + '</p>' : ''}</div>`;
export const empty = label => `<p class="muted">${h(label)}</p>`;
export const date = value => {
  const time = new Date(value);
  return value && !Number.isNaN(time.valueOf()) ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(time) : '';
};
export const url = value => {
  try { const parsed = new URL(value); return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.href : '#'; }
  catch { return '#'; }
};

export async function api(path, options = {}) {
  const { method = 'GET', data, signal } = options;
  const response = await fetch('/api/v1/' + path, { method, signal, headers: data === undefined ? {} : { 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.title || 'The request failed'), { status: response.status });
  return result;
}

export const chip = (text, href = '', group = '') => {
  const attrs = `class="chip" data-group="${h(group)}"`;
  return href ? `<a ${attrs} href="${h(href)}">${h(text)}</a>` : `<span ${attrs}>${h(text)}</span>`;
};

export function table(headers, rows, label = '') {
  return rows.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="${h(label || 'Data table')}"><table><thead><tr>${join(headers.map(head => '<th scope="col">' + head + '</th>'))}</tr></thead><tbody>${join(rows.map(row => '<tr>' + join(row.map(cell => '<td>' + cell + '</td>')) + '</tr>'))}</tbody></table></div>` : empty('No records to show.');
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
