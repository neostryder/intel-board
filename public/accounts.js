import { allPages, api, bar, chip, date, empty, entryLink, h, heading, icon, join, markdown, nextPage, panel, paramsFor, register, role, slug, sourceLink, stringJSON, table } from './core.js';
import { ringChip, title } from './board.js';
import { mutation, options } from './details.js';

const access = owner => role.tier === 'public' || (owner && role.tier !== 'owner');
const restricted = owner => `<section class="panel state-panel"><span class="state-icon">${icon('lock')}</span><h1 tabindex="-1">${owner ? 'Owner access required' : 'Sign in required'}</h1><p class="lede">${owner ? 'This page belongs to the owner workflow.' : 'Personal states, watches, notes, and submissions need a signed-in account.'}</p><div class="actions">${role.tier === 'public' ? '<a class="button primary" href="/auth/login?next=' + slug(location.pathname + location.search) + '" data-reload>Sign in</a>' : ''}<a class="button" href="/">Open the board</a></div></section>`;
const list = (items, render, none = 'No records to show.') => items.length ? '<ul class="clean">' + join(items.map(item => '<li>' + render(item) + '</li>')) + '</ul>' : empty(none);
const timeline = (items, render, none = 'No records to show.') => items.length ? '<ul class="timeline">' + join(items.map(item => '<li>' + render(item) + '</li>')) + '</ul>' : empty(none);
const ownerGet = (key, signal, params) => api('owner/' + key + (params?.size ? '?' + params : ''), { signal });
const select = (name, label, values, initial) => `<label class="field">${h(label)}<select name="${name}">${options(values, initial)}</select></label>`;
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${h(value)}">`;
function collection(path, url, key, signal, filters = {}) {
  const params = new URLSearchParams(filters);
  const cursor = url.searchParams.get(key);
  if (cursor) params.set('cursor', cursor);
  if (url.searchParams.has('limit')) params.set('limit', url.searchParams.get('limit'));
  return api(path + '?' + params, { signal });
}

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
  const app = form.closest('intel-app');
  const route = app.controller.signal;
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
    const ids = [...new Set(fields.getAll('entry_ids'))];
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
    if (!route.aborted) {
      await app.render(false);
      app.announce('Saved.');
    }
  } catch (error) {
    message.textContent = error.message;
    if (error.ownerSignIn) {
      const link = document.createElement('a');
      link.href = error.ownerSignIn;
      link.textContent = 'Try again.';
      message.append(' ', link);
    }
    submit.disabled = false;
  }
});

document.addEventListener('click', async event => {
  const button = event.target.closest('button[data-state],button[data-feed],button[data-remove-preset]');
  if (!button) return;
  const app = button.closest('intel-app');
  const route = app.controller.signal;
  button.disabled = true;
  const message = button.closest('.panel').querySelector('[data-live-result]') ?? app.querySelector('[data-app-status]');
  message.textContent = 'Saving...';
  try {
    if (button.dataset.state) {
      const state = button.dataset.state;
      await api('me/states/' + slug(button.dataset.entry), state === 'clear' ? { method: 'DELETE' } : { method: 'PUT', data: { state } });
    } else if (button.dataset.removePreset) {
      await api('me/presets/' + slug(button.dataset.removePreset), { method: 'DELETE' });
    } else {
      const { token } = await api('me/feed-token', { method: 'POST', data: {} });
      const endpoint = new URL('/api/v1/me/feed.atom', location.href);
      endpoint.searchParams.set('token', token);
      const output = button.closest('.panel').querySelector('[data-feed-url]');
      output.innerHTML = `<label class="field">Private feed URL<input type="text" value="${h(endpoint.href)}" readonly></label>`;
      output.querySelector('input').select();
      button.textContent = 'Rotate feed token';
      message.textContent = 'Feed URL ready.';
      return;
    }
    if (!route.aborted) {
      await app.render(false);
      app.announce('Saved.');
    }
  } catch (error) { message.textContent = error.message; }
  finally { button.disabled = false; }
});

