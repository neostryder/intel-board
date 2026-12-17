import { api, arenaLink, chip, date, empty, entryLink, h, heading, join, markdown, panel, register, registerRenderer, renderers, role, slug, sourceLink, table, url } from './core.js';
import { entryChips, title } from './board.js';

const list = (rows, render) => rows.length ? '<ul class="clean">' + join(rows.map(item => '<li>' + render(item) + '</li>')) + '</ul>' : empty('No records to show.');
const factValue = row => h(row.value) + (row.unit ? ' ' + h(row.unit) : '');
const triggerNames = ['status', 'ring', 'version', 'rank', 'new_source', 'recheck'];
export const options = (values, current) => join(values.map(value => `<option value="${h(value)}"${current === value ? ' selected' : ''}>${h(title(value))}</option>`));
const renderText = value => renderers.get('markdown')(value);
registerRenderer('markdown', markdown);

export function mutation(path, method, markup, action) {
  return `<form data-mutation="${h(path)}" data-method="${method}" class="stack">${markup}<div><button type="submit" class="primary">${h(action)}</button></div><p role="status" data-write-status></p></form>`;
}

register('e', async ({ parts, signal }) => {
  const id = parts[0];
  if (!id) return heading('Entry not found');
  const [row, personal] = await Promise.all([
    api('entries/' + slug(id), { signal }),
    role.tier === 'public' ? [] : Promise.all(['states', 'notes', 'watches'].map(key => api('me/' + key + '?limit=100', { signal }))),
  ]);
  const current = key => personal[key]?.items.find(item => item.entry_id === row.id);
  const triggers = current(2) ? JSON.parse(current(2).triggers) : [];
  const personalPanel = role.tier !== 'public' ? panel('Your record', `<div class="stack"><div class="chips">${join(['reviewed', 'implemented', 'rejected', 'superseded', 'clear'].map(state => `<button type="button" aria-pressed="${current(0)?.state === state}" data-state="${state}" data-entry="${h(row.id)}">${title(state)}</button>`))}</div>${mutation('me/watches/' + row.id, 'PUT', '<fieldset><legend>Watch triggers</legend><div class="chips">' + join(triggerNames.map(trigger => `<label><input type="checkbox" name="triggers" value="${trigger}"${triggers.includes(trigger) ? ' checked' : ''}> ${title(trigger)}</label>`)) + '</div></fieldset>', 'Save watch')}${mutation('me/notes/' + row.id, 'PUT', '<label class="field">Private note<textarea name="note" maxlength="8000">' + h(current(1)?.note) + '</textarea></label>', 'Save note')}</div>`) : '';
  const owner = role.tier === 'owner';
  const ownerPanel = owner ? panel('Owner controls', `<details><summary>Edit disposition and visibility</summary>${mutation('owner/entries/' + row.id, 'PATCH', '<div class="form-grid"><label>Ring<select name="ring">' + options(['adopt', 'trial', 'assess', 'watch', 'hold'], row.ring) + '</select></label><label>House status<select name="house_status">' + options(['new', 'reviewing', 'adopted', 'implemented', 'rejected', 'superseded', 'deferred'], row.house_status) + '</select></label><label>Visibility<select name="visibility">' + options(['public', 'signed_in', 'owner'], row.visibility) + '</select></label></div><label class="field">Summary<textarea name="summary">' + h(row.summary) + '</textarea></label><label class="field">How it works<textarea name="body_md">' + h(row.body_md) + '</textarea></label>', 'Save entry')}</details><details><summary>Private fields</summary>${list(row.private_fields, item => '<strong>' + h(item.field) + '</strong> ' + h(item.value))}${mutation('owner/private-fields/' + row.id, 'POST', '<label class="field">Configured field<input name="field" required></label><label class="field">Value<textarea name="value" required></textarea></label>', 'Save private field')}</details><details><summary>Route to a destination</summary>${mutation('owner/route', 'POST', '<input type="hidden" name="entry_id" value="' + h(row.id) + '"><label class="field">Destination<input name="destination" required></label><div class="form-grid"><label>Proposal<select name="disposition">' + options(['add_to_catalog', 'add_provider', 'install_skill', 'build_feature', 'upgrade', 'watch', 'other']) + '</select></label><label>Effort<select name="effort">' + options(['small', 'medium', 'large']) + '</select></label></div><label class="field">Risk<input name="risk"></label><label class="field">What would change the call?<textarea name="what_would_change_the_call"></textarea></label>', 'Route proposal')}</details><details><summary>Supersede or merge</summary>${mutation('owner/supersede/' + row.id, 'POST', '<label class="field">Newer entry ID<input name="newer" required></label><label class="field">Reason<textarea name="reason"></textarea></label><label><input type="checkbox" name="merge" value="true"> Merge duplicate and archive this record</label>', 'Save relationship')}</details>`) : '';
  const ownerDetails = owner ? panel('Serves needs', list(row.needs ?? [], need => '<strong>' + h(need.title) + '</strong> <small>' + h(need.destination) + '</small>') + list(row.leverage ?? [], item => h(item.destination) + ' - ' + h(item.note)) +
    '<details><summary>Record leverage</summary>' + mutation('owner/leverage', 'POST', '<input type="hidden" name="entry_id" value="' + h(row.id) + '"><label class="field">Destination<input name="destination" required></label><label class="field">Where it would help<textarea name="note" required></textarea></label><label class="field">Effort<select name="effort">' + options(['small', 'medium', 'large']) + '</select></label><label class="field">Risk<input name="risk"></label><label class="field">What would change the call?<input name="what_would_change_the_call"></label>', 'Save leverage') + '</details><details><summary>Link an open need</summary>' + mutation('owner/entry_needs', 'POST', '<input type="hidden" name="entry_id" value="' + h(row.id) + '"><label class="field">Need record ID<input name="need_id" required></label>', 'Link need') + '</details>') +
    panel('Disposition history', table(['Disposition', 'Reason', 'Decision date', 'Trigger date'], [...(row.dispositions ?? [])].reverse().map(item => [h(title(item.disposition)), h(item.reason), h(date(item.decided_at)), h(date(item.trigger_at))]))) +
    panel('Routed proposals', list(row.proposals ?? [], proposal => h(proposal.destination) + ' - ' + h(title(proposal.disposition)))) : '';
  return `<div class="stack"><section class="panel dossier-header"><a class="eyebrow" href="/">Entries</a><h1>${h(row.name)}</h1><p class="lede">${h(row.summary)}</p><div class="chips">${entryChips(row)}${row.stale ? chip('Recheck due', '/?due=true', 'trial') : ''}</div></section><div class="columns">${panel('How it works', '<div class="text-block">' + renderText(row.body_md) + '</div>')}${panel('Facts and verification', table(['Fact', 'Value', 'Verification', 'Observed'], row.facts.map(item => [
    h(item.key), factValue(item) + (item.claimed_value || item.verified_value ? '<div><small>Claimed: ' + h(item.claimed_value || 'Unrecorded') + ' | Verified: ' + h(item.verified_value || 'Unrecorded') + '</small></div><small>' + h(item.verified_how) + '</small>' : ''),
    chip(title(item.verification), '', item.verification), h(date(item.observed_at)),
  ]), 'Facts and verification') + (row.contradictions.length ? '<p class="error">Sources disagree on ' + h([...new Set(row.contradictions.map(item => item.fact_key))].join(', ')) + '.</p>' : ''))}${panel('Arena standings', list(row.standings, standing => `<details><summary>${h(standing.arena)}: #${h(standing.rank)} of ${h(standing.of)}</summary><p>${arenaLink({ slug: standing.slug, name: standing.arena })}</p>${table(['Criterion', 'Score', 'Why it ranks here'], standing.scores.map(item => [h(item.criterion), h(item.score), h(item.rationale)]))}</details>`))}${panel('Sightings', list(row.sightings, item => sourceLink({ id: item.source_id, title: item.source_title }) + ' <small>' + h(date(item.seen_at)) + ' - ' + h(item.locator) + '</small><p>' + h(item.paraphrase) + '</p>'))}${panel('Related entries and releases', list([...row.related, ...row.releases], item => entryLink(item) + ' <small>' + h(item.relation || item.version) + '</small>'))}${panel('Links', list(row.links, item => `<a href="${h(url(item.url))}" rel="noreferrer">${h(title(item.kind))}</a>`))}${panel('Status history', list(row.events.filter(item => !item.kind.startsWith('write_')), item => h(title(item.kind)) + ' <small>' + h(date(item.occurred_at)) + '</small>'))}${personalPanel}${ownerPanel}${ownerDetails}</div></div>`;
});

