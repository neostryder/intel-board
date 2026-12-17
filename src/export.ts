import type { RequestScope } from './gate';
import { reject } from './http';
import type { Row, Storage } from './ports';
import { Reader, workflowTables } from './read';

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, ordered(child)]));
  return value;
}

export async function exportBoard(storage: Storage, tier: 'public' | 'owner'): Promise<Row> {
  const reader = new Reader(storage, { tier });
  const board = await reader.board();
  const result: Row = { version: 1, tier };
  for (const [key, rows] of Object.entries(board)) {
    result[key] = [...rows].sort((a, b) => String((a as Row).id ?? JSON.stringify(a)).localeCompare(String((b as Row).id ?? JSON.stringify(b))));
  }
  if (tier === 'public') result.reports = await reader.reports();
  if (tier === 'owner') result.workflow = Object.fromEntries(await Promise.all(workflowTables.map(async table => [table, await reader.workflow(table)])));
  return ordered(result) as Row;
}

export async function serviceExport(scope: RequestScope) {
  if (scope.principal.role !== 'exporter') reject(403, 'Export credentials required');
  const tier = scope.url.searchParams.get('tier') ?? 'owner';
  if (tier !== 'owner' && tier !== 'public') reject(422, 'Invalid export tier');
  return exportBoard(scope.ports.storage, tier);
}