register('me', async ({ url, signal }) => {
  if (access()) return restricted();
  const [account, states, notes, watches, presets, changes, submissions] = await Promise.all([
    api('me', { signal }), ...['states', 'notes', 'watches', 'presets'].map(key => collection('me/' + key, url, key, signal)),
    collection('changes', url, 'activity', signal, { watch: 'true' }),
    collection('me/submissions', url, 'results', signal, { state: 'assessed' }),
  ]);
  const more = (data, key, label) => nextPage(data, '/me', url.searchParams, label, key);
  const stats = `<div class="stat-row">${join([[states.total, 'Personal states'], [watches.total, 'Watches'], [notes.total, 'Private notes'], [presets.total, 'Saved presets']].map(([value, label]) => `<div class="stat"><b>${value}</b><span>${label}</span></div>`))}</div>`;
  return `<div class="stack">${heading('My board', 'Your states, notes, watches, and presets.')}${stats}<div class="columns">` +
    panel('Personal states', list(states.items, row => `<div class="row-line">${entryLink(row.entry)}<span class="end">${chip(title(row.state), '', row.state)}</span></div>`, 'No states yet. Mark an entry reviewed, implemented, rejected, or superseded from its dossier.') + more(states, 'states', 'More personal states')) +
    panel('Watches', list(watches.items, row => entryLink(row.entry) + '<div class="chips tight">' + join(stringJSON(row.triggers).map(item => chip(title(item)))) + '</div>', 'No watches yet. Pick watch triggers on any dossier to follow its changes.') + more(watches, 'watches', 'More watches')) +
    panel('Watch activity', timeline(changes.items, row => `<div class="row-line"><span>${row.entry ? entryLink(row.entry) + ' ' : ''}${h(title(row.kind))}</span><time class="end mono" datetime="${h(row.occurred_at)}">${h(date(row.occurred_at))}</time></div>`, 'Nothing has changed on your watched entries.') + more(changes, 'activity', 'Older watch activity')) +
    panel('Submission results', timeline(submissions.items, row => `<a class="clip" href="/submit?submission=${slug(row.id)}">${h(row.url || row.note || 'Submission')}</a> <span class="muted">was assessed.</span>`, 'No submissions have been assessed yet.') + more(submissions, 'results', 'More submission results')) +
    panel('Private notes', list(notes.items, row => entryLink(row.entry) + '<p class="muted">' + h(row.note) + '</p>', 'No private notes yet. Each dossier has a note field that only you can read.') + more(notes, 'notes', 'More private notes')) +
    panel('Saved presets', list(presets.items, row => `<div class="row-line"><a href="/?${h(paramsFor(stringJSON(row.query_json, {})))}">${h(row.name)}</a><button type="button" class="end" data-remove-preset="${h(row.id)}">Remove</button></div>`, 'No saved presets yet. Filter the board, then save the view as a preset.') + more(presets, 'presets', 'More saved presets')) +
    panel('Private Atom feed', '<p>The feed URL grants access to your watch activity. A new token revokes the previous URL.</p><button type="button" data-feed>' + (account.feed_enabled ? 'Rotate feed token' : 'Create feed token') + '</button><p data-live-result role="status"></p><div data-feed-url></div>') + '</div></div>';
});

register('submit', async ({ url, signal }) => {
  if (access()) return restricted();
  const submission = url.searchParams.get('submission');
  const [cap, own, queue] = await Promise.all([
    api('me/submission-cap', { signal }),
    submission ? api('me/submissions/' + slug(submission), { signal }) : collection('me/submissions', url, 'submitted', signal),
    role.tier === 'owner' ? collection('owner/submissions', url, 'queue', signal, { pending: 'true' }) : null,
  ]);
  const remaining = Math.max(0, cap.limit - cap.used);
  const queueRows = queue?.items ?? [];
  const capMeter = `<div class="cap"><span class="meter-label">${remaining} of ${cap.limit} submissions left today</span>${bar(remaining, cap.limit, 'Submissions left today')}</div>`;
  return `<div class="stack">${heading('Submit', 'Suggest a source or record a note for review.')}<div class="split">` + panel('New submission',
    capMeter + (remaining ? mutation('me/submissions', 'POST', '<label class="field">Source URL<input type="url" name="url" maxlength="2048" placeholder="https://example.com/source"></label><label class="field">Note<textarea name="note" maxlength="8000" placeholder="What is it, and why does it matter?"></textarea></label>', 'Submit for review') : empty('The limit resets at midnight UTC.')),
  ) + panel('Your submissions', list(own.items, row => `<div class="row-line"><span class="clip">${h(row.url || row.note)}</span><span class="end">${chip(title(row.state), '', row.state)}</span></div>` + (row.decline_reason ? '<p class="muted">' + h(row.decline_reason) + '</p>' : '')) + (submission ? '<p><a href="/submit">All submissions</a></p>' : nextPage(own, '/submit', url.searchParams, 'More submissions', 'submitted'))) + '</div>' + (queue ? panel('Review queue', list(queueRows, row => '<details class="disclosure"><summary><span class="clip">' + h(row.url || row.note || row.id) + '</span> ' + chip(title(row.state), '', row.state) + '</summary><p>' + h(row.note) + '</p><p class="muted">Scanner score ' + h(row.scan_score) + '</p>' + mutation('owner/submissions/' + row.id, 'PATCH', select('state', 'Decision', ['approved', 'declined']) + '<label class="field">Public decline reason<input name="decline_reason"></label><label class="field">Duplicate submission ID<input name="duplicate_of" value="' + h(row.duplicate_of) + '"></label>', 'Save decision') + '</details>') + nextPage(queue, '/submit', url.searchParams, 'More pending submissions', 'queue')) : '') + '</div>';
});

