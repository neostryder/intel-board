import { api, chip, date, empty, entryLink, h, heading, join, markdown, panel, register, role, slug, sourceLink, stringJSON, table } from './core.js';
import { title } from './board.js';
import { mutation, options } from './details.js';

const access = owner => role.tier === 'public' || (owner && role.tier !== 'owner');
const restricted = owner => heading(owner ? 'Owner access required' : 'Sign in required') + '<p><a class="button primary" href="/auth/login?next=' + slug(location.pathname + location.search) + '" data-reload>Sign in</a></p>';
const list = (items, render) => items.length ? '<ul class="clean">' + join(items.map(item => '<li>' + render(item) + '</li>')) + '</ul>' : empty('No records to show.');
const ownerGet = (key, signal) => api('owner/' + key + (key.includes('/') ? '' : '?limit=100'), { signal });
const select = (name, label, values, initial) => `<label class="field">${h(label)}<select name="${name}">${options(values, initial)}</select></label>`;
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${h(value)}">`;
const next = (data, path, current) => data.next_cursor ? `<p><a class="button" href="${h(path + '?' + new URLSearchParams({ ...Object.fromEntries(current || []), cursor: data.next_cursor }))}">More records</a></p>` : '';

document.addEventListener('submit', async event => {
  const form = event.target;
  if (form.matches('[data-compare]')) {
    event.preventDefault();
    const params = new URLSearchParams(new FormData(form));
    if (params.getAll('entries').length < 2 || params.getAll('entries').length > 4) {
      form.querySelector('[data-compare-status]').textContent = 'Select two to four entries.';
    } else await form.closest('intel-app').navigate(new URL('/compare?' + params, location.href));
    return;
  }
  if (!form.matches('[data-mutation]')) return;
  event.preventDefault();
  const message = form.querySelector('[data-write-status]');
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  message.textContent = 'Saving...';
  const fields = new FormData(form);
  const data = Object.fromEntries(fields);
  let path = form.dataset.mutation;
  let method = form.dataset.method;
  let payload = data;
  if (path.startsWith('me/watches/')) {
    const triggers = fields.getAll('triggers');
    if (!triggers.length) method = 'DELETE';
    else payload = { triggers };
  }
  if (path.startsWith('me/notes/') && !data.note.trim()) method = 'DELETE';
  if (path === 'me/submissions') payload = Object.fromEntries(Object.entries(data).filter(([, value]) => value.trim()));
  if (path.startsWith('owner/supersede/')) {
    if (data.merge) path = path.replace('supersede', 'merge');
    delete data.merge;
  }
  if (path === 'owner/dispositions' && form.matches('[data-bulk]')) {
    const ids = fields.getAll('entry_ids');
    if (!ids.length) {
      submit.disabled = false;
      message.textContent = 'Select at least one entry.';
      return;
    }
    payload = { items: ids.map(id => ({ entry_id: id, disposition: data.disposition, reason: data.reason || null, trigger_at: data.trigger_at || null })) };
  }
  if (path === 'owner/host_profiles') {
    for (const name of ['memory_gb', 'accelerator_memory_gb']) data[name] = data[name] ? Number(data[name]) : null;
  }
  if (path.startsWith('owner/submissions/')) {
    if (data.duplicate_of === '') delete data.duplicate_of;
    if (data.decline_reason === '') delete data.decline_reason;
  }
  try {
    await api(path, { method, data: method === 'DELETE' ? undefined : payload });
    message.textContent = 'Saved.';
    await form.closest('intel-app').render(false);
  } catch (error) {
    message.textContent = error.message;
    submit.disabled = false;
  }
});

