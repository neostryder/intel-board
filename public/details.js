import { api, arenaLink, bar, chip, date, empty, entryLink, h, heading, icon, join, markdown, nextPage, panel, rankChange, register, registerRenderer, renderers, role, slug, sourceLink, sparkline, table, url } from './core.js';
import { entryChips, ringChip, ringName, title } from './board.js';

const list = (rows, render, className = '') => rows.length ? `<ul class="clean${className ? ' ' + className : ''}">` + join(rows.map(item => '<li>' + render(item) + '</li>')) + '</ul>' : empty('No records to show.');
const timeline = (rows, render) => rows.length ? '<ul class="timeline">' + join(rows.map(item => '<li>' + render(item) + '</li>')) + '</ul>' : empty('No records to show.');
const factValue = row => h(row.value) + (row.unit ? ' ' + h(row.unit) : '');
const triggerNames = ['status', 'ring', 'version', 'rank', 'new_source', 'recheck'];
const scoreMax = scores => Math.max(10, ...scores.map(item => Number(item.score) || 0));
export const options = (values, current) => join(values.map(value => `<option value="${h(value)}"${current === value ? ' selected' : ''}>${h(title(value))}</option>`));
const renderText = value => renderers.get('markdown')(value);
registerRenderer('markdown', markdown);

export function mutation(path, method, markup, action) {
  return `<form data-mutation="${h(path)}" data-method="${method}" class="stack mutation">${markup}<div><button type="submit" class="primary">${h(action)}</button></div><p role="status" data-write-status></p></form>`;
}

function weekly(values, weeks = 12) {
  const times = values.map(value => new Date(value).valueOf()).filter(Number.isFinite);
  if (!times.length) return [];
  const end = Math.max(...times);
  const week = 7 * 24 * 3600 * 1000;
  return Array.from({ length: weeks }, (_, index) => times.filter(time => time > end - (weeks - index) * week && time <= end - (weeks - index - 1) * week).length);
}

function standingCard(standing) {
  const max = scoreMax(standing.scores);
  return `<article class="standing"><header class="standing-head"><span class="rank-numeral">#${h(standing.rank)}</span><div><a href="/arena/${slug(standing.slug)}">${h(standing.arena)}</a><small>Rank ${h(standing.rank)} of ${h(standing.of)}</small></div>${rankChange(standing.prior_rank ?? null, standing.rank)}</header><ul class="criteria">${join(standing.scores.map(item => `<li><span class="meter-label">${h(item.criterion)}</span>${bar(item.score, max)}${item.rationale ? '<small>' + h(item.rationale) + '</small>' : ''}</li>`))}</ul></article>`;
}