register('report', async ({ parts, signal }) => {
  const report = await api('reports/' + slug(parts[0]), { signal });
  return `<div class="stack">${heading(title(report.kind))}<div class="actions no-print"><button type="button" data-action="print">${icon('print')}Print report</button></div><article class="panel text-block report">${markdown(report.body)}</article></div>`;
});

const ownerLinks = [['runs', 'Runs'], ['watchlist', 'Watch list'], ['decisions', 'Awaiting decision'], ['candidates', 'Candidates'], ['fit', 'Fit board'], ['needs', 'Needs']];
const ownerNav = () => '<nav aria-label="Owner workflow" class="chips owner-nav">' + join(ownerLinks.map(([path, text]) => `<a class="chip" href="/${path}"${location.pathname === '/' + path || location.pathname.startsWith('/' + path + '/') ? ' aria-current="page"' : ''}>${text}</a>`)) + '</nav>';
const ownerPage = (title, text, content) => '<div class="stack">' + heading(title, text, 'Owner') + ownerNav() + content + '</div>';
register('runs', async ({ parts, url, signal }) => {
  if (access(true)) return restricted(true);
  if (parts[0]) {
    const run = await ownerGet('runs/' + slug(parts[0]), signal);
    const stats = `<div class="stat-row">${join([[run.entries.length, 'Entries'], [run.sources.length, 'Sources'], [run.proposals.length, 'Proposals'], [run.reports.length, 'Attachments']].map(([value, label]) => `<div class="stat"><b>${value}</b><span>${label}</span></div>`))}</div>`;
    return ownerPage('Run ' + run.number, run.summary, panel('Ledger', `<div class="chips">${chip(title(run.kind))}${chip(title(run.status), '', run.status)}${chip('Started ' + date(run.started_at))}</div>${stats}<div class="text-block">${markdown(run.notes)}</div>`) +
      '<div class="columns">' + panel('Entries', list(run.entries, row => `<div class="row-line">${entryLink(row.entry)}<span class="end">${ringChip(row.entry.ring)}</span></div><small>${h(row.locator)}</small>`)) + panel('Sources', list(run.sources, row => sourceLink(row.source) + '<br><small>' + h(row.locator) + '</small>')) +
      panel('Proposals', list(run.proposals, row => chip(row.destination) + ' ' + h(title(row.disposition)))) + '</div>' + panel('Run attachments', list(run.reports, report => '<details class="disclosure"><summary>' + h(title(report.kind)) + (report.visibility !== 'owner' ? ' ' + chip('Shareable') : '') + '</summary>' + (report.visibility !== 'owner' ? '<p><a href="/report/' + slug(report.id) + '">Open the shareable report</a></p>' : '') + '<div class="text-block">' + markdown(report.body) + '</div></details>')));
  }
  const result = await ownerGet('runs', signal, url.searchParams);
  const statuses = Object.groupBy(result.items, run => run.status);
  const counts = [[result.total, 'Total runs'], [(statuses.open?.length ?? 0) + (statuses.partial?.length ?? 0), 'Open or partial on this page'],
    [result.items.reduce((sum, run) => sum + run.entry_count, 0), 'Entry links on this page'],
    [result.items.reduce((sum, run) => sum + run.proposals_routed, 0), 'Proposals routed on this page']];
  const stats = `<div class="stat-row">${join(counts.map(([value, label]) => `<div class="stat"><b>${value}</b><span>${label}</span></div>`))}</div>`;
  return ownerPage('Runs', 'Intake sessions, sweeps, and follow-up work.', stats + panel('Run ledger', table(['Run', 'Started', 'Kind', 'Sources', 'Proposals routed', 'Status', 'Notes'], result.items.map(run => [
    `<a class="run-link" href="/runs/${slug(run.id)}">Run ${h(run.number)}</a>`, `<span class="mono">${h(date(run.started_at))}</span>`, h(title(run.kind)), h(run.source_count),
    h(run.proposals_routed), chip(title(run.status), '', run.status), `<span class="clamp">${h(run.notes || run.summary)}</span>`,
  ]), 'Run ledger', { numeric: [3, 4], wide: [6], scroll: true }) + nextPage(result, '/runs', url.searchParams, 'More runs')));
});

