import Type from 'typebox';
import Value from 'typebox/value';
import schema from './financial-row-schema.json' with { type: 'json' };
import { filingNames, isFilingName, record, textFilingArgs, textFilingPayload, textFilingPolicy, toolRefusal, type Dict, type FilingName, type Refusal } from '@invinite-examples/research-data/text-filing-contract';
import { TextEvidence } from '@invinite-examples/research-data/text-filing-research';
import { connectMcp, mcpUrl, type TransportPolicy } from '@invinite-examples/research-data/transport';
import { budgetFetch, DataRefusal, ReadBudget, statusRefusal } from '@invinite-examples/research-data/budget';
export { DataRefusal, ReadBudget };
import { contentDigest, requireRights, validateVintage, type Rights, type Vintage } from './provenance.ts';

export const RESEARCH_TOOLS = [...filingNames, 'get_financials'] as const;
export type ResearchTool = FilingName | 'get_financials';

const rowSchema = Type.Unsafe(schema);
const ACCESSION = /^\d{10}-\d{2}-\d{6}$/u;
const CURRENCY = /^[A-Z]{3}$/u;
/** One or more ids of the metric catalog, comma-separated. */
const METRICS = /^[a-z][a-z0-9_]{1,99}(?:,[a-z][a-z0-9_]{1,99}){0,39}$/u;
const financialsUrl = new URL('/v1/financials/standardized/detailed', mcpUrl);
/** One detailed period carries the proof of every calculated value; only the projected row is passed on. */
const MAX_FINANCIAL_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

const date = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

/** A filing time as the Data API writes it: UTC, to the second or finer. */
const filingTime = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/u.test(value) && date(value.slice(0, 10)) && Number.isFinite(Date.parse(value));

// `as_of` is a New York calendar day at the server: an evening filing still belongs to it.
const newYorkDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

export function researchArgs(name: string, value: unknown): Dict {
  if (isFilingName(name)) return textFilingArgs(name, value);
  if (name !== 'get_financials') throw new DataRefusal('unsupported_tool');
  const args = record(value);
  if (!args || Object.keys(args).some(key => !['company', 'period', 'fiscal_year', 'fiscal_quarter', 'as_of', 'filing', 'cursor', 'limit', 'metrics'].includes(key)) || typeof args.company !== 'string' || !/^\d{10}$/u.test(args.company) || !['annual', 'quarterly'].includes(String(args.period)) || !Number.isSafeInteger(args.fiscal_year) || Number(args.fiscal_year) < 1900 || Number(args.fiscal_year) > 2200 || (args.period === 'quarterly' && (!Number.isSafeInteger(args.fiscal_quarter) || Number(args.fiscal_quarter) < 1 || Number(args.fiscal_quarter) > 4)) || (args.period === 'annual' && args.fiscal_quarter !== undefined) || (args.metrics !== undefined && (typeof args.metrics !== 'string' || !METRICS.test(args.metrics))) || (Boolean(args.as_of) === Boolean(args.filing)) || (args.as_of !== undefined && !date(args.as_of)) || (args.filing !== undefined && (typeof args.filing !== 'string' || !ACCESSION.test(args.filing))) || (args.limit !== undefined && (!Number.isSafeInteger(args.limit) || Number(args.limit) < 1 || Number(args.limit) > 4)) || (args.cursor !== undefined && (typeof args.cursor !== 'string' || !args.cursor.length || args.cursor.length > 1024 || /[\u0000-\u001f]/u.test(args.cursor)))) throw new DataRefusal('arguments_invalid');
  return { ...args, limit: args.limit ?? 4 };
}

/** Keeps only what the pinned row names; resolves local $defs refs and value-matched unions. */
export function projectSchema(value: unknown, definition: unknown, rootSchema: unknown = definition, depth = 0): unknown {
  if (depth > 64) throw new DataRefusal('financial_response_invalid');
  const contractShape = record(definition);
  if (!contractShape) return value;
  const defs = record(record(rootSchema)?.$defs) ?? {};
  if (typeof contractShape.$ref === 'string') {
    if (!contractShape.$ref.startsWith('#/$defs/')) throw new DataRefusal('financial_response_invalid');
    const targetName = contractShape.$ref.slice('#/$defs/'.length);
    if (!Object.hasOwn(defs, targetName)) throw new DataRefusal('financial_response_invalid');
    return projectSchema(value, defs[targetName], rootSchema, depth + 1);
  }
  const union = Array.isArray(contractShape.anyOf)
    ? contractShape.anyOf
    : Array.isArray(contractShape.oneOf)
      ? contractShape.oneOf
      : null;
  if (union) {
    if (value === null) {
      if (union.some(option => record(option)?.type === 'null')) return null;
      throw new DataRefusal('financial_response_invalid');
    }
    const matched = union.find(option => {
      const candidate = record(option);
      return candidate && candidate.type !== 'null' && Value.Check(Type.Unsafe({ $defs: defs, ...candidate }), value);
    });
    if (!matched) throw new DataRefusal('financial_response_invalid');
    return projectSchema(value, matched, rootSchema, depth + 1);
  }
  if (value === null) return null;
  if (Array.isArray(value)) return value.map(member => projectSchema(member, contractShape.items, rootSchema, depth + 1));
  const object = record(value);
  if (!object) return value;
  const properties = record(contractShape.properties);
  if (properties) {
    return Object.fromEntries(
      Object.entries(object)
        .filter(([key]) => Object.hasOwn(properties, key))
        .map(([key, child]) => [key, projectSchema(child, properties[key], rootSchema, depth + 1)]),
    );
  }
  if (contractShape.additionalProperties === true) return value;
  const members = record(contractShape.additionalProperties);
  return members
    ? Object.fromEntries(Object.entries(object).map(([key, child]) => [key, projectSchema(child, members, rootSchema, depth + 1)]))
    : {};
}