document.addEventListener('click', async event => {
  const button = event.target.closest('button[data-state],button[data-feed],button[data-remove-preset]');
  if (!button) return;
  const app = button.closest('intel-app');
  button.disabled = true;
  const box = button.closest('.panel');
  let message = box.querySelector('[data-live-result]');
  if (!message) {
    message = document.createElement('p');
    message.setAttribute('role', 'status');
    message.setAttribute('data-live-result', '');
    box.append(message);
  }
  try {
    if (button.dataset.state) {
      const state = button.dataset.state;
      await api('me/states/' + slug(button.dataset.entry), state === 'clear' ? { method: 'DELETE' } : { method: 'PUT', data: { state } });
      await app.render(false);
    } else if (button.dataset.removePreset) {
      await api('me/presets/' + slug(button.dataset.removePreset), { method: 'DELETE' });
      await app.render(false);
    } else {
      const { token } = await api('me/feed-token', { method: 'POST', data: {} });
      const endpoint = new URL('/api/v1/me/feed.atom', location.href);
      endpoint.searchParams.set('token', token);
      message.innerHTML = `<label class="field">Private feed URL<input type="text" value="${h(endpoint.href)}" readonly></label>`;
      message.querySelector('input').select();
    }
  } catch (error) { message.textContent = error.message; }
  finally { button.disabled = false; }
});

register('me', async ({ signal }) => {
  if (access()) return restricted();
  const [account, states, notes, watches, presets, changes] = await Promise.all([
    api('me', { signal }), ...['states', 'notes', 'watches', 'presets'].map(key => api('me/' + key + '?limit=100', { signal })), api('changes?watch=true', { signal }),
  ]);
  return heading('My board', 'Your states, notes, watches, and presets.') + '<div class="columns">' +
    panel('Personal states', list(states.items, row => entryLink(row.entry) + ' ' + chip(title(row.state)))) +
    panel('Private notes', list(notes.items, row => entryLink(row.entry) + '<p>' + h(row.note) + '</p>')) +
    panel('Watches', list(watches.items, row => entryLink(row.entry) + ' ' + join(stringJSON(row.triggers).map(item => chip(title(item)))))) +
    panel('Watch activity', list(changes.items, row => h(title(row.kind)) + ' <small>' + h(date(row.occurred_at)) + '</small>')) +
    panel('Saved presets', list(presets.items, row => `<a href="/?${h(new URLSearchParams(stringJSON(row.query_json, {})))}">${h(row.name)}</a> <button type="button" data-remove-preset="${h(row.id)}">Remove</button>`)) +
    panel('Private Atom feed', '<p>The feed URL grants access to your watch activity. A new token revokes the previous URL.</p><button type="button" data-feed>' + (account.feed_enabled ? 'Rotate feed token' : 'Create feed token') + '</button><div data-live-result role="status"></div>') + '</div>';
});

register('submit', async ({ signal }) => {
  if (access()) return restricted();
  const [cap, own, queue] = await Promise.all([api('me/submission-cap', { signal }), api('me/submissions', { signal }), role.tier === 'owner' ? ownerGet('submissions', signal) : null]);
  const remaining = Math.max(0, cap.limit - cap.used);
  const queueRows = queue?.items.filter(row => ['queued', 'awaiting_approval', 'flagged'].includes(row.state)) ?? [];
  return heading('Submit', 'Suggest a source or record a note for review.') + '<div class="columns">' + panel('New submission',
    '<p>' + remaining + ' of ' + cap.limit + ' submissions available today.</p>' + (remaining ? mutation('me/submissions', 'POST', '<label class="field">Source URL<input type="url" name="url" maxlength="2048" placeholder="https://example.com/source"></label><label class="field">Note<textarea name="note" maxlength="8000"></textarea></label>', 'Submit for review') : empty('The limit resets at midnight UTC.')),
  ) + panel('Your submissions', list(own.items, row => chip(title(row.state)) + '<p>' + h(row.url || row.note) + '</p>' + (row.decline_reason ? '<p>' + h(row.decline_reason) + '</p>' : ''))) + (queue ? panel('Review queue', list(queueRows, row => '<details><summary>' + h(row.url || row.note || row.id) + ' ' + chip(title(row.state)) + '</summary><p>' + h(row.note) + '</p><p>Scanner score: ' + h(row.scan_score) + '</p>' + mutation('owner/submissions/' + row.id, 'PATCH', select('state', 'Decision', ['approved', 'declined']) + '<label class="field">Public decline reason<input name="decline_reason"></label><label class="field">Duplicate submission ID<input name="duplicate_of" value="' + h(row.duplicate_of) + '"></label>', 'Save decision') + '</details>')) : '') + '</div>';
});

register('report', async ({ parts, signal }) => {
  const report = await api('reports/' + slug(parts[0]), { signal });
  return heading(title(report.kind)) + '<article class="panel text-block">' + markdown(report.body) + '</article>';
});