for (const [path, name] of [['watchlist', 'Watch list'], ['decisions', 'Awaiting your decision']]) {
  register(path, async ({ url, signal }) => {
    if (access(true)) return restricted(true);
    const result = await ownerGet(path, signal, url.searchParams);
    const groups = Object.groupBy(result.items.flatMap(row => (row.destinations.length ? row.destinations : ['Unassigned']).map(destination => ({ row, destination }))), item => item.destination);
    const content = join(Object.entries(groups).map(([destination, items]) => `<fieldset class="queue-group"><legend><span>${h(destination)}</span><small>${items.length}</small></legend><label class="check select-all"><input type="checkbox" data-select-group> Select all in ${h(destination)}</label><ul class="clean queue">${join(items.map(({ row }) => `<li><label class="queue-row"><input type="checkbox" name="entry_ids" value="${h(row.id)}"><span class="queue-name">${h(row.name)}</span></label><span class="queue-meta">${row.decision ? chip(title(row.decision.disposition), '', row.decision.disposition) : ''}${row.decision?.trigger_at ? '<small class="mono">Trigger ' + h(date(row.decision.trigger_at)) + '</small>' : ''}<a href="/e/${slug(row.slug)}">Dossier</a></span></li>`))}</ul></fieldset>`));
    const bulk = `<div class="bulk-bar"><div class="bulk-fields">${select('disposition', 'Decision', ['picked', 'deferred', 'watching', 'declined', 'done'])}<label class="field">Trigger date<input type="date" name="trigger_at"></label><label class="field reason">Private reason<input name="reason"></label></div><div class="bulk-actions"><button type="submit" class="primary">Apply to selected entries</button><span class="muted" data-selected-count role="status">No entries selected</span></div><p role="status" data-write-status></p></div>`;
    return ownerPage(name, 'Record an owner decision or a dated trigger.', panel(result.total + ' ' + (result.total === 1 ? 'entry' : 'entries'), (result.items.length ? `<form data-mutation="owner/dispositions" data-method="POST" data-bulk class="stack mutation">${content}${bulk}</form>` : empty('The queue is empty.')) + nextPage(result, '/' + path, url.searchParams, 'More entries')));
  });
}

document.addEventListener('change', event => {
  const target = event.target.closest?.('[data-select-group], input[name="entry_ids"]');
  const form = target?.closest('form[data-bulk]');
  if (!form) return;
  const changed = new Set(target.hasAttribute('data-select-group')
    ? [...target.closest('.queue-group').querySelectorAll('input[name="entry_ids"]')].map(input => input.value) : [target.value]);
  const selected = new Set();
  for (const input of form.querySelectorAll('input[name="entry_ids"]')) {
    if (changed.has(input.value)) input.checked = target.checked;
    if (input.checked) selected.add(input.value);
  }
  for (const group of form.querySelectorAll('.queue-group')) {
    const toggle = group.querySelector('[data-select-group]');
    const inputs = [...group.querySelectorAll('input[name="entry_ids"]')];
    toggle.checked = inputs.every(input => input.checked);
    toggle.indeterminate = !toggle.checked && inputs.some(input => input.checked);
  }
  form.querySelector('[data-selected-count]').textContent = selected.size ? selected.size + (selected.size === 1 ? ' entry selected' : ' entries selected') : 'No entries selected';
});