register('arenas', async ({ signal }) => {
  const result = await api('arenas', { signal });
  return heading('Arenas', 'Compare entries using a published set of criteria.') + '<div class="columns">' + join(result.items.map(row => panel(row.name,
    '<div class="chips">' + chip(title(row.lens)) + chip(row.members.length + ' members') + '</div><p>' + h(row.description) + '</p>' + arenaLink({ ...row, name: 'View leaderboard' }),
  ))) + '</div>' + (!result.items.length ? empty('No arenas are visible.') : '');
});

function rankHistory(assessment, previous) {
  const groups = Object.values(Object.groupBy(assessment.scores, score => score.entry_id));
  return table(['Rank', 'Entry', 'Previous rank', 'Scores'], groups.sort((a, b) => a[0].rank - b[0].rank).map(scores => {
    const row = scores[0];
    const prior = previous?.scores.find(item => item.entry_id === row.entry_id);
    return [h(row.rank), entryLink({ slug: row.entry_slug, name: row.entry_name }), prior ? h(prior.rank) : 'Unranked',
      join(scores.map(score => '<div>' + h(score.criterion) + ' <strong>' + h(score.score) + '</strong></div>'))];
  }), 'Historical rankings');
}

function leaderboard(assessment, previous) {
  if (!assessment) return empty('This arena has no published rankings.');
  const rows = Object.values(Object.groupBy(assessment.scores, score => score.entry_id)).sort((a, b) => a[0].rank - b[0].rank);
  return table(['Compare', 'Rank', 'Entry', 'Change', 'Criterion scores'], rows.map(scores => {
    const row = scores[0];
    const prior = previous?.scores.find(item => item.entry_id === row.entry_id)?.rank;
    const delta = prior == null ? 'New' : prior === row.rank ? 'Same' : (prior > row.rank ? 'Up ' : 'Down ') + Math.abs(prior - row.rank);
    return [`<input type="checkbox" name="entries" value="${h(row.entry_slug)}" aria-label="Compare ${h(row.entry_name)}">`, h(row.rank), entryLink({ slug: row.entry_slug, name: row.entry_name }), h(delta), join(scores.map(item => '<div>' + h(item.criterion) + ' <strong>' + h(item.score) + '</strong></div>'))];
  }), 'Arena leaderboard');
}
register('arena', async ({ parts, signal }) => {
  const arena = await api('arenas/' + slug(parts[0]), { signal });
  const past = arena.history.filter(item => item.status === 'published')[1];
  return heading(arena.name, arena.description) + `<div class="stack">${panel('Leaderboard', '<form action="/compare" method="get" data-compare>' + leaderboard(arena.latest, past) + (arena.latest ? '<p><button class="primary" type="submit">Compare selected entries</button></p><p data-compare-status role="status"></p>' : '') + '</form>')}<div class="columns">${panel('Criteria', table(['Criterion', 'Meaning', 'Weight'], arena.criteria.map(item => [h(item.name), h(item.meaning), h(item.weight)])))}${panel('Ranking history', list(arena.history, item => '<details><summary>' + h(date(item.run_at)) + ' - ' + h(title(item.status)) + '</summary><p>' + h(item.summary) + '</p><p>' + h(item.ranker_label) + '</p>' + rankHistory(item, arena.history.slice(arena.history.indexOf(item) + 1).find(previous => previous.status === 'published')) + (role.tier === 'owner' ? mutation('owner/assessments/' + item.id, 'PATCH', '<div class="form-grid"><label>Status<select name="status">' + options(['draft', 'published'], item.status) + '</select></label><label>Visibility<select name="visibility">' + options(['public', 'signed_in', 'owner'], item.visibility) + '</select></label></div>', 'Save publication') : '') + '</details>'))}</div></div>`;
});

