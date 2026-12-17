import { api, bar, chip, date, empty, entryLink, h, heading, icon, join, markdown, panel, register, role, slug, sourceLink, stringJSON, table } from './core.js';
import { ringChip, title } from './board.js';
import { mutation, options } from './details.js';

const access = owner => role.tier === 'public' || (owner && role.tier !== 'owner');
const restricted = owner => `<section class="panel state-panel"><span class="state-icon">${icon('lock')}</span><h1>${owner ? 'Owner access required' : 'Sign in required'}</h1><p class="lede">${owner ? 'This page belongs to the owner workflow.' : 'Personal states, watches, notes, and submissions need a signed-in account.'}</p><div class="actions"><a class="button primary" href="/auth/login?next=${slug(location.pathname + location.search)}" data-reload>Sign in</a><a class="button" href="/">Open the board</a></div></section>`;
const list = (items, render, none = 'No records to show.') => items.length ? '<ul class="clean">' + join(items.map(item => '<li>' + render(item) + '</li>')) + '</ul>' : empty(none);
const timeline = (items, render, none = 'No records to show.') => items.length ? '<ul class="timeline">' + join(items.map(item => '<li>' + render(item) + '</li>')) + '</ul>' : empty(none);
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
  const stats = `<div class="stat-row">${join([[states.items.length, 'Personal states'], [watches.items.length, 'Watches'], [notes.items.length, 'Private notes'], [presets.items.length, 'Saved presets']].map(([value, label]) => `<div class="stat"><b>${value}</b><span>${label}</span></div>`))}</div>`;
  return `<div class="stack">${heading('My board', 'Your states, notes, watches, and presets.')}${stats}<div class="columns">` +
    panel('Personal states', list(states.items, row => `<div class="row-line">${entryLink(row.entry)}<span class="end">${chip(title(row.state), '', row.state)}</span></div>`, 'No states yet. Mark an entry reviewed, implemented, rejected, or superseded from its dossier.')) +
    panel('Watches', list(watches.items, row => entryLink(row.entry) + '<div class="chips tight">' + join(stringJSON(row.triggers).map(item => chip(title(item)))) + '</div>', 'No watches yet. Pick watch triggers on any dossier to follow its changes.')) +
    panel('Watch activity', timeline(changes.items, row => `<div class="row-line"><span>${h(title(row.kind))}</span><time class="end mono" datetime="${h(row.occurred_at)}">${h(date(row.occurred_at))}</time></div>`, 'Nothing has changed on your watched entries.')) +
    panel('Private notes', list(notes.items, row => entryLink(row.entry) + '<p class="muted">' + h(row.note) + '</p>', 'No private notes yet. Each dossier has a note field that only you can read.')) +
    panel('Saved presets', list(presets.items, row => `<div class="row-line"><a href="/?${h(new URLSearchParams(stringJSON(row.query_json, {})))}">${h(row.name)}</a><button type="button" class="end" data-remove-preset="${h(row.id)}">Remove</button></div>`, 'No saved presets yet. Filter the board, then save the view as a preset.')) +
    panel('Private Atom feed', '<p>The feed URL grants access to your watch activity. A new token revokes the previous URL.</p><button type="button" data-feed>' + (account.feed_enabled ? 'Rotate feed token' : 'Create feed token') + '</button><div data-live-result role="status"></div>') + '</div></div>';
});