register('e', async ({ parts, signal }) => {
  const id = parts[0];
  if (!id) return heading('Entry not found');
  const row = await api('entries/' + slug(id), { signal });
  const personal = role.tier === 'public' ? [] : await Promise.all(['states', 'notes', 'watches'].map(key => api('me/' + key + '?entry=' + slug(row.id), { signal })));
  const current = key => personal[key]?.items[0];
  const triggers = current(2) ? JSON.parse(current(2).triggers) : [];
  const state = current(0)?.state;
  const personalPanel = role.tier !== 'public' ? panel('Your record', `<div class="stack"><div class="state-field"><p class="field-label" id="state-label">Your state</p><div class="segmented states" role="group" aria-labelledby="state-label">${join(['reviewed', 'implemented', 'rejected', 'superseded'].map(item => `<button type="button" aria-pressed="${state === item}" data-state="${item}" data-entry="${h(row.id)}">${title(item)}</button>`))}</div><div class="state-foot"><p class="muted small-print">${icon('lock')} Only you can see your state, watch, and note.</p>${state ? `<button type="button" class="text-button" data-state="clear" data-entry="${h(row.id)}">Clear state</button>` : ''}</div></div>${mutation('me/watches/' + row.id, 'PUT', '<fieldset><legend>Watch triggers</legend><div class="toggle-chips">' + join(triggerNames.map(trigger => `<label><input type="checkbox" name="triggers" value="${trigger}"${triggers.includes(trigger) ? ' checked' : ''}><span>${title(trigger)}</span></label>`)) + '</div></fieldset>', triggers.length ? 'Update watch' : 'Start watching')}${mutation('me/notes/' + row.id, 'PUT', '<label class="field">Private note<textarea name="note" maxlength="8000">' + h(current(1)?.note) + '</textarea></label>', 'Save note')}</div>`, 'no-print') : `<section class="panel no-print"><h2>Your record</h2><p class="notice">${icon('lock')}<span>Sign in to mark this entry reviewed, implemented, rejected, or superseded, to watch it, and to keep a private note.</span></p></section>`;
  const owner = role.tier === 'owner';
  const ownerPanel = owner ? panel('Owner controls', `<details class="disclosure"><summary>Edit disposition and visibility</summary>${mutation('owner/entries/' + row.id, 'PATCH', '<div class="form-grid"><label>Ring<select name="ring">' + options(['adopt', 'trial', 'assess', 'watch', 'hold'], row.ring) + '</select></label><label>House status<select name="house_status">' + options(['new', 'reviewing', 'adopted', 'implemented', 'rejected', 'superseded', 'deferred'], row.house_status) + '</select></label><label>Visibility<select name="visibility">' + options(['public', 'signed_in', 'owner'], row.visibility) + '</select></label></div><label class="field">Summary<textarea name="summary">' + h(row.summary) + '</textarea></label><label class="field">How it works<textarea name="body_md">' + h(row.body_md) + '</textarea></label>', 'Save entry')}</details><details class="disclosure"><summary>Private fields</summary>${list(row.private_fields, item => '<strong>' + h(item.field) + '</strong> ' + h(item.value))}${mutation('owner/private-fields/' + row.id, 'POST', '<label class="field">Configured field<input name="field" required></label><label class="field">Value<textarea name="value" required></textarea></label>', 'Save private field')}</details><details class="disclosure"><summary>Route to a destination</summary>${mutation('owner/route', 'POST', '<input type="hidden" name="entry_id" value="' + h(row.id) + '"><label class="field">Destination<input name="destination" required></label><div class="form-grid"><label>Proposal<select name="disposition">' + options(['add_to_catalog', 'add_provider', 'install_skill', 'build_feature', 'upgrade', 'watch', 'other']) + '</select></label><label>Effort<select name="effort">' + options(['small', 'medium', 'large']) + '</select></label></div><label class="field">Risk<input name="risk"></label><label class="field">What would change the call?<textarea name="what_would_change_the_call"></textarea></label>', 'Route proposal')}</details><details class="disclosure"><summary>Supersede or merge</summary>${mutation('owner/supersede/' + row.id, 'POST', '<label class="field">Newer entry ID<input name="newer" required></label><label class="field">Reason<textarea name="reason"></textarea></label><label class="check"><input type="checkbox" name="merge" value="true"> Merge duplicate and archive this record</label>', 'Save relationship')}</details>`, 'owner-panel no-print') : '';
  const ownerDetails = owner ? panel('Serves needs', list(row.needs ?? [], need => '<strong>' + h(need.title) + '</strong> ' + chip(need.destination)) + list(row.leverage ?? [], item => chip(item.destination) + ' ' + h(item.note) + (item.effort ? ' ' + chip(title(item.effort) + ' effort') : '')) +
    '<details class="disclosure"><summary>Record leverage</summary>' + mutation('owner/leverage', 'POST', '<input type="hidden" name="entry_id" value="' + h(row.id) + '"><label class="field">Destination<input name="destination" required></label><label class="field">Where it would help<textarea name="note" required></textarea></label><label class="field">Effort<select name="effort">' + options(['small', 'medium', 'large']) + '</select></label><label class="field">Risk<input name="risk"></label><label class="field">What would change the call?<input name="what_would_change_the_call"></label>', 'Save leverage') + '</details><details class="disclosure"><summary>Link an open need</summary>' + mutation('owner/entry_needs', 'POST', '<input type="hidden" name="entry_id" value="' + h(row.id) + '"><label class="field">Need record ID<input name="need_id" required></label>', 'Link need') + '</details>', 'owner-panel') +
    panel('Disposition history', timeline([...(row.dispositions ?? [])].reverse(), item => `<div class="row-line">${chip(title(item.disposition), '', item.disposition)}<time class="end mono" datetime="${h(item.decided_at)}">${h(date(item.decided_at))}</time></div>${item.reason ? '<p>' + h(item.reason) + '</p>' : ''}${item.trigger_at ? '<small>Trigger date ' + h(date(item.trigger_at)) + '</small>' : ''}`), 'owner-panel') +
    panel('Routed proposals', list(row.proposals ?? [], proposal => chip(proposal.destination) + ' ' + h(title(proposal.disposition)) +
      references((row.external_refs ?? []).filter(ref => ref.proposal_id === proposal.id))), 'owner-panel') +
    (row.external_refs?.some(ref => !ref.proposal_id) ? panel('External references', references(row.external_refs.filter(ref => !ref.proposal_id)), 'owner-panel') : '') : '';
  const sightingWeeks = weekly(row.sightings.map(item => item.seen_at));
  const facts = table(['Fact', 'Value', 'Verification', 'Observed'], row.facts.map(item => [
    `<strong>${h(item.key)}</strong>`, factValue(item) + (item.claimed_value || item.verified_value ? `<div class="claim"><span>Claimed <b>${h(item.claimed_value || 'Unrecorded')}</b></span><span>Verified <b>${h(item.verified_value || 'Unrecorded')}</b></span></div>` + (item.verified_how ? '<small>' + h(item.verified_how) + '</small>' : '') : ''),
    chip(title(item.verification), '', item.verification), `<span class="mono">${h(date(item.observed_at))}</span>`,
  ]), 'Facts and verification');
  const header = `<section class="panel dossier-header"><nav class="crumbs" aria-label="Breadcrumb"><a href="/">Board</a><span aria-hidden="true">/</span><a href="/?kind=${slug(row.kind)}">${h(title(row.kind))}</a></nav><div class="dossier-title"><h1>${h(row.name)}</h1>${row.version ? '<span class="version">v' + h(row.version) + '</span>' : ''}</div><p class="lede">${h(row.summary)}</p><div class="chips">${entryChips(row)}${row.stale ? chip('Recheck due', '/?due=true', 'trial') : ''}</div><div class="stat-row"><div class="stat"><span>Ring</span><div>${ringChip(row.ring)}</div></div><div class="stat"><span>Heat</span><b class="mono-figure">${h(Number(row.heat || 0).toFixed(2))}</b></div><div class="stat"><span>Sightings, 12 weeks</span>${sightingWeeks.length ? sparkline(sightingWeeks, row.sightings.length + ' sightings, most recent on ' + date(row.sightings[0]?.seen_at)) : '<b>0</b>'}</div><div class="stat"><span>First seen</span><b class="date">${h(date(row.first_seen) || 'Unknown')}</b></div></div><div class="actions no-print"><button type="button" data-action="print">${icon('print')}Print dossier</button><a class="button" href="/e/${slug(row.slug)}.md" download>${icon('file')}Markdown</a><a class="button" href="/e/${slug(row.slug)}.json" download>${icon('file')}JSON</a></div><p class="print-only">Printed from Intel on ${h(date(new Date().toISOString()))}. Ring: ${h(ringName(row.ring))}.</p></section>`;
  const contradiction = row.contradictions.length ? `<p class="notice error">${icon('alert')}<span>Sources disagree on ${h([...new Set(row.contradictions.map(item => item.fact_key))].join(', '))}.</span></p>` : '';
  const main = `<div class="stack">${panel('How it works', '<div class="text-block">' + renderText(row.body_md) + '</div>')}${panel('Facts and verification', contradiction + facts)}${panel('Arena standings', row.standings.length ? '<div class="standings">' + join(row.standings.map(standingCard)) + '</div>' : empty('This entry is not ranked in any arena.'))}${panel('Sightings', timeline(row.sightings, item => `<div class="row-line">${sourceLink({ id: item.source_id, title: item.source_title })}<time class="end mono" datetime="${h(item.seen_at)}">${h(date(item.seen_at))}</time></div>${item.locator ? '<small>' + h(item.locator) + '</small>' : ''}<p>${h(item.paraphrase)}</p>`))}</div>`;
  const aside = `<div class="stack">${personalPanel}${panel('Related entries and releases', list([...row.related, ...row.releases], item => `<div class="row-line">${entryLink(item)}<small class="end">${h(title(item.relation) || (item.version ? 'v' + item.version : 'Release'))}</small></div>`))}${panel('Links', list(row.links, item => `<a class="print-url" href="${h(url(item.url))}" rel="noreferrer">${h(title(item.kind))} ${icon('external')}</a>`))}${panel('Status history', timeline(row.events.filter(item => !item.kind.startsWith('write_')), item => `<div class="row-line"><span>${h(title(item.kind))}</span><time class="end mono" datetime="${h(item.occurred_at)}">${h(date(item.occurred_at))}</time></div>`))}${ownerDetails}${ownerPanel}</div>`;
  return `<div class="stack dossier">${header}<div class="split">${main}${aside}</div></div>`;
});