register('compare', async ({ url: location, signal }) => {
  const data = await api('compare?' + location.searchParams, { signal });
  const columns = ['Criterion', ...data.entries.map(entryLink)];
  return heading('Compare entries', 'Review facts, assessments, and evidence side by side.') + '<div class="stack comparison">' + panel('Facts matrix',
    table(['Fact', ...columns.slice(1)], data.fact_keys.map(key => [h(key), ...data.entries.map(row => join(row.facts.filter(item => item.key === key).map(item => '<div>' + factValue(item) + ' ' + chip(title(item.verification), '', item.verification) + '</div>')) || empty('Unrecorded'))]), 'Facts matrix'),
  ) + panel('Score matrix', table(columns, data.criteria.map(key => [h(key), ...data.entries.map(row =>
    join(row.standings.flatMap(standing => standing.scores.filter(item => item.criterion === key).map(item => '<div><strong>' + h(item.score) + '</strong> <small>' + h(standing.arena) + '</small></div>'))) || empty('Unrated'),
  )]), 'Score matrix')) + panel('Evidence', '<div class="columns">' + join(data.entries.map(row => panel(row.name, list(row.sightings, item => sourceLink({ id: item.source_id, title: item.source_title }) + '<p>' + h(item.paraphrase) + '</p>')))) + '</div>') + '</div>';
});

