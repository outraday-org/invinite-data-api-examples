import Type from 'typebox';
import Value from 'typebox/value';
import { isDeepStrictEqual } from 'node:util';
import schema from './financial-row-schema.json' with { type: 'json' };
import financialContract from './financial-tool-contract.json' with { type: 'json' };
import filingContract from '@invinite-examples/research-data/filing-tool-contract' with { type: 'json' };
import { filingArgs, filingNames, filingPayload, isFilingName, listPage, record, toolEnvelope, type FilingName, type Dict } from '@invinite-examples/research-data/filing-contract';
import { ResearchEvidence } from '@invinite-examples/research-data/filing-research';
import { connectMcp, mcpUrl, schemaShape, verifyCatalog, type TransportPolicy } from '@invinite-examples/research-data/transport';
import { budgetFetch, DataRefusal, ReadBudget, statusRefusal } from '@invinite-examples/research-data/budget';
export { DataRefusal, ReadBudget };
import { contentDigest, requireRights, validateVintage, type Rights, type Vintage } from './provenance.ts';
import { instant } from '../policy.ts';

export const RESEARCH_TOOLS = [...filingNames, 'get_financials'] as const;
export type ResearchTool = FilingName | 'get_financials';

const rowSchema = Type.Unsafe(schema);
const financialOutput = Type.Unsafe(financialContract.outputSchema);
const ACCESSION = /^\d{10}-\d{2}-\d{6}$/u;
const CURRENCY = /^[A-Z]{3}$/u;
/** One or more ids of the metric catalog, comma-separated. */
const METRICS = /^[a-z][a-z0-9_]{1,99}(?:,[a-z][a-z0-9_]{1,99}){0,39}$/u;
/** Pages of one answer read in a row; each is a billed read. */
const MAX_PAGES = 5;

const date = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

/** A filing time as the Data API writes it: UTC, to the second or finer. */
const filingTime = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/u.test(value) && date(value.slice(0, 10)) && Number.isFinite(Date.parse(value));

// `as_of` is a New York calendar day at the server: an evening filing still belongs to it.
const newYorkDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

export function researchArgs(name: string, value: unknown): Dict {
  if (isFilingName(name)) return filingArgs(name, value);
  if (name !== 'get_financials') throw new DataRefusal('unsupported_tool');
  const args = record(value);
  if (!args || Object.keys(args).some(key => !['company', 'period', 'fiscal_year', 'fiscal_quarter', 'as_of', 'filing', 'cursor', 'limit', 'metrics'].includes(key)) || typeof args.company !== 'string' || !/^\d{10}$/u.test(args.company) || !['annual', 'quarterly'].includes(String(args.period)) || !Number.isSafeInteger(args.fiscal_year) || Number(args.fiscal_year) < 1900 || Number(args.fiscal_year) > 2200 || (args.period === 'quarterly' && (!Number.isSafeInteger(args.fiscal_quarter) || Number(args.fiscal_quarter) < 1 || Number(args.fiscal_quarter) > 4)) || (args.period === 'annual' && args.fiscal_quarter !== undefined) || (args.metrics !== undefined && (typeof args.metrics !== 'string' || !METRICS.test(args.metrics))) || (Boolean(args.as_of) === Boolean(args.filing)) || (args.as_of !== undefined && !date(args.as_of)) || (args.filing !== undefined && (typeof args.filing !== 'string' || !ACCESSION.test(args.filing))) || (args.limit !== undefined && (!Number.isSafeInteger(args.limit) || Number(args.limit) < 1 || Number(args.limit) > 4)) || (args.cursor !== undefined && (typeof args.cursor !== 'string' || !args.cursor.length || args.cursor.length > 1024 || /[\u0000-\u001f]/u.test(args.cursor)))) throw new DataRefusal('arguments_invalid');
  return { ...args, limit: args.limit ?? 4, statement: 'all', basis: 'standardized', view: 'detailed', response_format: 'detailed' };
}

