import { reject, safeURL } from './http';
import type { Row, Value } from './ports';
import { vocab } from './vocab';

type RuleName = keyof typeof vocab | 'text' | 'note' | 'report' | 'url' | 'slug' | 'date' | 'id' | 'fingerprint' | 'number' | 'integer' | 'json' | 'trick_list';
type RuleMap = Record<string, RuleName>;
type Schema = { fields: RuleMap; required: string[]; keys: string[] };
function schema(fields: RuleMap, required = '', keys = 'id'): Schema {
  return { fields, required: required.split(' ').filter(Boolean), keys: keys.split(' ') };
}
export const rules = {
  entries: schema({
    slug: 'slug', name: 'text', kind: 'kind', summary: 'note', body_md: 'report', hosting: 'hosting', license_class: 'license_class',
    modality: 'text', size_label: 'text', active_params: 'number', vendor: 'text', maturity: 'maturity', cost_class: 'cost_class',
    ring: 'ring', house_status: 'house_status', first_seen: 'date', last_checked: 'date', recheck_after: 'date', recheck_kind: 'recheck_kind',
    visibility: 'visibility', stage: 'stage', family: 'text', version: 'text', parent_id: 'id', canonical_url: 'url', memory_gb: 'number',
  }, 'slug name kind'),
  entry_facts: schema({ entry_id: 'id', key: 'text', value: 'note', unit: 'text', source_id: 'id', verification: 'verification', observed_at: 'date', visibility: 'visibility', claimed_value: 'text', verified_value: 'text', verified_how: 'note' }, 'entry_id key value'),
  entry_links: schema({ entry_id: 'id', kind: 'link_kind', url: 'url' }, 'entry_id kind url'),
  entry_fields_private: schema({ entry_id: 'id', field: 'slug', value: 'note' }, 'entry_id field value', 'entry_id field'),
  sources: schema({ title: 'text', url: 'url', channel_or_author: 'text', published_at: 'date', summary: 'note', reliability_note: 'note', visibility: 'visibility', series_id: 'id', duration_seconds: 'integer', language: 'text', extraction_method: 'text', reach_state: 'reach_state', public_stub: 'note', kind: 'source_kind' }, 'title kind'),
  source_series: schema({ label: 'text', cadence: 'text', reliability: 'number', visibility: 'visibility', shape: 'series_shape' }, 'label'),
  source_links: schema({ source_id: 'id', url: 'url', reach_state: 'reach_state' }, 'source_id url'),
  sightings: schema({ source_id: 'id', entry_id: 'id', seen_at: 'date', locator: 'text', paraphrase: 'note', stance: 'stance', visibility: 'visibility' }, 'source_id entry_id'),
  arenas: schema({ slug: 'slug', name: 'text', description: 'note', lens: 'lens', visibility: 'visibility' }, 'slug name'),
  arena_criteria: schema({ arena_id: 'id', name: 'text', meaning: 'note', weight: 'number' }, 'arena_id name weight'),
  arena_members: schema({ arena_id: 'id', entry_id: 'id' }, 'arena_id entry_id', 'arena_id entry_id'),
  assessments: schema({ arena_id: 'id', run_at: 'date', route_label: 'text', ranker_label: 'text', stability: 'number', summary: 'note', status: 'assessment_status', visibility: 'visibility' }, 'arena_id'),
  assessment_scores: schema({ assessment_id: 'id', entry_id: 'id', criterion_id: 'id', score: 'number', rank: 'integer', rationale: 'note' }, 'assessment_id entry_id criterion_id score rank', 'assessment_id entry_id criterion_id'),
  assessment_entry_evidence: schema({ assessment_id: 'id', entry_id: 'id' }, 'assessment_id entry_id', 'assessment_id entry_id'),
  assessment_source_evidence: schema({ assessment_id: 'id', source_id: 'id' }, 'assessment_id source_id', 'assessment_id source_id'),
  runs: schema({ number: 'integer', kind: 'run_kind', started_at: 'date', status: 'run_status', summary: 'note', notes: 'note', outbox_ref: 'text' }, 'kind'),
  run_reports: schema({ run_id: 'id', kind: 'slug', body: 'report', visibility: 'visibility', parts: 'integer' }, 'run_id kind'),
  needs: schema({ destination: 'text', title: 'text', source_ref: 'text', kind_of_find: 'text', status: 'text', priority_hint: 'text', last_confirmed: 'date' }, 'destination title'),
  entry_needs: schema({ entry_id: 'id', need_id: 'id' }, 'entry_id need_id', 'entry_id need_id'),
  leverage: schema({ entry_id: 'id', destination: 'text', need_id: 'id', note: 'note', effort: 'effort', risk: 'note', what_would_change_the_call: 'note' }, 'entry_id destination note effort'),
  proposals: schema({ entry_id: 'id', destination: 'text', disposition: 'proposal', effort: 'effort', risk: 'note', what_would_change_the_call: 'note' }, 'entry_id destination disposition'),
  external_refs: schema({ entry_id: 'id', proposal_id: 'id', system: 'text', external_id: 'text', url: 'url', state: 'text' }, 'system external_id'),
  dispositions: schema({ entry_id: 'id', disposition: 'disposition', reason: 'note', trigger_at: 'date', trigger_kind: 'text' }, 'entry_id disposition'),
  host_profiles: schema({ label: 'text', kind: 'text', memory_gb: 'number', accelerator_memory_gb: 'number', notes: 'note' }, 'label'),
  fit_assessments: schema({ entry_id: 'id', host_profile_id: 'id', tier: 'fit_tier', quant: 'text', weights_gb: 'number', kv_gb: 'number', context: 'integer', basis: 'basis', tokens_per_second: 'number', peak_memory_gb: 'number', engine: 'text', tricks: 'trick_list', job_it_would_do: 'note', replaces_entry: 'id', assessed_at: 'date' }, 'entry_id host_profile_id tier basis'),
  tricks: schema({ entry_id: 'id', trick_status: 'trick_status', engine: 'text', flag: 'text', claimed_gain: 'note', source_id: 'id', recipe: 'report' }, 'entry_id trick_status', 'entry_id'),
  measurements: schema({ entry_id: 'id', host_profile_id: 'id', metric: 'text', value: 'number', baseline_value: 'number', measured_at: 'date' }, 'entry_id host_profile_id metric value'),
  unlocks: schema({ technique_id: 'id', model_id: 'id' }, 'technique_id model_id', 'technique_id model_id'),
} satisfies Record<string, Schema>;
export type Table = keyof typeof rules;