register('sources', async ({ url: location, signal }) => {
  const result = await api('sources?' + location.searchParams, { signal });
  const kind = location.searchParams.get('kind');
  const kinds = [...new Set(result.items.map(item => item.kind))];
  return heading('Sources', 'Follow the publications, projects, and series behind each sighting.') + '<nav class="chips" aria-label="Source kinds">' + chip('All sources', '/sources') + join(kinds.map(type => chip(title(type), '/sources?kind=' + slug(type)))) + '</nav><div class="columns">' + join(result.items.filter(row => !kind || row.kind === kind).map(row => panel(row.title,
    '<div class="chips">' + chip(title(row.kind), '/sources?kind=' + slug(row.kind)) + '</div><p>' + h(row.summary) + '</p><p class="muted">' + h(row.reliability_note) + '</p><p>Hit rate ' + h(row.hit_rate == null ? 'Unmeasured' : Math.round(row.hit_rate * 100) + '%') + '</p>' + sourceLink({ ...row, title: 'View source' }),
  ))) + '</div>';
});

register('source', async ({ parts, signal }) => {
  const row = await api('sources/' + slug(parts[0]), { signal });
  const entries = await Promise.all([...new Set(row.sightings.map(sighting => sighting.entry_id))].slice(0, 40).map(id => api('entries/' + slug(id), { signal })));
  return heading(row.title, row.summary) + '<div class="columns">' + panel('Source details',
    '<div class="chips">' + chip(title(row.kind), '/sources?kind=' + slug(row.kind)) + chip(title(row.reach_state || 'reached')) + '</div><p>' + h(row.reliability_note) + '</p><p class="muted">' + h(row.channel_or_author) + ' ' + h(date(row.published_at)) + '</p><p>Hit rate ' + h(row.hit_rate == null ? 'Unmeasured' : Math.round(row.hit_rate * 100) + '%') + '</p>' + (row.series ? '<p>Series: ' + h(row.series.label) + '</p>' : '') + (row.links?.length ? '<h3>Discovered links</h3>' + list(row.links, link => '<a href="' + h(url(link.url)) + '" rel="noreferrer">' + h(link.url) + '</a> ' + chip(title(link.reach_state))) : '') + (row.url ? '<a rel="noreferrer" href="' + h(url(row.url)) + '">Open original source</a>' : ''),
  ) + panel('Mentioned entries', list(entries, entryLink)) + '</div>';
});
