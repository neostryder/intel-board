import vocab from '../schema/vocab.json' with { type: 'json' };
import { setting } from './ports';
import type { Env } from './ports';
export { vocab };
export type Visibility = 'public' | 'signed_in' | 'owner';
export const quadrants: Record<string, string> = {
  model: 'Models', tool: 'Tools', service: 'Tools', repo: 'Tools', hardware: 'Tools',
  technique: 'Techniques', design_pattern: 'Techniques', paper: 'Techniques',
  concept: 'Concepts', price_change: 'Concepts', release: 'Concepts',
};

export function privateFieldConfig(env: Env) {
  const list = (name: string, fallback: string) => setting(env, name, fallback).split(',').map(field => field.trim()).filter(Boolean);
  const references = list('EXTERNAL_REFERENCE_KINDS', 'tracker-link');
  return {
    permitted: new Set([...list('PRIVATE_FIELDS', 'host-fit,leverage-note'), ...references]),
    chips: new Set(['host-fit', ...references]),
  };
}