/** The arguments of one page: `piece_from` continues an answer and never comes from a caller. */
function pageArgs(name: string, value: unknown): Dict {
  const { piece_from: from, ...args } = record(value) ?? {};
  if (from === undefined) return researchArgs(name, value);
  if (name !== 'get_financials' || !Number.isSafeInteger(from) || Number(from) < 1) throw new DataRefusal('arguments_invalid');
  return { ...researchArgs(name, args), piece_from: from };
}

export function verifyResearchCatalog(catalog: Parameters<typeof verifyCatalog>[0]) {
  verifyCatalog(catalog);
  const matches = catalog.filter(tool => tool.name === 'get_financials');
  if (matches.length !== 1 || matches[0].execution?.taskSupport === 'required') throw new DataRefusal('capability_unavailable');
  const { name, inputSchema, outputSchema, annotations } = matches[0];
  if (!isDeepStrictEqual(schemaShape({ name, inputSchema, outputSchema, annotations }), financialContract)) throw new DataRefusal('capability_schema');
}

/** Source-verified subset: standardized detailed annual/quarterly statements; resolves local $defs refs and value-matched unions. */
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

const SHARED = ['unit', 'currency', 'unit_kind'];
const BY_QUALITY = ['source_kind', 'proof_status', 'reason_codes'];
/** Absent means null for these: the answer says so in `left_out.members`. */
const NULLABLE = ['scale', 'source_cell', 'formula', 'html_tag_id', 'parent_id', 'value_as_reported', 'split_factor'];
const invalid = () => new DataRefusal('financial_response_invalid');

/** Writes every member of a value out again. A member that neither the value nor a default states is refused, never guessed. */
function resolveFact(raw: unknown, defaults: Dict, byQuality: Dict, statement: Dict): Dict {
  const cell = record(raw);
  if (!cell || !Object.hasOwn(cell, 'value') || !Object.hasOwn(cell, 'quality')) throw new DataRefusal('financial_fact_invalid');
  const key = cell.quality === null ? 'null' : String(cell.quality);
  const quality = Object.hasOwn(byQuality, key) ? record(byQuality[key]) : undefined;
  if (!quality) throw new DataRefusal('financial_fact_invalid');
  const fact: Dict = { ...cell };
  for (const [members, source] of [[SHARED, defaults], [BY_QUALITY, quality], [['accession'], statement]] as const) for (const member of members) {
    if (Object.hasOwn(cell, member)) continue;
    if (!Object.hasOwn(source, member)) throw new DataRefusal('financial_fact_invalid');
    fact[member] = source[member];
  }
  for (const member of NULLABLE) fact[member] ??= null;
  return fact;
}

function resolveRow(raw: unknown, leftOut: Dict): unknown {
  const { defaults: stated, ...row } = record(raw) ?? {};
  const defaults = record(stated); const byQuality = record(defaults?.by_quality); const statements = record(row.statements);
  if (!defaults || !byQuality || !statements || typeof leftOut.members !== 'string' || row.cut_members !== undefined) throw invalid();
  return { ...row, statements: Object.fromEntries(Object.entries(statements).map(([name, value]) => {
    const statement = record(value); const facts = record(statement?.facts);
    if (!statement || !facts) throw invalid();
    const resolved = Object.entries(facts).map(([metric, cell]) => [metric, resolveFact(cell, defaults, byQuality, statement)] as const);
    // A short formula without the note where its operands are would pass for the whole proof.
    if (resolved.some(([, fact]) => fact.formula !== null) && typeof leftOut.formula !== 'string') throw invalid();
    return [name, { facts: Object.fromEntries(resolved) }];
  })) };
}