function references(rows) {
  if (!rows.length) return '';
  return list(rows, ref => {
    const label = h(ref.system + ' ' + ref.external_id);
    const href = url(ref.url);
    return (href === '#' ? label : '<a href="' + h(href) + '" rel="noreferrer">' + label + '</a>') + (ref.state ? ' ' + chip(title(ref.state)) : '');
  });
}

register('arenas', async ({ signal }) => {
  const result = await api('arenas', { signal });
  const cards = join(result.items.map(row => {
    const leaders = Object.values(Object.groupBy(row.latest?.scores ?? [], score => score.entry_id)).sort((a, b) => a[0].rank - b[0].rank).slice(0, 3);
    return `<section class="panel arena-card"><p class="eyebrow">${h(title(row.lens))} lens</p><h2><a href="/arena/${slug(row.slug)}">${h(row.name)}</a></h2><p>${h(row.description)}</p>${leaders.length ? '<ol class="podium">' + join(leaders.map(scores => `<li><span class="rank-numeral">${h(scores[0].rank)}</span><a href="/e/${slug(scores[0].entry_slug)}">${h(scores[0].entry_name)}</a></li>`)) + '</ol>' : ''}<div class="chips">${chip(row.members.length + ' members')}${chip(row.criteria.length + ' criteria')}${row.latest ? chip('Ranked ' + date(row.latest.run_at)) : ''}</div><p><a class="button" href="/arena/${slug(row.slug)}">View leaderboard ${icon('arrow')}</a></p></section>`;
  }));
  return `<div class="stack">${heading('Arenas', 'Compare entries using a published set of criteria.')}${result.items.length ? '<div class="columns">' + cards + '</div>' : empty('No arenas are visible.')}</div>`;
});