register('candidates', async ({ url, signal }) => {
  if (access(true)) return restricted(true);
  const params = new URLSearchParams(url.search);
  const result = await api('owner/candidates?' + params, { signal });
  return ownerPage('Candidates', 'Triage unreviewed findings from intake runs.', panel('Triage queue', list(result.items, row => `<details class="disclosure"><summary><span>${h(row.name)}</span>${row.kind ? chip(title(row.kind), '', 'kind') : ''}</summary><p>${h(row.summary)}</p>${mutation('owner/triage/' + row.id, 'PATCH', '<div class="form-grid">' + select('stage', 'Action', ['tracked', 'archived']) + select('visibility', 'Tracked visibility', ['owner', 'signed_in', 'public']) + '</div><label class="field">Private reason<textarea name="reason" rows="2"></textarea></label>', 'Save triage')}</details>`) + nextPage(result, '/candidates', params, 'More candidates')));
});

const tiers = [['runs_now', 'Runs now'], ['runs_with_tricks', 'Runs with tricks'], ['aspirational', 'Aspirational']];
register('fit', async ({ signal }) => {
  if (access(true)) return restricted(true);
  const [hosts, fit] = await Promise.all([allPages('owner/host_profiles', signal), allPages('owner/fit_assessments', signal)]);
  const current = new Map();
  for (const row of fit) {
    const key = JSON.stringify([row.host_profile_id, row.entry_id, row.engine, row.quant, row.context]);
    const prior = current.get(key);
    if (!prior || row.assessed_at > prior.assessed_at || (row.assessed_at === prior.assessed_at && row.id > prior.id)) current.set(key, row);
  }
  const byHost = Object.groupBy(current.values(), row => row.host_profile_id);
  const countModels = rows => new Set(rows.filter(row => row.entry?.kind === 'model' && row.entry.stage !== 'archived').map(row => row.entry_id)).size;
  const ranked = hosts.map(host => ({ ...host, count: countModels((byHost[host.id] ?? []).filter(row => row.tier === 'runs_now')) })).sort((a, b) => b.count - a.count);
  const most = Math.max(1, ...ranked.map(row => row.count));
  const card = row => {
    const { entry } = row;
    return `<li class="fit-card"><div class="row-line">${entry ? entryLink(entry) : '<span class="muted">Entry unavailable</span>'}${entry?.stage && entry.stage !== 'tracked' ? chip(title(entry.stage), '', entry.stage) : ''}<span class="end">${chip(title(row.basis), '', row.basis === 'measured' ? 'measured' : '')}</span></div>${row.job_it_would_do ? '<p>' + h(row.job_it_would_do) + '</p>' : ''}<div class="chips tight">${row.quant ? chip(row.quant) : ''}${row.peak_memory_gb != null ? chip('Peak ' + row.peak_memory_gb + ' GB') : ''}${row.tokens_per_second != null ? chip(row.tokens_per_second + ' tok/s') : ''}${row.engine ? chip(row.engine) : ''}</div></li>`;
  };
  const boards = join(hosts.map(host => {
    const assessments = byHost[host.id] ?? [];
    return `<section class="panel fit-host"><div class="panel-head"><h2>${h(host.label)}</h2><span class="muted">${h(host.memory_gb ?? 'Unknown')} GB memory${host.accelerator_memory_gb ? ', ' + h(host.accelerator_memory_gb) + ' GB accelerator' : ''}</span></div>${host.notes ? '<p class="muted">' + h(host.notes) + '</p>' : ''}<div class="tiers">${join(tiers.map(([tier, label]) => {
      const items = assessments.filter(row => row.tier === tier);
      return `<div class="tier" data-tier="${tier}"><h3>${chip(label, '', tier)}<small>${countModels(items)}</small></h3>${items.length ? '<ul class="clean">' + join(items.map(card)) + '</ul>' : '<p class="muted small-print">None assessed.</p>'}</div>`;
    }))}</div></section>`;
  }));
  const aside = panel('What hardware unlocks the most', list(ranked, row => `<span class="meter-label">${h(row.label)}</span>${bar(row.count, most, row.count + ' models run now')}`) + '<p class="muted small-print">Each host counts a model once if its latest assessment for any configuration says it runs now.</p>') + panel('Add host profile', mutation('owner/host_profiles', 'POST', '<div class="form-grid"><label>Label<input name="label" required></label><label>Class<input name="kind"></label><label>Memory in GB<input type="number" name="memory_gb" min="0"></label><label>Accelerator memory in GB<input type="number" name="accelerator_memory_gb" min="0"></label></div><label class="field">Notes<textarea name="notes" rows="2"></textarea></label>', 'Add profile'));
  return ownerPage('Fit board', 'Review model fit and the evidence behind each estimate.', `<div class="split"><div class="stack">${boards || empty('No host profiles yet.')}</div><div class="stack">${aside}</div></div>`);
});