type Pieces = { from: number; to: number; of: number };
/** Which statement lines of the answer this page holds; `next` is where the next page starts. */
function piecesOf(success: Dict, from: number): { pieces?: Pieces; next?: number } {
  const stated = record(success.pieces);
  if (success.pieces === undefined && from === 0) return {};
  const pieces = { from: Number(stated?.from), to: Number(stated?.to), of: Number(stated?.of) };
  if (!Object.values(pieces).every(Number.isSafeInteger) || pieces.from !== from || pieces.to <= from || pieces.to > pieces.of) throw invalid();
  if (pieces.to === pieces.of) return { pieces };
  const retry = record(record(success.truncation)?.retry);
  if (success.state !== 'partial' || success.has_more !== true || success.next_cursor !== null || retry?.tool !== 'get_financials' || record(retry.arguments)?.piece_from !== pieces.to) throw invalid();
  return { pieces, next: pieces.to };
}

function financialPage(result: unknown, args: Dict) {
  try {
    const { success } = toolEnvelope(result);
    if (!success || !Value.Check(financialOutput, success) || !isDeepStrictEqual(success.operations, ['getStandardizedFinancialsDetailed'])) throw invalid();
    const { pieces, next } = piecesOf(success, Number(args.piece_from ?? 0)); const limit = Number(args.limit);
    if (next !== undefined && (!Array.isArray(success.data) || !success.data.length || success.data.length > limit)) throw invalid();
    const list = next === undefined ? listPage(success, limit) : { rows: success.data as unknown[], complete: false, cursor: null };
    if (list.cursor && list.cursor.length > 1024) throw invalid();
    return { ...list, rows: list.rows.map(raw => resolveRow(raw, record(success.left_out) ?? {})), pieces, next };
  } catch (error) { throw error instanceof DataRefusal ? error : invalid(); }
}

/** One page, checked value by value. `complete` is false while lines or periods are missing. */
export function financialPayload(result: unknown, args: Dict) {
  const page = financialPage(result, args);
  const wanted = typeof args.metrics === 'string' ? args.metrics.split(',') : undefined;
  for (const raw of page.rows) {
    if (!Value.Check(rowSchema, raw)) throw invalid();
    const row = record(raw)!; const company = record(row.company)!; const source = record(row.source)!;
    if (company.cik !== args.company || row.period !== args.period || row.fiscal_year !== args.fiscal_year || row.fiscal_quarter !== (args.fiscal_quarter ?? 4) || !date(row.period_end) || row.period_start !== null && !date(row.period_start) || typeof row.period_start === 'string' && row.period_start > String(row.period_end) || !filingTime(source.filed_at) || !ACCESSION.test(String(source.accession)) || typeof args.as_of === 'string' && newYorkDay.format(new Date(source.filed_at)) > args.as_of || (row.currency !== null && (typeof row.currency !== 'string' || !CURRENCY.test(row.currency)))) throw new DataRefusal('financial_identity_or_period');
    for (const statement of Object.values(record(row.statements)!)) for (const [metric, rawFact] of Object.entries(record(record(statement)?.facts) ?? {})) {
      const fact = record(rawFact)!;
      if ('derived' in fact || 'formula_str' in fact || 'members' in fact || 'context' in fact || wanted && !wanted.includes(metric)) throw new DataRefusal('financial_fact_invalid');
      const components = String(fact.fact_id).split('|');
      if (components.length !== 5 || Number(components[0]) !== Number(company.cik) || components[1] !== metric || components[2] !== row.period || Number(components[3]) !== row.fiscal_year || Number(components[4]) !== row.fiscal_quarter || !Number.isFinite(fact.value) || (fact.unit !== null && (typeof fact.unit !== 'string' || fact.unit.length > 80)) || (fact.currency !== null && (typeof fact.currency !== 'string' || !CURRENCY.test(fact.currency))) || (row.currency !== null && fact.currency !== null && fact.currency !== row.currency) || fact.accession !== null && !ACCESSION.test(String(fact.accession))) throw new DataRefusal('financial_fact_invalid');

      const reasons = Array.isArray(fact.reason_codes) ? fact.reason_codes : [];
      if (fact.proof_status === 'unavailable' && (fact.formula !== null || reasons.length === 0)) throw new DataRefusal('financial_fact_invalid');
      if (fact.proof_status === 'partial' && reasons.length === 0) throw new DataRefusal('financial_fact_invalid');
      if (fact.quality === null && (fact.formula !== null || fact.proof_status === 'complete' || reasons.length === 0)) throw new DataRefusal('financial_fact_invalid');
      if (fact.quality === 'reported' && (fact.formula !== null || fact.source_kind === 'calculation')) throw new DataRefusal('financial_fact_invalid');
      if (fact.quality === 'calculated' && fact.proof_status === 'complete' && fact.formula === null) throw new DataRefusal('financial_fact_invalid');
      if (fact.quality === 'estimated' && fact.formula === null && reasons.length === 0) throw new DataRefusal('financial_fact_invalid');
    }
  }
  return { ...page, data: page.rows.map(raw => projectSchema(raw, schema, schema)) };
}

