/**
 * Pins one period of `GET /v1/financials/standardized/detailed` as `get_financials` checks and passes it on, from the
 * published OpenAPI file, no network:
 *   node scripts/generate-financial-contract.ts --api <data-api checkout> --commit <sha> [--check]
 */
import { isDeepStrictEqual } from 'node:util';
import { sourcesFromCli, writeOrCheck } from '@invinite-examples/research-data/contract-source';

type Schema = Record<string, unknown>;
const ROW = 'StandardizedDetailedPeriod';
const { sources, check } = sourcesFromCli({ openapi: 'openapi.json' });
const { schemas } = (sources.openapi as { components: { schemas: Record<string, Schema> } }).components;
const orNull = (...options: Schema[]): Schema => ({ anyOf: [...options, { type: 'null' }] });

const nonEmpty = { type: 'string', minLength: 1 };
/** Only the method of the published proof reaches the model; the rest of it is dropped. */
const shortFormula = { type: 'object', required: ['method'], properties: { method: nonEmpty } };
/** These leave the API with its next major version: never required, never passed on. */
const leaving = ['source_kind', 'proof_status', 'reason_codes'];

const target = (reference: unknown): string => String(reference).split('/').at(-1)!;
/** OpenAPI 3.0 to JSON Schema: local references, `nullable` as a union, no prose and no `format`. */
function project(source: Schema, own = false): Schema {
  if (typeof source.$ref === 'string') {
    const reference = { $ref: `#/$defs/${target(source.$ref)}` };
    return schemas[target(source.$ref)].nullable === true ? orNull(reference) : reference;
  }
  const known = ['type', 'enum', 'required', 'minimum', 'maximum', 'minItems', 'maxItems', 'items', 'properties', 'additionalProperties'];
  const ignored = ['nullable', 'format', 'title', 'description', 'example'];
  const unknown = Object.keys(source).filter(key => !known.includes(key) && !ignored.includes(key));
  if (unknown.length) throw new Error(`Unsupported schema keyword ${unknown.join(', ')}`);
  const schema = Object.fromEntries(known.filter(key => source[key] !== undefined).map(key => {
    const value = source[key];
    if (key === 'properties') return [key, Object.fromEntries(Object.entries(value as Record<string, Schema>).map(([name, child]) => [name, project(child)]))];
    return [key, ['items', 'additionalProperties'].includes(key) && typeof value === 'object' ? project(value as Schema) : value];
  }));
  // A definition's own null is stated where it is referenced.
  return source.nullable === true && !own ? orNull(schema) : schema;
}

function definition(name: string): Schema {
  const schema = project(schemas[name], true);
  if (name !== 'StandardizedDetailedFact') return schema;
  // The sum relation is left out too.
  const { calculation, formula, ...properties } = schema.properties as Record<string, Schema>;
  if (!calculation || !isDeepStrictEqual(formula, orNull({ $ref: '#/$defs/FormulaProof' }))) throw new Error('The published value has another formula or calculation');
  for (const member of leaving) delete properties[member];
  return { ...schema, required: (schema.required as string[]).filter(member => !leaving.includes(member)), properties: { ...properties, formula: orNull(shortFormula) } };
}
const references = (value: unknown): string[] => value === null || typeof value !== 'object' ? [] : Object.entries(value).flatMap(([key, child]) => key === '$ref' ? [target(child)] : references(child));

// Written in this order. A definition the published row gains or loses stops here, before it reaches the pin.
const names = ['CompanyRef', 'FilingSource', 'StandardizedDetailedFacts', 'StandardizedDetailedFact', 'FormulaSourceCell'];
const definitions = Object.fromEntries(names.map(name => [name, definition(name)]));
const row = definition(ROW);
const used = new Set(references({ definitions, row }));
const difference = [...used].filter(name => !names.includes(name)).concat(names.filter(name => !used.has(name)));
if (difference.length) throw new Error(`The row's definitions changed: ${difference.join(', ')}`);

const file = (name: string) => new URL(`../src/data/${name}`, import.meta.url);
writeOrCheck(file('financial-row-schema.json'), { $defs: definitions, ...row }, check);