register('submit', async ({ signal }) => {
  if (access()) return restricted();
  const [cap, own, queue] = await Promise.all([api('me/submission-cap', { signal }), api('me/submissions', { signal }), role.tier === 'owner' ? ownerGet('submissions', signal) : null]);
  const remaining = Math.max(0, cap.limit - cap.used);
  const queueRows = queue?.items.filter(row => ['queued', 'awaiting_approval', 'flagged'].includes(row.state)) ?? [];
  const capMeter = `<div class="cap"><span class="meter-label">${remaining} of ${cap.limit} submissions left today</span>${bar(remaining, cap.limit, 'Submissions left today')}</div>`;
  return `<div class="stack">${heading('Submit', 'Suggest a source or record a note for review.')}<div class="split">` + panel('New submission',
    capMeter + (remaining ? mutation('me/submissions', 'POST', '<label class="field">Source URL<input type="url" name="url" maxlength="2048" placeholder="https://example.com/source"></label><label class="field">Note<textarea name="note" maxlength="8000" placeholder="What is it, and why does it matter?"></textarea></label>', 'Submit for review') : empty('The limit resets at midnight UTC.')),
  ) + panel('Your submissions', list(own.items, row => `<div class="row-line"><span class="clip">${h(row.url || row.note)}</span><span class="end">${chip(title(row.state), '', row.state)}</span></div>` + (row.decline_reason ? '<p class="muted">' + h(row.decline_reason) + '</p>' : ''))) + '</div>' + (queue ? panel('Review queue', list(queueRows, row => '<details class="disclosure"><summary><span class="clip">' + h(row.url || row.note || row.id) + '</span> ' + chip(title(row.state), '', row.state) + '</summary><p>' + h(row.note) + '</p><p class="muted">Scanner score ' + h(row.scan_score) + '</p>' + mutation('owner/submissions/' + row.id, 'PATCH', select('state', 'Decision', ['approved', 'declined']) + '<label class="field">Public decline reason<input name="decline_reason"></label><label class="field">Duplicate submission ID<input name="duplicate_of" value="' + h(row.duplicate_of) + '"></label>', 'Save decision') + '</details>')) : '') + '</div>';
});

register('report', async ({ parts, signal }) => {
  const report = await api('reports/' + slug(parts[0]), { signal });
  return `<div class="stack">${heading(title(report.kind))}<div class="actions no-print"><button type="button" data-action="print">${icon('print')}Print report</button></div><article class="panel text-block report">${markdown(report.body)}</article></div>`;
});

const ownerLinks = [['runs', 'Runs'], ['watchlist', 'Watch list'], ['decisions', 'Awaiting decision'], ['candidates', 'Candidates'], ['fit', 'Fit board'], ['needs', 'Needs']];
const ownerNav = () => '<nav aria-label="Owner workflow" class="chips owner-nav">' + join(ownerLinks.map(([path, text]) => `<a class="chip" href="/${path}"${location.pathname === '/' + path || location.pathname.startsWith('/' + path + '/') ? ' aria-current="page"' : ''}>${text}</a>`)) + '</nav>';
const ownerPage = (title, text, content) => '<div class="stack">' + heading(title, text, 'Owner') + ownerNav() + content + '</div>';
register('runs', async ({ parts, signal }) => {
  if (access(true)) return restricted(true);
  if (parts[0]) {
    const run = await ownerGet('runs/' + slug(parts[0]), signal);
    const stats = `<div class="stat-row">${join([[run.entries.length, 'Entries'], [run.sources.length, 'Sources'], [run.proposals.length, 'Proposals'], [run.reports.length, 'Attachments']].map(([value, label]) => `<div class="stat"><b>${value}</b><span>${label}</span></div>`))}</div>`;
    return ownerPage('Run ' + run.number, run.summary, panel('Ledger', `<div class="chips">${chip(title(run.kind))}${chip(title(run.status), '', run.status)}${chip('Started ' + date(run.started_at))}</div>${stats}<div class="text-block">${markdown(run.notes)}</div>`) +
      '<div class="columns">' + panel('Entries', list(run.entries, row => `<div class="row-line">${entryLink(row.entry)}<span class="end">${ringChip(row.entry.ring)}</span></div><small>${h(row.locator)}</small>`)) + panel('Sources', list(run.sources, row => sourceLink(row.source) + '<br><small>' + h(row.locator) + '</small>')) +
      panel('Proposals', list(run.proposals, row => chip(row.destination) + ' ' + h(title(row.disposition)))) + '</div>' + panel('Run attachments', list(run.reports, report => '<details class="disclosure"><summary>' + h(title(report.kind)) + (report.visibility !== 'owner' ? ' ' + chip('Shareable') : '') + '</summary>' + (report.visibility !== 'owner' ? '<p><a href="/report/' + slug(report.id) + '">Open the shareable report</a></p>' : '') + '<div class="text-block">' + markdown(report.body) + '</div></details>')));
  }
  const [result, entries, sources, proposals] = await Promise.all(['runs', 'run_entries', 'run_sources', 'proposals'].map(key => ownerGet(key, signal)));
  const statuses = Object.groupBy(result.items, run => run.status);
  const stats = `<div class="stat-row">${join([[result.items.length, 'Runs'], [(statuses.open?.length ?? 0) + (statuses.partial?.length ?? 0), 'Open or partial'], [entries.items.length, 'Entries touched'], [proposals.items.length, 'Proposals routed']].map(([value, label]) => `<div class="stat"><b>${value}</b><span>${label}</span></div>`))}</div>`;
  return ownerPage('Runs', 'Intake sessions, sweeps, and follow-up work.', stats + panel('Run ledger', table(['Run', 'Started', 'Kind', 'Sources', 'Proposals routed', 'Status', 'Notes'], result.items.map(run => {
    const links = entries.items.filter(link => link.run_id === run.id);
    return [`<a class="run-link" href="/runs/${slug(run.id)}">Run ${h(run.number)}</a>`, `<span class="mono">${h(date(run.started_at))}</span>`, h(title(run.kind)), h(sources.items.filter(item => item.run_id === run.id).length),
      h(proposals.items.filter(item => links.some(link => link.entry_id === item.entry_id)).length), chip(title(run.status), '', run.status), `<span class="clamp">${h(run.notes || run.summary)}</span>`];
  }), 'Run ledger', { numeric: [3, 4], wide: [6], scroll: true })));
});