const ownerNav = '<nav aria-label="Owner workflow" class="chips">' + join([['runs', 'Runs'], ['watchlist', 'Watch list'], ['decisions', 'Awaiting decision'], ['candidates', 'Candidates'], ['fit', 'Fit board'], ['needs', 'Needs']].map(([path, text]) => chip(text, '/' + path))) + '</nav>';
const ownerPage = (title, text, content) => '<div class="stack">' + heading(title, text) + ownerNav + content + '</div>';
register('runs', async ({ parts, signal }) => {
  if (access(true)) return restricted(true);
  if (parts[0]) {
    const run = await ownerGet('runs/' + slug(parts[0]), signal);
    return ownerPage('Run ' + run.number, run.summary, panel('Ledger', '<p>' + h(date(run.started_at)) + ' ' + chip(title(run.kind)) + ' ' + chip(title(run.status)) + '</p><div class="text-block">' + markdown(run.notes) + '</div>') +
      '<div class="columns">' + panel('Entries', list(run.entries, row => entryLink(row.entry) + ' <small>' + h(row.locator) + '</small>')) + panel('Sources', list(run.sources, row => sourceLink(row.source) + ' <small>' + h(row.locator) + '</small>')) +
      panel('Proposals', list(run.proposals, row => h(row.destination) + ' - ' + h(title(row.disposition)))) + '</div>' + panel('Run attachments', list(run.reports, report => '<details><summary>' + h(title(report.kind)) + '</summary>' + (report.visibility !== 'owner' ? '<a href="/report/' + slug(report.id) + '">Shareable report</a>' : '') + '<div class="text-block">' + markdown(report.body) + '</div></details>')));
  }
  const [result, entries, sources, proposals] = await Promise.all(['runs', 'run_entries', 'run_sources', 'proposals'].map(key => ownerGet(key, signal)));
  return ownerPage('Runs', 'Intake sessions, sweeps, and follow-up work.', panel('Run ledger', table(['Run', 'Started', 'Sources', 'Proposals routed', 'Status', 'Notes'], result.items.map(run => {
    const links = entries.items.filter(link => link.run_id === run.id);
    return [`<a href="/runs/${slug(run.id)}">Run ${h(run.number)}</a>`, h(date(run.started_at)), h(sources.items.filter(item => item.run_id === run.id).length),
      h(proposals.items.filter(item => links.some(link => link.entry_id === item.entry_id)).length), chip(title(run.status)), h(run.notes || run.summary)];
  }), 'Run ledger')));
});

for (const [path, name] of [['watchlist', 'Watch list'], ['decisions', 'Awaiting your decision']]) {
  register(path, async ({ signal }) => {
    if (access(true)) return restricted(true);
    const result = await ownerGet(path, signal);
    const groups = Object.groupBy(result.items, row => row.destinations[0] ?? 'Unassigned');
    const content = join(Object.entries(groups).map(([destination, items]) => '<h3>' + h(destination) + '</h3>' +
      list(items, row => `<label><input type="checkbox" name="entry_ids" value="${h(row.id)}"> <span class="sr-only">Select</span> ${h(row.name)}</label> ${entryLink(row)} ${row.decision ? chip(title(row.decision.disposition)) : ''} <small>${h(date(row.decision?.trigger_at))}</small>`)));
    return ownerPage(name, 'Record an owner decision or a dated trigger.', panel('Entries', result.items.length ? mutation('owner/dispositions', 'POST', content +
      '<div class="form-grid">' + select('disposition', 'Decision', ['picked', 'deferred', 'watching', 'declined', 'done']) + '<label>Trigger date<input type="date" name="trigger_at"></label></div><label class="field">Private reason<textarea name="reason"></textarea></label>', 'Apply to selected entries').replace('<form ', '<form data-bulk ') : empty('The queue is empty.')));
  });
}