type FinancialPage = ReturnType<typeof financialPayload>;
/** Joins the lines of the next page to the same periods. Anything else that differs means the data moved between two reads. */
function joinPages(first: FinancialPage, next: FinancialPage): FinancialPage {
  const changed = () => new DataRefusal('financial_pages_changed');
  if (first.data.length !== next.data.length || first.pieces?.of !== next.pieces?.of) throw changed();
  const data = first.data.map((value, index) => {
    const { statements: before, ...period } = record(value)!; const { statements: after, ...samePeriod } = record(next.data[index])!;
    if (!isDeepStrictEqual(period, samePeriod)) throw changed();
    const statements: Record<string, { facts: Dict }> = structuredClone(before) as Record<string, { facts: Dict }>;
    for (const [name, statement] of Object.entries(after as Record<string, { facts: Dict }>)) {
      const facts = (statements[name] ??= { facts: {} }).facts;
      for (const [metric, fact] of Object.entries(statement.facts)) { if (Object.hasOwn(facts, metric)) throw changed(); facts[metric] = fact; }
    }
    return { ...period, statements };
  });
  return { ...next, data };
}

const RESEARCH_OPERATIONS = ['getStandardizedFinancialsDetailed', 'searchFilings', 'listFilings', 'getFiling', 'getDocumentVersion'];
const REFUSALS = new Map(Object.entries({
  unauthorized: 'authentication', forbidden: 'entitlement', plan_required: 'entitlement',
  insufficient_credits: 'quota', free_ip_credits_exhausted: 'quota', rate_limited: 'rate_limit', free_ip_rate_limited: 'rate_limit',
  unknown_parameter: 'arguments_invalid', invalid_parameter: 'arguments_invalid', cursor_mismatch: 'arguments_invalid', restart_required: 'arguments_invalid',
  ambiguous_name: 'not_covered', not_found: 'not_covered', not_covered: 'not_covered', excluded: 'not_covered', result_too_large: 'response_size',
}));

/** Names a coded refusal, also of the second step of a read. Unknown codes stop; no refusal leads to another source. */
export function providerRefusal(result: unknown) {
  let refusal: ReturnType<typeof toolEnvelope>['refusal'];
  try { ({ refusal } = toolEnvelope(result)); } catch { if (record(result)?.isError === true) throw new DataRefusal('provider_refused'); }
  if (!refusal) return;
  if (refusal.operation !== undefined && !RESEARCH_OPERATIONS.includes(refusal.operation)) throw new DataRefusal('provider_refused');
  const code = REFUSALS.get(refusal.code);
  if (code) throw new DataRefusal(code);
  if (['unavailable', 'internal'].includes(refusal.code)) throw statusRefusal(refusal.status ?? 503);
  throw new DataRefusal('provider_refused');
}

export const researchPolicy: TransportPolicy<ResearchTool> = { outputSchemas: [...filingContract, financialContract].map(tool => tool.outputSchema), verify: verifyResearchCatalog, args: pageArgs, payload: (name, result, args) => { providerRefusal(result); return isFilingName(name) ? filingPayload(name, result, args) : financialPayload(result, args); } };

