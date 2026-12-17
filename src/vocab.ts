import vocab from '../schema/vocab.json' with { type: 'json' };
export { vocab };
export type Visibility = 'public' | 'signed_in' | 'owner';
export const quadrants: Record<string, string> = {
  model: 'Models', tool: 'Tools', service: 'Tools', repo: 'Tools', hardware: 'Tools',
  technique: 'Techniques', design_pattern: 'Techniques', paper: 'Techniques',
  concept: 'Concepts', price_change: 'Concepts', release: 'Concepts',
};