for (const [path, name] of [['watchlist', 'Watch list'], ['decisions', 'Awaiting your decision']]) {
  register(path, async ({ signal }) => {
    if (access(true)) return restricted(true);
    const result = await ownerGet(path, signal);
    const groups = Object.groupBy(result.items, row => row.destinations[0] ?? 'Unassigned');
    const content = join(Object.entries(groups).map(([destination, items]) => `<fieldset class="queue-group"><legend><span>${h(destination)}</span><small>${items.length}</small></legend><label class="check select-all"><input type="checkbox" data-select-group> Select all in ${h(destination)}</label><ul class="clean queue">${join(items.map(row => `<li><label class="queue-row"><input type="checkbox" name="entry_ids" value="${h(row.id)}"><span class="queue-name">${h(row.name)}</span></label><span class="queue-meta">${row.decision ? chip(title(row.decision.disposition), '', row.decision.disposition) : ''}${row.decision?.trigger_at ? '<small class="mono">Trigger ' + h(date(row.decision.trigger_at)) + '</small>' : ''}<a href="/e/${slug(row.slug)}">Dossier</a></span></li>`))}</ul></fieldset>`));
    const bulk = `<div class="bulk-bar"><div class="bulk-fields">${select('disposition', 'Decision', ['picked', 'deferred', 'watching', 'declined', 'done'])}<label class="field">Trigger date<input type="date" name="trigger_at"></label><label class="field reason">Private reason<input name="reason"></label></div><div class="bulk-actions"><button type="submit" class="primary">Apply to selected entries</button><span class="muted" data-selected-count role="status">No entries selected</span></div><p role="status" data-write-status></p></div>`;
    return ownerPage(name, 'Record an owner decision or a dated trigger.', panel(result.items.length + ' ' + (result.items.length === 1 ? 'entry' : 'entries'), result.items.length ? `<form data-mutation="owner/dispositions" data-method="POST" data-bulk class="stack mutation">${content}${bulk}</form>` : empty('The queue is empty.')));
  });
}