const ranked = assessment => Object.values(Object.groupBy(assessment.scores, score => score.entry_id)).sort((a, b) => a[0].rank - b[0].rank);
function scoreCells(scores, criteria, best, max) {
  return criteria.map(name => {
    const item = scores.find(score => score.criterion === name);
    if (!item) return '<span class="muted">Unrated</span>';
    const top = Number(item.score) === best[name];
    return bar(item.score, max, top ? name + ': highest score' : name, { className: top ? 'best' : '' }) + (top ? '<span class="sr-only"> (highest)</span>' : '');
  });
}

function bumpChart(history) {
  const runs = history.filter(item => item.status === 'published').reverse();
  if (runs.length < 2) return '';
  const entries = new Map();
  runs.forEach((run, index) => ranked(run).forEach(scores => {
    const row = scores[0];
    if (!entries.has(row.entry_id)) entries.set(row.entry_id, { name: row.entry_name, slug: row.entry_slug, ranks: Array(runs.length).fill(null) });
    entries.get(row.entry_id).ranks[index] = row.rank;
  }));
  const deepest = Math.max(...[...entries.values()].flatMap(item => item.ranks.filter(Boolean)));
  const width = 640, left = 44, right = 170, top = 18, gap = 46;
  const height = top * 2 + (deepest - 1) * gap + 26;
  const x = index => left + index * (width - left - right) / (runs.length - 1);
  const y = rank => top + (rank - 1) * gap;
  const lines = [...entries.values()].sort((a, b) => (a.ranks.at(-1) ?? 99) - (b.ranks.at(-1) ?? 99)).map((item, order) => {
    const points = item.ranks.map((rank, index) => rank ? [x(index), y(rank), rank] : null).filter(Boolean);
    const last = points.at(-1);
    return `<g class="bump-line line-${order % 4}"><polyline points="${points.map(point => point.slice(0, 2).join(',')).join(' ')}"/>${join(points.map(point => `<circle cx="${point[0]}" cy="${point[1]}" r="5"/>`))}<text class="bump-label" x="${last[0] + 14}" y="${last[1] + 4}">${h(item.name)}</text></g>`;
  });
  const axis = join(Array.from({ length: deepest }, (_, index) => `<text class="bump-axis" x="${left - 16}" y="${y(index + 1) + 4}" text-anchor="end">#${index + 1}</text><line class="bump-grid" x1="${left}" x2="${width - right}" y1="${y(index + 1)}" y2="${y(index + 1)}"/>`));
  const dates = join(runs.map((run, index) => `<text class="bump-axis" x="${x(index)}" y="${height - 4}" text-anchor="middle">${h(date(run.run_at))}</text>`));
  const summary = [...entries.values()].map(item => item.name + ' from ' + (item.ranks.find(Boolean) ? '#' + item.ranks.find(Boolean) : 'unranked') + ' to ' + (item.ranks.at(-1) ? '#' + item.ranks.at(-1) : 'unranked')).join('; ');
  return `<figure class="bump"><div class="bump-scroll" tabindex="0" role="region" aria-label="Rank history chart, scrolls sideways on small screens"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${h('Rank history across ' + runs.length + ' published assessments: ' + summary + '.')}">${axis}${dates}${join(lines)}</svg></div><figcaption class="muted">Each line follows one entry across published assessments. Higher is better.</figcaption></figure>`;
}