export function record(input: unknown): Row {
  if (!input || typeof input !== 'object' || Array.isArray(input)) reject(422, 'Expected an object');
  return input as Row;
}
export function array(input: unknown, max = 50): unknown[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > max) reject(422, 'Invalid collection');
  return input;
}

export function value(rule: RuleName, input: unknown): Value {
  if (rule === 'trick_list') {
    if (!Array.isArray(input) || input.length > 32 || input.some(item => typeof item !== 'string' || !item.trim() || item.length > 240 || item.includes('\0'))) reject(422, 'Tricks must be a list of names');
    return JSON.stringify(input);
  }
  if (input === null) return null;
  if (rule === 'json') {
    const json = JSON.stringify(input);
    if (!json || json.length > 12_000) reject(422, 'Invalid structured value');
    return json;
  }
  if (Object.hasOwn(vocab, rule)) {
    if (!(vocab[rule as keyof typeof vocab] as unknown[]).includes(input)) reject(422, 'Invalid ' + rule);
  } else if (rule === 'number' || rule === 'integer') {
    if (typeof input !== 'number' || !Number.isFinite(input) || (rule === 'integer' && !Number.isSafeInteger(input))) reject(422, 'Invalid numeric value');
    return input;
  }
  const max = { report: 192_000, note: 8000, url: 2048, fingerprint: 128 }[rule as string] ?? 240;
  if (typeof input !== 'string' || input.length > max || input.includes('\0')) reject(422, 'Invalid text value');
  if (rule === 'url') return safeURL(input);
  if (rule === 'slug' && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input)) reject(422, 'Invalid slug');
  if (rule === 'fingerprint' && !/^[a-zA-Z0-9._:-]{1,128}$/.test(input)) reject(422, 'Invalid fingerprint');
  if (rule === 'id' && !/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(input)) reject(422, 'Invalid record ID');
  if (rule === 'date') {
    if (!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d))?$/.test(input) || !Number.isFinite(Date.parse(input))) reject(422, 'Invalid date');
    return new Date(input).toISOString();
  }
  return input;
}

export function validate(table: Table, input: Row, partial: boolean, extras: string[] = []) {
  const { fields, required } = rules[table] as Schema;
  const clean: Record<string, Value> = {};
  for (const [key, item] of Object.entries(input)) {
    if (extras.includes(key)) continue;
    if (!Object.hasOwn(fields, key)) reject(422, 'Unexpected field');
    const result = value(fields[key], item);
    if (required.includes(key) && (result === null || result === '')) reject(422, 'A required field is empty');
    clean[key] = result;
  }
  if (!partial && required.some(key => !Object.hasOwn(clean, key))) reject(422, 'A required field is missing');
  return clean;
}
