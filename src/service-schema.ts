import openapi from '../schema/openapi.json' with { type: 'json' };
import { reject } from './http';
import type { Row } from './ports';

type Schema = {
  $ref?: string; type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: boolean | Schema;
  enum?: unknown[]; const?: unknown; anyOf?: Schema[]; items?: Schema; maxItems?: number; minItems?: number;
  maxLength?: number; minLength?: number; pattern?: string; format?: string; minimum?: number; maximum?: number;
};
type Operation = { requestBody?: { content: Record<string, { schema: Schema }> } };
const paths = openapi.paths as Record<string, Record<string, Operation>>;
const definitions = openapi.components.schemas as Record<string, Schema>;
const schemaKeys = new Set(['$ref', 'type', 'properties', 'required', 'additionalProperties', 'enum', 'const', 'anyOf', 'items',
  'maxItems', 'minItems', 'maxLength', 'minLength', 'pattern', 'format', 'minimum', 'maximum', 'description', 'default']);

const typeOf = (value: unknown) => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;

function satisfies(input: unknown, schema: Schema, partial = false): boolean {
  if (Object.keys(schema).some(key => !schemaKeys.has(key))) return false;
  if (schema.$ref) return satisfies(input, definitions[schema.$ref.split('/').at(-1)!], partial);
  const type = typeOf(input);
  const allowed = schema.type === undefined ? null : [schema.type].flat();
  if (allowed && !allowed.includes(type) && !(allowed.includes('integer') && Number.isSafeInteger(input))) return false;
  if (schema.enum && !schema.enum.includes(input)) return false;
  if (Object.hasOwn(schema, 'const') && schema.const !== input) return false;
  if (schema.anyOf && !schema.anyOf.some(candidate => satisfies(input, candidate, partial))) return false;

  if (typeof input === 'string') {
    if (schema.minLength !== undefined && Array.from(input).length < schema.minLength) return false;
    if (schema.maxLength !== undefined && Array.from(input).length > schema.maxLength) return false;
    if (schema.pattern && !new RegExp(schema.pattern).test(input)) return false;
    if (schema.format === 'date' && (!/^\d{4}-\d\d-\d\d$/.test(input) || !Number.isFinite(Date.parse(input)))) return false;
    if (schema.format === 'date-time' && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(input) || !Number.isFinite(Date.parse(input)))) return false;
    if (schema.format === 'uri') {
      try { new URL(input); } catch { return false; }
    }
  }
  if (typeof input === 'number' && (!Number.isFinite(input) || input < (schema.minimum ?? -Infinity) || input > (schema.maximum ?? Infinity))) return false;
  if (Array.isArray(input)) {
    if (input.length < (schema.minItems ?? 0) || input.length > (schema.maxItems ?? Infinity)) return false;
    if (schema.items && !input.every(item => satisfies(item, schema.items!, partial))) return false;
  }
  if (type === 'object') {
    const row = input as Row;
    const properties = schema.properties ?? {};
    const additional = schema.additionalProperties;
    if (!partial && schema.required?.some(key => !Object.hasOwn(row, key))) return false;
    return Object.entries(row).every(([key, value]) => Object.hasOwn(properties, key)
      ? satisfies(value, properties[key], partial) : typeof additional === 'object' ? satisfies(value, additional, partial) : additional !== false);
  }
  return true;
}

export function validateServiceBody(resource: string, method: string, id: string | undefined, input: Row, upsert: boolean) {
  const path = '/api/v1/svc/' + resource;
  const operation = paths[path + (id ? '/{id}' : '')]?.[method.toLowerCase()] ?? (upsert ? paths[path]?.post : undefined);
  const schema = operation?.requestBody?.content['application/json']?.schema;
  if (!schema) reject(405, 'The service operation does not accept this method');
  if (!satisfies(input, schema, upsert || resource === 'batch')) reject(422, 'The body does not match the service schema');
}