function rankHistory(assessment, previous) {
  const criteria = [...new Set(assessment.scores.map(score => score.criterion))];
  const max = scoreMax(assessment.scores);
  const best = Object.fromEntries(criteria.map(name => [name, Math.max(...assessment.scores.filter(score => score.criterion === name).map(score => Number(score.score)))]));
  return table(['Rank', 'Entry', 'Change', ...criteria], ranked(assessment).map(scores => {
    const row = scores[0];
    const prior = previous?.scores.find(item => item.entry_id === row.entry_id)?.rank;
    return [`<span class="rank-numeral">${h(row.rank)}</span>`, entryLink({ slug: row.entry_slug, name: row.entry_name }), rankChange(prior ?? null, row.rank), ...scoreCells(scores, criteria, best, max)];
  }), 'Historical rankings', { className: 'rank-table' });
}

function leaderboard(assessment, previous) {
  if (!assessment) return empty('This arena has no published rankings.');
  const criteria = [...new Set(assessment.scores.map(score => score.criterion))];
  const max = scoreMax(assessment.scores);
  const best = Object.fromEntries(criteria.map(name => [name, Math.max(...assessment.scores.filter(score => score.criterion === name).map(score => Number(score.score)))]));
  return table(['<span class="sr-only">Compare</span>', 'Rank', 'Entry', 'Change', ...criteria], ranked(assessment).map(scores => {
    const row = scores[0];
    const prior = previous?.scores.find(item => item.entry_id === row.entry_id)?.rank;
    return [`<label class="compare-pick"><input type="checkbox" name="entries" value="${h(row.entry_slug)}"><span class="sr-only">Compare ${h(row.entry_name)}</span></label>`, `<span class="rank-numeral">${h(row.rank)}</span>`, `<strong>${entryLink({ slug: row.entry_slug, name: row.entry_name })}</strong>`, rankChange(prior ?? null, row.rank), ...scoreCells(scores, criteria, best, max)];
  }), 'Arena leaderboard', { className: 'rank-table leaderboard' });
}

register('arena', async ({ parts, signal }) => {
  const arena = await api('arenas/' + slug(parts[0]), { signal });
  const published = arena.history.filter(item => item.status === 'published');
  const past = published[1];
  const latest = arena.latest;
  const totalWeight = arena.criteria.reduce((sum, item) => sum + Number(item.weight || 0), 0) || 1;
  const meta = `<div class="chips">${chip(title(arena.lens) + ' lens')}${chip(arena.members.length + ' members')}${latest ? chip('Ranked ' + date(latest.run_at)) : ''}${latest?.stability != null ? chip('Stability ' + Number(latest.stability).toFixed(2)) : ''}</div>`;
  const board = panel('Leaderboard', `<form action="/compare" method="get" data-compare>${leaderboard(latest, past)}${latest ? `<div class="compare-bar"><button class="primary" type="submit">${icon('compare')}Compare selected entries</button><span class="muted">Select two to four entries.</span><p data-compare-status role="status"></p></div>` : ''}</form>${latest?.ranker_label ? '<p class="muted small-print">Ranked by ' + h(latest.ranker_label) + (latest.route_label ? ', ' + h(latest.route_label) : '') + '.</p>' : ''}`);
  const criteria = panel('Criteria', list(arena.criteria, item => `<strong>${h(item.name)}</strong>${bar(Math.round(Number(item.weight) / totalWeight * 100), 100, 'Share of the total weight', { className: 'alt', unit: '%' })}<small>${h(item.meaning)}</small>`, 'criteria-list'));
  const history = panel('Ranking history', '<div class="history-grid">' + bumpChart(arena.history) + list(arena.history, item => `<details class="history-run"><summary><span>${h(date(item.run_at))}</span>${chip(title(item.status), '', item.status === 'published' ? 'closed' : 'partial')}${item.route_label ? '<small>' + h(item.route_label) + '</small>' : ''}</summary>${item.summary ? '<p>' + h(item.summary) + '</p>' : ''}${item.ranker_label ? '<p class="muted">' + h(item.ranker_label) + '</p>' : ''}${rankHistory(item, arena.history.slice(arena.history.indexOf(item) + 1).find(previous => previous.status === 'published'))}${role.tier === 'owner' ? mutation('owner/assessments/' + item.id, 'PATCH', '<div class="form-grid"><label>Status<select name="status">' + options(['draft', 'published'], item.status) + '</select></label><label>Visibility<select name="visibility">' + options(['public', 'signed_in', 'owner'], item.visibility) + '</select></label></div>', 'Save publication') : ''}</details>`, 'history-list') + '</div>');
  return `<div class="stack">${heading(arena.name, arena.description, '<a href="/arenas">Arenas</a>')}${meta}<div class="split">${board}${criteria}</div>${history}</div>`;
});

