import Type from 'typebox';
import Value from 'typebox/value';
import { isDeepStrictEqual } from 'node:util';
import schema from './financial-row-schema.json' with { type: 'json' };
import filingContract from '@invinite-examples/research-data/filing-tool-contract' with { type: 'json' };
import { filingArgs, filingNames, filingPayload, isFilingName, record, type FilingName, type Dict } from '@invinite-examples/research-data/filing-contract';
import { ResearchEvidence } from '@invinite-examples/research-data/filing-research';
import { connectMcp, verifyCatalog, type TransportPolicy } from '@invinite-examples/research-data/transport';
import { budgetFetch, DataRefusal, ReadBudget, statusRefusal } from '@invinite-examples/research-data/budget';
export { DataRefusal, ReadBudget };
import { contentDigest, requireRights, validateVintage, type Rights, type Vintage } from './provenance.ts';
import { instant } from '../policy.ts';
export const RESEARCH_TOOLS = [...filingNames, 'get_financials'] as const;
export type ResearchTool = FilingName | 'get_financials';
const rowSchema = Type.Unsafe(schema);
const date = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const shapeOnly = (value: unknown): unknown => Array.isArray(value) ? value.map(shapeOnly) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'description').map(([key, child]) => [key, shapeOnly(child)])) : value;
export function researchArgs(name: string, value: unknown): Dict {
  if (isFilingName(name)) return filingArgs(name, value);
  if (name !== 'get_financials') throw new DataRefusal('unsupported_tool');
  const args = record(value);
  if (!args || Object.keys(args).some(key => !['company', 'period', 'fiscal_year', 'fiscal_quarter', 'as_of', 'filing', 'cursor', 'limit'].includes(key)) || typeof args.company !== 'string' || !/^\d{10}$/u.test(args.company) || !['annual', 'quarterly'].includes(String(args.period)) || !Number.isSafeInteger(args.fiscal_year) || Number(args.fiscal_year) < 1900 || Number(args.fiscal_year) > 2200 || (args.period === 'quarterly' && (!Number.isSafeInteger(args.fiscal_quarter) || Number(args.fiscal_quarter) < 1 || Number(args.fiscal_quarter) > 4)) || (args.period === 'annual' && args.fiscal_quarter !== undefined) || (Boolean(args.as_of) === Boolean(args.filing)) || (args.as_of !== undefined && !date(args.as_of)) || (args.filing !== undefined && (typeof args.filing !== 'string' || !/^\d{10}-\d{2}-\d{6}$/u.test(args.filing))) || (args.limit !== undefined && (!Number.isSafeInteger(args.limit) || Number(args.limit) < 1 || Number(args.limit) > 4)) || (args.cursor !== undefined && (typeof args.cursor !== 'string' || !args.cursor.length || args.cursor.length > 1024 || /[\u0000-\u001f]/u.test(args.cursor)))) throw new DataRefusal('arguments_invalid');
  return { ...args, limit: args.limit ?? 4, statement: 'all', basis: 'standardized', view: 'detailed', response_format: 'detailed', max_chars: 40000 };
}
export function verifyResearchCatalog(catalog: Parameters<typeof verifyCatalog>[0]) {
  verifyCatalog(catalog);
  const matches = catalog.filter(tool => tool.name === 'get_financials');
  if (matches.length !== 1 || matches[0].execution?.taskSupport === 'required') throw new DataRefusal('capability_unavailable');
  const tool = matches[0]; const input = record(tool.inputSchema); const properties = record(input?.properties);
  if (input?.type !== 'object' || !properties || !isDeepStrictEqual(shapeOnly(tool.outputSchema), filingContract[0].outputSchema) || !isDeepStrictEqual(shapeOnly(tool.annotations), filingContract[0].annotations)) throw new DataRefusal('capability_schema');
  for (const field of ['company', 'as_of', 'filing', 'cursor']) if (record(properties[field])?.type !== 'string') throw new DataRefusal('capability_schema');
  for (const [field, required] of [['period', ['annual', 'quarterly']], ['basis', ['standardized']], ['view', ['detailed']], ['response_format', ['detailed']]] as const) {
    const values = record(properties[field])?.enum;
    if (!Array.isArray(values) || required.some(member => !values.includes(member))) throw new DataRefusal('capability_schema');
  }
  for (const field of ['fiscal_year', 'fiscal_quarter', 'limit', 'max_chars']) if (!['integer', 'number'].includes(String(record(properties[field])?.type))) throw new DataRefusal('capability_schema');
}
/** Source-verified subset: standardized detailed annual/quarterly statements; no prices, forecasts or consensus tool. */
function projectSchema(value: unknown, definition: unknown): unknown {
  const contractShape = record(definition);
  if (value === null || !contractShape) return value;
  if (Array.isArray(contractShape.anyOf)) return projectSchema(value, contractShape.anyOf.find(option => record(option)?.type !== 'null'));
  if (Array.isArray(value)) return value.map(member => projectSchema(member, contractShape.items));
  const object = record(value);
  if (!object) return value;
  const properties = record(contractShape.properties);
  if (properties) return Object.fromEntries(Object.entries(object).filter(([key]) => Object.hasOwn(properties, key)).map(([key, child]) => [key, projectSchema(child, properties[key])]));
  const members = record(contractShape.additionalProperties);
  if (contractShape.additionalProperties === true) return value;
  return members ? Object.fromEntries(Object.entries(object).map(([key, child]) => [key, projectSchema(child, members)])) : {};
}
export function financialPayload(result: unknown, args: Dict) {
  const envelope = record(result);
  if (envelope?.isError === true) throw new DataRefusal('provider_refused');
  const payload = record(envelope?.structuredContent);
  if (!payload || envelope?.isError !== undefined && envelope.isError !== false || !isDeepStrictEqual(payload.operations, ['getStandardizedFinancialsDetailed']) || !Array.isArray(payload.data) || payload.data.length > Number(args.limit) || typeof payload.has_more !== 'boolean' || (payload.has_more && (typeof payload.next_cursor !== 'string' || !payload.next_cursor)) || (payload.next_cursor !== null && payload.next_cursor !== undefined && (typeof payload.next_cursor !== 'string' || payload.next_cursor.length > 1024))) throw new DataRefusal('financial_response_invalid');
  for (const raw of payload.data) {
    if (!Value.Check(rowSchema, raw)) throw new DataRefusal('financial_response_invalid');
    const row = record(raw)!; const company = record(row.company)!; const source = record(row.source)!;
    if (company.cik !== args.company || row.period !== args.period || row.fiscal_year !== args.fiscal_year || row.fiscal_quarter !== (args.fiscal_quarter ?? 4) || !date(row.period_end) || row.period_start !== null && !date(row.period_start) || typeof row.period_start === 'string' && row.period_start > String(row.period_end) || !instant(source.filed_at) || !/^\d{10}-\d{2}-\d{6}$/u.test(String(source.accession)) || typeof args.as_of === 'string' && String(source.filed_at).slice(0, 10) > args.as_of) throw new DataRefusal('financial_identity_or_period');
    for (const statement of Object.values(record(row.statements)!)) for (const [metric, rawFact] of Object.entries(record(record(statement)?.facts) ?? {})) {
      const fact = record(rawFact)!;
      const components = String(fact.fact_id).split('|');
      if (components.length !== 5 || Number(components[0]) !== Number(company.cik) || components[1] !== metric || components[2] !== row.period || Number(components[3]) !== row.fiscal_year || Number(components[4]) !== row.fiscal_quarter || !Number.isFinite(fact.value) || (fact.unit !== null && (typeof fact.unit !== 'string' || fact.unit.length > 80)) || fact.accession !== null && !/^\d{10}-\d{2}-\d{6}$/u.test(String(fact.accession))) throw new DataRefusal('financial_fact_invalid');
    }
  }
  return { ...payload, data: payload.data.map(raw => projectSchema(raw, schema)) };
}
export function providerRefusal(result: unknown) {
  const envelope = record(result);
  if (envelope?.isError !== true) return;
  const first = Array.isArray(envelope.content) ? record(envelope.content[0]) : undefined;
  const match = first?.type === 'text' && typeof first.text === 'string' ? /^Error (\d{3})(?: \([\w-]+\))? from (?:getStandardizedFinancialsDetailed|searchFilings|listFilings|getFiling|getDocumentVersion):/u.exec(first.text) : null;
  if (match) throw statusRefusal(Number(match[1]));
  throw new DataRefusal('provider_refused');
}
export const researchPolicy: TransportPolicy<ResearchTool> = { outputSchemas: filingContract.map(tool => tool.outputSchema), verify: verifyResearchCatalog, args: researchArgs, payload: (name, result, args) => { providerRefusal(result); return isFilingName(name) ? filingPayload(name, result, args) : financialPayload(result, args); } };
export async function connectResearch(apiKey: string, signal: AbortSignal, budget: ReadBudget, rights: Rights, fetcher = globalThis.fetch) {
  requireRights(rights, 'data-mcp', new Date().toISOString());
  if (!apiKey || /[\r\n]/u.test(apiKey)) throw new DataRefusal('authentication');
  const transport = await connectMcp(apiKey, budget.signal(signal), researchPolicy, budgetFetch(budget, signal, url => url.href === 'https://api.data.invinite.com/mcp', 512 * 1024, fetcher));
  const evidence = new ResearchEvidence();
  return {
    close: transport.close,
    usage: () => budget.usage(),
    async call(name: ResearchTool, args: unknown, parent: AbortSignal) {
      requireRights(rights, 'data-mcp', new Date().toISOString());
      const validated = researchArgs(name, args);
      const result = await transport.call(name, args, budget.signal(parent));
      if (isFilingName(name)) {
        const outcome = evidence.receive(name, validated, result);
        const observedAt = new Date().toISOString();
        if (name !== 'read_filing') return { ...outcome, evidenceKind: 'discovery', observedAt, usage: budget.usage() };
        const payload = filingPayload(name, result, validated); const document = record(payload.data)!; const version = record(document.version)!; const source = record(document.source)!;
        const archiveCik = /^https:\/\/(?:www\.)?sec\.gov\/Archives\/edgar\/data\/(\d{1,10})\//u.exec(String(source.url))?.[1];
        if (!archiveCik) throw new DataRefusal('filing_issuer_invalid');
        return { ...outcome, evidenceKind: 'passage', issuerCik: archiveCik.padStart(10, '0'), versionId: version.id, accession: version.accession, url: source.url, fiscalPeriod: null, versionCreatedAt: instant(version.created_at) ? version.created_at : null, sourceSha256: typeof version.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(version.sha256) ? version.sha256 : null, observedAt, contentHash: contentDigest(outcome.data), usage: budget.usage() };
      }
      const payload = financialPayload(result, validated);
      const observedAt = new Date().toISOString();
      return { status: payload.has_more || payload.next_cursor ? 'partial' : payload.data.length ? 'found' : 'not_covered', data: payload.data, cursor: payload.next_cursor ?? null, observedAt, contentHash: contentDigest(payload.data), evidenceKind: 'financial_data', requestedRendering: validated.filing ?? null, requestedAsOf: validated.as_of ?? null, basis: 'current-rules-current-split-basis; as_of is not historical dataset vintage', usage: budget.usage() };
    },
  };
}
export function financialVintage(payload: unknown, times: Omit<Vintage, 'contentHash'>, cutoff: string): Vintage {
  const vintage = { ...times, contentHash: contentDigest(payload) }; validateVintage(vintage, cutoff); return vintage;
}