const invalid = () => new DataRefusal('financial_response_invalid');

/** One page of the REST answer, checked value by value. `complete` is false while periods or coverage are missing. */
export function financialPayload(body: unknown, args: Dict) {
  const page = record(body);
  const rows = page?.data;
  const next = page?.next_cursor;
  if (!page || !Array.isArray(rows) || rows.length > Number(args.limit) || typeof page.has_more !== 'boolean' || (next !== null && (typeof next !== 'string' || !next || next.length > 1024)) || page.has_more !== (next !== null)) throw invalid();
  const coverage = record(record(page.meta)?.coverage)?.state;
  const wanted = typeof args.metrics === 'string' ? args.metrics.split(',') : undefined;
  for (const raw of rows) {
    if (!Value.Check(rowSchema, raw)) throw invalid();
    const row = record(raw)!; const company = record(row.company)!; const source = record(row.source)!;
    if (company.cik !== args.company || row.period !== args.period || row.fiscal_year !== args.fiscal_year || row.fiscal_quarter !== (args.fiscal_quarter ?? 4) || !date(row.period_end) || row.period_start !== null && !date(row.period_start) || typeof row.period_start === 'string' && row.period_start > String(row.period_end) || !filingTime(source.filed_at) || !ACCESSION.test(String(source.accession)) || typeof args.as_of === 'string' && newYorkDay.format(new Date(source.filed_at)) > args.as_of || (row.currency !== null && (typeof row.currency !== 'string' || !CURRENCY.test(row.currency)))) throw new DataRefusal('financial_identity_or_period');
    for (const statement of Object.values(record(row.statements)!)) for (const [metric, rawFact] of Object.entries(record(record(statement)?.facts) ?? {})) {
      const fact = record(rawFact)!;
      const components = String(fact.fact_id).split('|');
      if (wanted && !wanted.includes(metric) || components.length !== 5 || Number(components[0]) !== Number(company.cik) || components[1] !== metric || components[2] !== row.period || Number(components[3]) !== row.fiscal_year || Number(components[4]) !== row.fiscal_quarter || !Number.isFinite(fact.value) || (fact.unit !== null && (typeof fact.unit !== 'string' || fact.unit.length > 80)) || (fact.currency !== null && (typeof fact.currency !== 'string' || !CURRENCY.test(fact.currency))) || (row.currency !== null && fact.currency !== null && fact.currency !== row.currency) || fact.accession !== null && !ACCESSION.test(String(fact.accession))) throw new DataRefusal('financial_fact_invalid');
    }
  }
  return { data: rows.map(raw => projectSchema(raw, schema, schema)), cursor: next as string | null, complete: !page.has_more && (coverage === undefined || coverage === 'complete') };
}

/** The operations behind the four research reads. */
const RESEARCH_OPERATIONS = ['getStandardizedFinancialsDetailed', 'searchFilings', 'listFilings', 'getFiling', 'listDocumentSections', 'getDocumentVersion'];
const REFUSALS = new Map(Object.entries({
  unauthorized: 'authentication', forbidden: 'entitlement', plan_required: 'entitlement',
  insufficient_credits: 'quota', free_ip_credits_exhausted: 'quota', rate_limited: 'rate_limit', free_ip_rate_limited: 'rate_limit',
  unknown_parameter: 'arguments_invalid', invalid_parameter: 'arguments_invalid', cursor_mismatch: 'arguments_invalid', restart_required: 'arguments_invalid',
  ambiguous_name: 'not_covered', not_found: 'not_covered', not_covered: 'not_covered', excluded: 'not_covered', result_too_large: 'response_size',
}));

/** Unknown codes stop; no refusal leads to another source. */
function codedRefusal(code: string, status: number | undefined): DataRefusal {
  const known = REFUSALS.get(code);
  if (known) return new DataRefusal(known);
  if (['unavailable', 'internal'].includes(code)) return statusRefusal(status ?? 503);
  return new DataRefusal('provider_refused');
}