document.addEventListener('change', event => {
  const all = event.target.closest?.('[data-select-group]');
  if (all) all.closest('.queue-group').querySelectorAll('input[name="entry_ids"]').forEach(input => { input.checked = all.checked; });
  const form = event.target.closest?.('form[data-bulk]');
  const count = form?.querySelector('[data-selected-count]');
  if (count) {
    const selected = form.querySelectorAll('input[name="entry_ids"]:checked').length;
    count.textContent = selected ? selected + (selected === 1 ? ' entry selected' : ' entries selected') : 'No entries selected';
  }
});

register('candidates', async ({ url, signal }) => {
  if (access(true)) return restricted(true);
  const params = new URLSearchParams(url.search);
  const result = await api('owner/candidates?' + params, { signal });
  return ownerPage('Candidates', 'Triage unreviewed findings from intake runs.', panel('Triage queue', list(result.items, row => `<details class="disclosure"><summary><span>${h(row.name)}</span>${row.kind ? chip(title(row.kind), '', 'kind') : ''}</summary><p>${h(row.summary)}</p>${mutation('owner/triage/' + row.id, 'PATCH', '<div class="form-grid">' + select('stage', 'Action', ['tracked', 'archived']) + select('visibility', 'Tracked visibility', ['owner', 'signed_in', 'public']) + '</div><label class="field">Private reason<textarea name="reason" rows="2"></textarea></label>', 'Save triage')}</details>`) + next(result, '/candidates', params)));
});

const tiers = [['runs_now', 'Runs now'], ['runs_with_tricks', 'Runs with tricks'], ['aspirational', 'Aspirational']];
register('fit', async ({ signal }) => {
  if (access(true)) return restricted(true);
  const [hosts, fit, rows] = await Promise.all([ownerGet('host_profiles', signal), ownerGet('fit_assessments', signal), api('entries?limit=100&kind=model', { signal })]);
  const ranked = hosts.items.map(host => ({ ...host, count: fit.items.filter(row => row.host_profile_id === host.id && row.tier === 'runs_now').length })).sort((a, b) => b.count - a.count);
  const most = Math.max(1, ...ranked.map(row => row.count));
  const card = row => {
    const entry = rows.items.find(item => item.id === row.entry_id);
    return `<li class="fit-card"><div class="row-line">${entry ? entryLink(entry) : '<span class="muted">Archived entry</span>'}<span class="end">${chip(title(row.basis), '', row.basis === 'measured' ? 'measured' : '')}</span></div>${row.job_it_would_do ? '<p>' + h(row.job_it_would_do) + '</p>' : ''}<div class="chips tight">${row.quant ? chip(row.quant) : ''}${row.peak_memory_gb != null ? chip('Peak ' + row.peak_memory_gb + ' GB') : ''}${row.tokens_per_second != null ? chip(row.tokens_per_second + ' tok/s') : ''}${row.engine ? chip(row.engine) : ''}</div></li>`;
  };
  const boards = join(hosts.items.map(host => {
    const assessments = fit.items.filter(row => row.host_profile_id === host.id);
    return `<section class="panel fit-host"><div class="panel-head"><h2>${h(host.label)}</h2><span class="muted">${h(host.memory_gb ?? 'Unknown')} GB memory${host.accelerator_memory_gb ? ', ' + h(host.accelerator_memory_gb) + ' GB accelerator' : ''}</span></div>${host.notes ? '<p class="muted">' + h(host.notes) + '</p>' : ''}<div class="tiers">${join(tiers.map(([tier, label]) => {
      const items = assessments.filter(row => row.tier === tier);
      return `<div class="tier" data-tier="${tier}"><h3>${chip(label, '', tier)}<small>${items.length}</small></h3>${items.length ? '<ul class="clean">' + join(items.map(card)) + '</ul>' : '<p class="muted small-print">None assessed.</p>'}</div>`;
    }))}</div></section>`;
  }));
  const aside = panel('What hardware unlocks the most', list(ranked, row => `<span class="meter-label">${h(row.label)}</span>${bar(row.count, most, row.count + ' models run now')}`) + '<p class="muted small-print">Counts models that run now on each host profile.</p>') + panel('Add host profile', mutation('owner/host_profiles', 'POST', '<div class="form-grid"><label>Label<input name="label" required></label><label>Class<input name="kind"></label><label>Memory in GB<input type="number" name="memory_gb" min="0"></label><label>Accelerator memory in GB<input type="number" name="accelerator_memory_gb" min="0"></label></div><label class="field">Notes<textarea name="notes" rows="2"></textarea></label>', 'Add profile'));
  return ownerPage('Fit board', 'Review model fit and the evidence behind each estimate.', `<div class="split"><div class="stack">${boards || empty('No host profiles yet.')}</div><div class="stack">${aside}</div></div>`);
});