register('compare', async ({ url: location, signal }) => {
  const data = await api('compare?' + location.searchParams, { signal });
  const names = data.entries.map(row => `<a href="/e/${slug(row.slug)}">${h(row.name)}</a>`);
  const cards = `<div class="compare-cards" style="--count:${data.entries.length}">${join(data.entries.map(row => `<section class="panel compare-card"><p class="eyebrow">${h(title(row.kind))}</p><h2><a href="/e/${slug(row.slug)}">${h(row.name)}</a></h2><div class="chips">${ringChip(row.ring)}${row.hosting ? chip(title(row.hosting)) : ''}${row.license_class ? chip(title(row.license_class)) : ''}</div><p class="muted">${h(row.summary)}</p></section>`))}</div>`;
  const allScores = data.entries.flatMap(row => row.standings.flatMap(standing => standing.scores));
  const max = scoreMax(allScores);
  const scoreRows = data.criteria.map(key => {
    const values = data.entries.map(row => row.standings.flatMap(standing => standing.scores.filter(item => item.criterion === key).map(item => ({ ...item, arena: standing.arena }))));
    const arenas = new Set(values.flat().map(value => value.arena));
    // A score is only "best" against peers ranked in the same arena.
    const best = Object.fromEntries([...arenas].map(arena => {
      const peers = values.flat().filter(value => value.arena === arena);
      return [arena, peers.length > 1 ? Math.max(...peers.map(value => Number(value.score))) : null];
    }));
    return [`<strong>${h(key)}</strong>`, ...values.map(items => items.length ? join(items.map(item => {
      const top = Number(item.score) === best[item.arena];
      return `<div class="score-cell">${bar(item.score, max, top ? 'Highest in ' + item.arena : '', { className: top ? 'best' : '' })}${top ? '<span class="best-mark">Best</span>' : '<span aria-hidden="true"></span>'}${arenas.size > 1 ? '<small>' + h(item.arena) + '</small>' : ''}</div>`;
    })) : '<span class="muted">Unrated</span>')];
  });
  const factRows = data.fact_keys.map(key => [`<strong>${h(key)}</strong>`, ...data.entries.map(row => join(row.facts.filter(item => item.key === key).map(item => '<div class="fact-cell">' + factValue(item) + ' ' + chip(title(item.verification), '', item.verification) + '</div>')) || '<span class="muted">Unrecorded</span>')]);
  const matrix = (first, rows, label) => table([first, ...names], rows, label, { className: 'matrix cols-' + data.entries.length, layout: 'scroll' });
  return `<div class="stack comparison">${heading('Compare entries', 'Review facts, assessments, and evidence side by side.')}${cards}${panel('Score matrix', scoreRows.length ? matrix('Criterion', scoreRows, 'Score matrix') : empty('None of these entries share a ranked criterion.'))}${panel('Facts matrix', factRows.length ? matrix('Fact', factRows, 'Facts matrix') : empty('No facts are recorded for these entries.'))}${panel('Evidence', `<div class="evidence-grid" style="--count:${data.entries.length}">` + join(data.entries.map(row => `<section><h3>${h(row.name)}</h3>${timeline(row.sightings, item => sourceLink({ id: item.source_id, title: item.source_title }) + '<p>' + h(item.paraphrase) + '</p>')}</section>`)) + '</div>')}</div>`;
});