export async function connectResearch(apiKey: string, signal: AbortSignal, budget: ReadBudget, rights: Rights, fetcher = globalThis.fetch) {
  requireRights(rights, 'data-mcp', new Date().toISOString());
  if (!apiKey || /[\r\n]/u.test(apiKey)) throw new DataRefusal('authentication');
  const transport = await connectMcp(apiKey, budget.signal(signal), researchPolicy, budgetFetch(budget, signal, url => url.href === mcpUrl, 512 * 1024, fetcher));
  const evidence = new ResearchEvidence();
  return {
    close: transport.close,
    usage: () => budget.usage(),
    async call(name: ResearchTool, args: unknown, parent: AbortSignal) {
      requireRights(rights, 'data-mcp', new Date().toISOString());
      const validated = researchArgs(name, args);
      if (isFilingName(name)) {
        const result = await transport.call(name, args, budget.signal(parent));
        const outcome = evidence.receive(name, validated, result);
        const observedAt = new Date().toISOString();
        if (name !== 'read_filing') return { ...outcome, evidenceKind: 'discovery', observedAt, usage: budget.usage() };
        const payload = filingPayload(name, result, validated); const document = record(payload.data)!; const version = record(document.version)!; const source = record(document.source)!;
        const archiveCik = /^https:\/\/(?:www\.)?sec\.gov\/Archives\/edgar\/data\/(\d{1,10})\//u.exec(String(source.url))?.[1];
        if (!archiveCik) throw new DataRefusal('filing_issuer_invalid');
        return { ...outcome, evidenceKind: 'passage', issuerCik: archiveCik.padStart(10, '0'), versionId: version.id, accession: version.accession, url: source.url, fiscalPeriod: null, versionCreatedAt: instant(version.created_at) ? version.created_at : null, sourceSha256: typeof version.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(version.sha256) ? version.sha256 : null, observedAt, contentHash: contentDigest(outcome.data), usage: budget.usage() };
      }
      // The server pages a long answer by statement lines: read on until it is whole, within the job's own budget.
      const read = async (from?: number) => {
        const page = from === undefined ? args : { ...record(args), piece_from: from };
        return financialPayload(await transport.call(name, page, budget.signal(parent)), pageArgs(name, page));
      };
      let payload = await read(); let reads = 1;
      while (payload.next !== undefined) {
        if (reads >= MAX_PAGES) throw new DataRefusal('response_size');
        payload = joinPages(payload, await read(payload.next)); reads += 1;
      }
      const served = new Set(payload.data.flatMap(row => Object.values(record(record(row)!.statements)!).flatMap(statement => Object.keys(record(record(statement)!.facts)!))));
      const absentMetrics = typeof validated.metrics === 'string' ? validated.metrics.split(',').filter(metric => !served.has(metric)) : [];
      const observedAt = new Date().toISOString();
      // A named metric that did not come back is missing coverage, not a finding.
      return { status: !served.size && payload.complete ? 'not_covered' : !payload.complete || absentMetrics.length ? 'partial' : 'found', data: payload.data, cursor: payload.cursor, ...(payload.kept === undefined ? {} : { repeatWithLimit: payload.kept }), ...(absentMetrics.length ? { absentMetrics } : {}), reads, formulaOperands: 'not_included', observedAt, contentHash: contentDigest(payload.data), evidenceKind: 'financial_data', requestedRendering: validated.filing ?? null, requestedAsOf: validated.as_of ?? null, basis: 'current-rules-current-split-basis; as_of is not historical dataset vintage', usage: budget.usage() };
    },
  };
}

export function financialVintage(payload: unknown, times: Omit<Vintage, 'contentHash'>, cutoff: string): Vintage {
  const vintage = { ...times, contentHash: contentDigest(payload) }; validateVintage(vintage, cutoff); return vintage;
}