register('needs', async ({ signal }) => {
  if (access(true)) return restricted(true);
  const [needs, links, entries] = await Promise.all([ownerGet('needs', signal), ownerGet('entry_needs', signal), api('entries?limit=100', { signal })]);
  return ownerPage('Needs', 'Open problems and findings that could address them.', '<div class="columns">' + join(needs.items.map(row =>
    panel(row.title, '<div class="chips">' + chip(row.destination) + chip(title(row.status), '', row.status) + '</div>' + (row.kind_of_find ? '<p>' + h(row.kind_of_find) + '</p>' : '') +
      list(entries.items.filter(entry => links.items.some(link => link.entry_id === entry.id && link.need_id === row.id)), entry => `<div class="row-line">${entryLink(entry)}<span class="end">${ringChip(entry.ring)}</span></div>`) + '<p class="label muted">Record ID ' + h(row.id) + '</p>'),
  )) + panel('Add a need', mutation('owner/needs', 'POST', '<label class="field">Destination<input name="destination" required></label><label class="field">Title<input name="title" required></label><label class="field">Kind of find<input name="kind_of_find"></label>', 'Add need')) + '</div>');
});

register('tricks', async ({ signal }) => {
  const data = await api('entries?kind=technique,design_pattern', { signal });
  const [tricks, measurements] = role.tier === 'owner' ? await Promise.all([ownerGet('tricks', signal), ownerGet('measurements', signal)]) : [{ items: [] }, { items: [] }];
  return `<div class="stack">${heading('Tricks', 'Techniques and design patterns with reproducible results.')}${data.items.length ? '<div class="columns">' + join(data.items.map(row => {
    const trick = tricks.items.find(item => item.entry_id === row.id);
    const results = measurements.items.filter(item => item.entry_id === row.id);
    return `<section class="panel trick-card"><p class="eyebrow">${h(title(row.kind))}</p><h2><a href="/e/${slug(row.slug)}">${h(row.name)}</a></h2><div class="chips">${ringChip(row.ring)}${trick ? chip(title(trick.trick_status), '', trick.trick_status) : ''}</div><p>${h(row.summary)}</p>${trick ? '<div class="text-block">' + markdown(trick.recipe) + '</div>' + (results.length ? table(['Metric', 'Result', 'Baseline', 'Change'], results.map(item => [h(item.metric), h(item.value), h(item.baseline_value), gain(item)]), 'Measurements', { numeric: [1, 2, 3] }) : '') : ''}<p><a class="button" href="/e/${slug(row.slug)}">Open dossier ${icon('arrow')}</a></p></section>`;
  })) + '</div>' : empty('No techniques are visible.')}</div>`;
});

function gain(item) {
  const value = Number(item.value);
  const base = Number(item.baseline_value);
  if (!Number.isFinite(value) || !Number.isFinite(base) || !base) return '<span class="muted">None</span>';
  const change = (value - base) / Math.abs(base) * 100;
  // Direction alone cannot say better or worse for every metric, so the change stays neutral in color.
  return `<span class="delta" data-trend="change">${icon(change > 0 ? 'up' : change < 0 ? 'down' : 'same')}${change > 0 ? '+' : ''}${change.toFixed(0)}%</span>`;
}