register('needs', async ({ url, signal }) => {
  if (access(true)) return restricted(true);
  const needs = await ownerGet('needs', signal, url.searchParams);
  return ownerPage('Needs', 'Open problems and findings that could address them.', '<div class="columns">' + join(needs.items.map(row =>
    panel(row.title, '<div class="chips">' + chip(row.destination) + chip(title(row.status), '', row.status) + '</div>' + (row.kind_of_find ? '<p>' + h(row.kind_of_find) + '</p>' : '') +
      list(row.entries, entry => `<div class="row-line">${entryLink(entry)}<span class="end">${ringChip(entry.ring)}</span></div>`) + '<p class="label muted">Record ID ' + h(row.id) + '</p>'),
  )) + panel('Add a need', mutation('owner/needs', 'POST', '<label class="field">Destination<input name="destination" required></label><label class="field">Title<input name="title" required></label><label class="field">Kind of find<input name="kind_of_find"></label>', 'Add need')) + '</div>' + nextPage(needs, '/needs', url.searchParams, 'More needs'));
});

register('tricks', async ({ url, signal }) => {
  const query = new URLSearchParams(url.search);
  query.set('kind', 'technique,design_pattern');
  if (!query.has('limit')) query.set('limit', '12');
  const data = await api('entries?' + query, { signal });
  const rows = role.tier === 'owner' ? await Promise.all(data.items.map(row => api('entries/' + slug(row.id), { signal }))) : data.items;
  return `<div class="stack">${heading('Tricks', 'Techniques and design patterns with reproducible results.')}${rows.length ? '<div class="columns">' + join(rows.map(row => {
    const trick = row.tricks?.[0];
    const results = row.measurements ?? [];
    const unlocks = row.unlocks ?? [];
    return `<section class="panel trick-card"><p class="eyebrow">${h(title(row.kind))}</p><h2><a href="/e/${slug(row.slug)}">${h(row.name)}</a></h2><div class="chips">${ringChip(row.ring)}${trick ? chip(title(trick.trick_status), '', trick.trick_status) : ''}</div><p>${h(row.summary)}</p>${trick ? '<div class="text-block">' + markdown(trick.recipe) + '</div>' : ''}${results.length ? table(['Metric', 'Host', 'Result', 'Baseline', 'Change'], results.map(item => [h(item.metric), h(item.host_label || 'Unknown'), h(item.value), h(item.baseline_value), gain(item)]), 'Measurements', { numeric: [2, 3, 4] }) : ''}${unlocks.length ? '<h3>Unlocks</h3>' + list(unlocks, item => entryLink(item.model)) : ''}<p><a class="button" href="/e/${slug(row.slug)}">Open dossier ${icon('arrow')}</a></p></section>`;
  })) + '</div>' : empty('No techniques are visible.')}${nextPage(data, '/tricks', url.searchParams, 'More techniques')}</div>`;
});

function gain(item) {
  const value = Number(item.value);
  const base = Number(item.baseline_value);
  if (!Number.isFinite(value) || !Number.isFinite(base) || !base) return '<span class="muted">None</span>';
  const change = (value - base) / Math.abs(base) * 100;
  // Direction alone cannot say better or worse for every metric, so the change stays neutral in color.
  return `<span class="delta" data-trend="change">${icon(change > 0 ? 'up' : change < 0 ? 'down' : 'same')}${change > 0 ? '+' : ''}${change.toFixed(0)}%</span>`;
}