/** Names a coded refusal of a filing tool. */
export function providerRefusal(result: unknown) {
  if (record(result)?.isError !== true) return;
  let refusal: Refusal;
  try { refusal = toolRefusal(result); } catch { throw new DataRefusal('provider_refused'); }
  if (refusal.operation !== undefined && !RESEARCH_OPERATIONS.includes(refusal.operation)) throw new DataRefusal('provider_refused');
  throw codedRefusal(refusal.code, refusal.status);
}

/** A refused REST read: its problem code decides, else its HTTP status. The provider's sentences are never kept. */
function problemRefusal(status: number, text: string): DataRefusal {
  let code: unknown;
  try { code = record(JSON.parse(text))?.code; } catch { /* not a problem body */ }
  return typeof code === 'string' ? codedRefusal(code, status) : statusRefusal(status);
}

const filingPolicy: TransportPolicy<FilingName> = { ...textFilingPolicy, payload: (name, result) => { providerRefusal(result); return textFilingPayload(name, result); } };

export async function connectResearch(apiKey: string, signal: AbortSignal, budget: ReadBudget, rights: Rights, fetcher = globalThis.fetch) {
  requireRights(rights, 'data-mcp', new Date().toISOString());
  if (!apiKey || /[\r\n]/u.test(apiKey)) throw new DataRefusal('authentication');
  const run = budget.signal(signal);
  const transport = await connectMcp(apiKey, run, filingPolicy, budgetFetch(budget, signal, url => url.href === mcpUrl, 512 * 1024, fetcher));
  const rest = budgetFetch(budget, signal, url => url.origin === financialsUrl.origin && url.pathname === financialsUrl.pathname, MAX_FINANCIAL_BYTES, fetcher, [400, 401, 402, 403, 404, 409, 429, 500, 502, 503, 504]);
  const evidence = new TextEvidence();

  async function filing(name: FilingName, args: unknown, validated: Dict, parent: AbortSignal) {
    const outcome = evidence.receive(name, validated, await transport.call(name, args, budget.signal(parent)));
    evidence.finishTurn();
    const observedAt = new Date().toISOString();
    // Only a passage is proof: lists, search hits and outlines are leads.
    const passage = name === 'read_filing' && Array.isArray(outcome.data) ? record(outcome.data[0]) : undefined;
    if (!passage) return { ...outcome, evidenceKind: 'discovery', observedAt, usage: budget.usage() };
    const archiveCik = /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/(\d{1,10})\//u.exec(String(passage.url))?.[1];
    if (!archiveCik) throw new DataRefusal('filing_issuer_invalid');
    return { ...outcome, evidenceKind: 'passage', issuerCik: archiveCik.padStart(10, '0'), accession: passage.accession, url: passage.url, fiscalPeriod: null, observedAt, contentHash: contentDigest(outcome.data), usage: budget.usage() };
  }

  async function financials(validated: Dict, parent: AbortSignal) {
    const url = new URL(financialsUrl);
    for (const [name, value] of Object.entries(validated)) if (value !== undefined) url.searchParams.set(name, String(value));
    const response = await rest(url, { headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' }, signal: AbortSignal.any([budget.signal(parent), AbortSignal.timeout(TIMEOUT_MS)]) });
    const text = await response.text();
    if (!response.ok) throw problemRefusal(response.status, text);
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw invalid(); }
    const payload = financialPayload(body, validated);
    const served = new Set(payload.data.flatMap(row => Object.values(record(record(row)!.statements)!).flatMap(statement => Object.keys(record(record(statement)!.facts)!))));
    const absentMetrics = typeof validated.metrics === 'string' ? validated.metrics.split(',').filter(metric => !served.has(metric)) : [];
    const observedAt = new Date().toISOString();
    // A named metric that did not come back is missing coverage, not a finding.
    return { status: !served.size && payload.complete ? 'not_covered' : !payload.complete || absentMetrics.length ? 'partial' : 'found', data: payload.data, cursor: payload.cursor, ...(absentMetrics.length ? { absentMetrics } : {}), formulaOperands: 'not_included', observedAt, contentHash: contentDigest(payload.data), evidenceKind: 'financial_data', requestedRendering: validated.filing ?? null, requestedAsOf: validated.as_of ?? null, basis: 'current-rules-current-split-basis; as_of is not historical dataset vintage', usage: budget.usage() };
  }

  return {
    close: transport.close,
    usage: () => budget.usage(),
    async call(name: ResearchTool, args: unknown, parent: AbortSignal) {
      requireRights(rights, 'data-mcp', new Date().toISOString());
      const validated = researchArgs(name, args);
      return isFilingName(name) ? filing(name, args, validated, parent) : financials(validated, parent);
    },
  };
}

export function financialVintage(payload: unknown, times: Omit<Vintage, 'contentHash'>, cutoff: string): Vintage {
  const vintage = { ...times, contentHash: contentDigest(payload) }; validateVintage(vintage, cutoff); return vintage;
}
