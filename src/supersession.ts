import { q } from './ports';
import type { Row } from './ports';
import type { Writer } from './write';

function parseVersion(value: unknown) {
  const match = typeof value === 'string' ? /^v?(\d+(?:\.\d+)*)(?:-?([a-z][0-9a-z.-]*|\d[0-9a-z.-]*))?(?:\+[0-9a-z.-]+)?$/i.exec(value.trim()) : null;
  if (!match) return null;
  return { numbers: match[1].split('.').map(BigInt), prerelease: (match[2] ?? '').toLowerCase().match(/\d+|[a-z]+/g) ?? [] };
}

export function newerVersion(next: unknown, prior: unknown) {
  const a = parseVersion(next);
  const b = parseVersion(prior);
  if (!a || !b) return false;
  for (let index = 0; index < Math.max(a.numbers.length, b.numbers.length); index++) {
    const left = a.numbers[index] ?? 0n;
    const right = b.numbers[index] ?? 0n;
    if (left !== right) return left > right;
  }
  if (!a.prerelease.length || !b.prerelease.length) return Boolean(!a.prerelease.length && b.prerelease.length);
  for (let index = 0; index < Math.min(a.prerelease.length, b.prerelease.length); index++) {
    const left = a.prerelease[index];
    const right = b.prerelease[index];
    if (left === right) continue;
    const leftNumber = /^\d+$/.test(left);
    const rightNumber = /^\d+$/.test(right);
    if (leftNumber && rightNumber) {
      if (BigInt(left) !== BigInt(right)) return BigInt(left) > BigInt(right);
    } else if (leftNumber !== rightNumber) return !leftNumber;
    else return left > right;
  }
  return a.prerelease.length > b.prerelease.length;
}

export function mergeLinks(writer: Writer, older: Row, newer: Row) {
  const from = String(older.id);
  const to = String(newer.id);
  const tiers = ['public', 'signed_in', 'owner'];
  const oldTier = older.stage === 'tracked' ? tiers.indexOf(String(older.visibility)) : 2;
  const newTier = newer.stage === 'tracked' ? tiers.indexOf(String(newer.visibility)) : 2;
  const tier = Math.max(oldTier, newTier);
  const narrow = "CASE WHEN visibility = 'owner' OR ? = 2 THEN 'owner' WHEN visibility = 'signed_in' OR ? = 1 THEN 'signed_in' ELSE 'public' END";

  if (newTier >= oldTier) {
    writer.add(q('INSERT OR IGNORE INTO entry_tags (entry_id, tag) SELECT ?, tag FROM entry_tags WHERE entry_id = ?', to, from));
    writer.add(q('UPDATE entry_links SET entry_id = ? WHERE entry_id = ?', to, from));
    writer.add(q('INSERT OR IGNORE INTO arena_members (arena_id, entry_id) SELECT arena_id, ? FROM arena_members WHERE entry_id = ?', to, from));
  }
  for (const table of ['entry_facts', 'sightings']) writer.add(q('UPDATE ' + table + ' SET entry_id = ?, visibility = ' + narrow + ' WHERE entry_id = ?', to, tier, tier, from));
  for (const [table, key] of [['user_states', 'user_id'], ['user_notes', 'user_id'], ['watches', 'user_id'], ['entry_fields_private', 'field'], ['entry_needs', 'need_id'], ['proposals', 'destination']]) {
    writer.add(q('UPDATE ' + table + ' AS original SET entry_id = ? WHERE entry_id = ? AND NOT EXISTS (SELECT 1 FROM ' + table + ' AS kept WHERE kept.entry_id = ? AND kept.' + key + ' = original.' + key + ')', to, from, to));
  }
  writer.add(q(`UPDATE run_entries AS original SET entry_id = ? WHERE entry_id = ? AND run_id IN (SELECT id FROM runs WHERE status <> 'closed')
    AND NOT EXISTS (SELECT 1 FROM run_entries AS kept WHERE kept.entry_id = ? AND kept.run_id = original.run_id)`, to, from, to));
  writer.add(q('UPDATE external_refs SET entry_id = ? WHERE entry_id = ?', to, from));
  writer.add(q('UPDATE leverage SET entry_id = ? WHERE entry_id = ?', to, from));
  writer.add(q('UPDATE seen SET entry_id = ? WHERE entry_id = ?', to, from));
  if (newer.kind !== 'release') writer.add(q('UPDATE entries SET parent_id = ?, visibility = ' + narrow + " WHERE parent_id = ? AND kind = 'release'", to, tier, tier, from));
  if (newer.kind === 'model') {
    writer.add(q('UPDATE fit_assessments SET entry_id = ? WHERE entry_id = ? AND replaces_entry IS NOT ?', to, from, to));
    writer.add(q('UPDATE fit_assessments SET replaces_entry = ? WHERE replaces_entry = ? AND entry_id <> ?', to, from, to));
    writer.add(q('UPDATE OR IGNORE unlocks SET model_id = ? WHERE model_id = ?', to, from));
  }
  if (['technique', 'design_pattern'].includes(String(newer.kind))) {
    writer.add(q('UPDATE OR IGNORE tricks SET entry_id = ? WHERE entry_id = ?', to, from));
    writer.add(q('UPDATE measurements SET entry_id = ? WHERE entry_id = ?', to, from));
    writer.add(q('UPDATE OR IGNORE unlocks SET technique_id = ? WHERE technique_id = ?', to, from));
  }
}