const hitRate = row => row.hit_rate == null ? '<span class="muted">Hit rate unmeasured</span>' : `<span class="meter-label">Hit rate</span>${bar(Math.round(row.hit_rate * 100), 100, 'Share of entries that reached Trial or Adopted', { unit: '%' })}`;
const reach = state => chip(title(state || 'reached'), '', { reached: 'closed', partial: 'partial', unreached: 'watch', blocked: 'blocked' }[state || 'reached']);
register('sources', async ({ url: location, signal }) => {
  const result = await api('sources?' + location.searchParams, { signal });
  const kind = location.searchParams.get('kind');
  const kinds = Object.entries(result.kinds);
  const total = kinds.reduce((sum, [, count]) => sum + count, 0);
  const rows = result.items;
  return `<div class="stack">${heading('Sources', 'Follow the publications, projects, and series behind each sighting.')}<nav class="chips filter-bar" aria-label="Source kinds"><a class="chip" href="/sources"${kind ? '' : ' aria-current="true"'}>All sources <small>${total}</small></a>${join(kinds.map(([type, count]) => `<a class="chip" href="/sources?kind=${slug(type)}"${kind === type ? ' aria-current="true"' : ''}>${h(title(type))} <small>${count}</small></a>`))}</nav>${rows.length ? '<div class="columns">' + join(rows.map(row => `<section class="panel source-card"><p class="eyebrow">${h(title(row.kind))}${row.series ? ' / ' + h(row.series.label) : ''}</p><h2><a href="/source/${slug(row.id)}">${h(row.title)}</a></h2><p>${h(row.summary)}</p><div class="source-hit">${hitRate(row)}</div>${row.reliability_note ? '<p class="muted small-print">' + h(row.reliability_note) + '</p>' : ''}<div class="chips">${chip(title(row.kind), '/sources?kind=' + slug(row.kind))}${reach(row.reach_state)}${row.published_at ? chip(date(row.published_at)) : ''}</div></section>`)) + '</div>' : empty('No sources match this filter.')}${nextPage(result, '/sources', location.searchParams, 'More sources')}</div>`;
});

register('source', async ({ parts, signal }) => {
  const row = await api('sources/' + slug(parts[0]), { signal });
  const entries = [...new Map(row.sightings.map(sighting => [sighting.entry_id, {
    slug: sighting.entry_slug, name: sighting.entry_name, summary: sighting.entry_summary, ring: sighting.entry_ring,
  }])).values()].slice(0, 40);
  const details = panel('Source details', `<div class="chips">${chip(title(row.kind), '/sources?kind=' + slug(row.kind))}${reach(row.reach_state)}</div><dl class="facts-list">${row.channel_or_author ? '<div><dt>Author or channel</dt><dd>' + h(row.channel_or_author) + '</dd></div>' : ''}${row.published_at ? '<div><dt>Published</dt><dd>' + h(date(row.published_at)) + '</dd></div>' : ''}${row.series ? '<div><dt>Series</dt><dd>' + h(row.series.label) + (row.series.cadence ? ' <small>' + h(row.series.cadence) + '</small>' : '') + '</dd></div>' : ''}${row.reliability_note ? '<div><dt>Reliability</dt><dd>' + h(row.reliability_note) + '</dd></div>' : ''}</dl><div class="source-hit">${hitRate(row)}</div>${row.url ? `<p><a class="button print-url" rel="noreferrer" href="${h(url(row.url))}">Open original source ${icon('external')}</a></p>` : ''}${row.links?.length ? '<h3>Discovered links</h3>' + list(row.links, link => `<div class="row-line"><a href="${h(url(link.url))}" rel="noreferrer" class="print-url">${h(link.url)}</a><span class="end">${reach(link.reach_state)}</span></div>`) : ''}`);
  const mentioned = panel('Mentioned entries', list(entries, entry => `<div class="row-line">${entryLink(entry)}<span class="end">${ringChip(entry.ring)}</span></div><p class="muted">${h(entry.summary)}</p>`));
  return `<div class="stack">${heading(row.title, row.summary, '<a href="/sources">Sources</a>')}<div class="split">${mentioned}${details}</div></div>`;
});