register('candidates', async ({ url, signal }) => {
  if (access(true)) return restricted(true);
  const params = new URLSearchParams(url.search);
  const result = await api('owner/candidates?' + params, { signal });
  return ownerPage('Candidates', 'Triage unreviewed findings from intake runs.', panel('Triage queue', list(result.items, row => `<details><summary>${h(row.name)}</summary><p>${h(row.summary)}</p>${mutation('owner/triage/' + row.id, 'PATCH', select('stage', 'Action', ['tracked', 'archived']) + select('visibility', 'Tracked visibility', ['owner', 'signed_in', 'public']) + '<label class="field">Private reason<textarea name="reason"></textarea></label>', 'Save triage')}</details>`) + next(result, '/candidates', params)));
});

register('fit', async ({ signal }) => {
  if (access(true)) return restricted(true);
  const [hosts, fit, rows] = await Promise.all([ownerGet('host_profiles', signal), ownerGet('fit_assessments', signal), api('entries?limit=100&kind=model', { signal })]);
  const ranked = hosts.items.map(host => ({ ...host, count: fit.items.filter(row => row.host_profile_id === host.id && row.tier === 'runs_now').length })).sort((a, b) => b.count - a.count);
  return ownerPage('Fit board', 'Review model fit and the evidence behind each estimate.', '<div class="columns">' +
    panel('Hardware coverage', list(ranked, row => h(row.label) + ' <small>' + row.count + ' models run now</small>')) +
    join(hosts.items.map(host => panel(host.label, '<p>' + h(host.memory_gb ?? 'Unknown') + ' GB memory</p>' + h(host.notes) +
      table(['Model', 'Tier', 'Basis', 'Peak memory', 'Job'], fit.items.filter(row => row.host_profile_id === host.id).map(row => {
        const entry = rows.items.find(entry => entry.id === row.entry_id);
        return [entry ? entryLink(entry) : 'Archived entry', chip(title(row.tier)), h(title(row.basis)), h(row.peak_memory_gb ?? 'Unmeasured'), h(row.job_it_would_do)];
      }), 'Fit assessments')))) + panel('Add host profile', mutation('owner/host_profiles', 'POST', '<label class="field">Label<input name="label" required></label><label class="field">Class<input name="kind"></label><div class="form-grid"><label>Memory in GB<input type="number" name="memory_gb" min="0"></label><label>Accelerator memory in GB<input type="number" name="accelerator_memory_gb" min="0"></label></div><label class="field">Notes<textarea name="notes"></textarea></label>', 'Add profile')) + '</div>');
});

register('needs', async ({ signal }) => {
  if (access(true)) return restricted(true);
  const [needs, links, entries] = await Promise.all([ownerGet('needs', signal), ownerGet('entry_needs', signal), api('entries?limit=100', { signal })]);
  return ownerPage('Needs', 'Open problems and findings that could address them.', '<div class="columns">' + join(needs.items.map(row =>
    panel(row.title, '<div class="chips">' + chip(row.destination) + chip(title(row.status)) + '</div><p>' + h(row.kind_of_find) + '</p><p class="label muted">Record ID ' + h(row.id) + '</p>' +
      list(entries.items.filter(entry => links.items.some(link => link.entry_id === entry.id && link.need_id === row.id)), entryLink)),
  )) + panel('Add a need', mutation('owner/needs', 'POST', '<label class="field">Destination<input name="destination" required></label><label class="field">Title<input name="title" required></label><label class="field">Kind of find<input name="kind_of_find"></label>', 'Add need')) + '</div>');
});

register('tricks', async ({ signal }) => {
  const data = await api('entries?kind=technique,design_pattern', { signal });
  const [tricks, measurements] = role.tier === 'owner' ? await Promise.all([ownerGet('tricks', signal), ownerGet('measurements', signal)]) : [{ items: [] }, { items: [] }];
  return heading('Tricks', 'Techniques and design patterns with reproducible results.') + '<div class="columns">' + join(data.items.map(row => {
    const trick = tricks.items.find(item => item.entry_id === row.id);
    return panel(row.name, '<p>' + h(row.summary) + '</p>' + (trick ? chip(title(trick.trick_status)) + '<div class="text-block">' + markdown(trick.recipe) + '</div>' + table(['Metric', 'Result', 'Baseline'], measurements.items.filter(item => item.entry_id === row.id).map(item => [h(item.metric), h(item.value), h(item.baseline_value)])) : '') + entryLink({ ...row, name: 'Open dossier' }));
  })) + '</div>' + (data.items.length ? '' : empty('No techniques are visible.'));
});
