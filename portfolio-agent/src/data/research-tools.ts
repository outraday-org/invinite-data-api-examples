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
const ACCESSION = /^\d{10}-\d{2}-\d{6}$/u;
const CURRENCY = /^[A-Z]{3}$/u;
const DECIMAL = /^([+-]?)(\d+)(?:\.(\d+))?$/u;
const MAX_EXPR_DEPTH = 32;
const MAX_EXPR_NODES = 1024;
const MAX_PROOF_DEPTH = 6;
const MAX_PROOF_OPERANDS = 200;

const date = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

const inclusiveDays = (start: unknown, end: unknown): number | null => {
  if (!date(start) || !date(end) || start > end) return null;
  return Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
};

const shapeOnly = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(shapeOnly)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'description').map(([key, child]) => [key, shapeOnly(child)]))
      : value;

type Rational = { num: bigint; den: bigint };

const absBigInt = (n: bigint): bigint => (n < 0n ? -n : n);
const gcd = (a: bigint, b: bigint): bigint => {
  let x = absBigInt(a);
  let y = absBigInt(b);
  while (y !== 0n) { const t = x % y; x = y; y = t; }
  return x === 0n ? 1n : x;
};
const rat = (num: bigint, den: bigint): Rational => {
  if (den === 0n) throw new DataRefusal('financial_proof_invalid');
  const sign = den < 0n ? -1n : 1n;
  const g = gcd(num, den);
  return { num: (sign * num) / g, den: (sign * den) / g };
};
const parseDecimal = (value: unknown): Rational => {
  if (typeof value !== 'string') throw new DataRefusal('financial_proof_invalid');
  const match = DECIMAL.exec(value);
  if (!match) throw new DataRefusal('financial_proof_invalid');
  const [, sign, whole, frac = ''] = match;
  const num = BigInt(`${sign === '-' ? '-' : ''}${whole}${frac}`);
  return rat(num, 10n ** BigInt(frac.length));
};
const parseExactNumber = (value: unknown): Rational => {
  if (typeof value === 'string') return parseDecimal(value);
  const obj = record(value);
  if (obj && typeof obj.numerator === 'string' && typeof obj.denominator === 'string') {
    const n = parseDecimal(obj.numerator);
    const d = parseDecimal(obj.denominator);
    return rat(n.num * d.den, n.den * d.num);
  }
  throw new DataRefusal('financial_proof_invalid');
};
const ratEqual = (a: Rational, b: Rational): boolean => a.num * b.den === b.num * a.den;
const ratAdd = (a: Rational, b: Rational): Rational => rat(a.num * b.den + b.num * a.den, a.den * b.den);
const ratSub = (a: Rational, b: Rational): Rational => rat(a.num * b.den - b.num * a.den, a.den * b.den);
const ratMul = (a: Rational, b: Rational): Rational => rat(a.num * b.num, a.den * b.den);
const ratDiv = (a: Rational, b: Rational): Rational => rat(a.num * b.den, a.den * b.num);

function roundRational(value: Rational, mode: string, scale: number): Rational {
  if (!Number.isSafeInteger(scale) || scale < -18 || scale > 18) throw new DataRefusal('financial_proof_invalid');
  const factor = scale >= 0 ? 10n ** BigInt(scale) : 1n;
  const divisor = scale >= 0 ? 1n : 10n ** BigInt(-scale);
  const scaled = rat(value.num * factor, value.den * divisor);
  const neg = scaled.num < 0n;
  const absNum = absBigInt(scaled.num);
  const q = absNum / scaled.den;
  const rem = absNum % scaled.den;
  let inc = false;
  if (rem !== 0n) {
    const cmp = rem * 2n;
    if (mode === 'ROUND_UP') inc = true;
    else if (mode === 'ROUND_DOWN') inc = false;
    else if (mode === 'ROUND_CEILING') inc = !neg;
    else if (mode === 'ROUND_FLOOR') inc = neg;
    else if (mode === 'ROUND_HALF_UP') inc = cmp >= scaled.den;
    else if (mode === 'ROUND_HALF_DOWN') inc = cmp > scaled.den;
    else if (mode === 'ROUND_HALF_EVEN') inc = cmp > scaled.den || (cmp === scaled.den && q % 2n === 1n);
    else throw new DataRefusal('financial_proof_invalid');
  }
  const roundedAbs = q + (inc ? 1n : 0n);
  const signed = neg ? -roundedAbs : roundedAbs;
  return rat(signed * divisor, factor);
}

function evalExpression(
  node: unknown,
  operands: Map<string, Rational>,
  depth: number,
  counter: { nodes: number },
): Rational {
  counter.nodes += 1;
  if (depth > MAX_EXPR_DEPTH || counter.nodes > MAX_EXPR_NODES) throw new DataRefusal('financial_proof_invalid');
  const obj = record(node);
  if (!obj) throw new DataRefusal('financial_proof_invalid');
  if (typeof obj.ref === 'string') {
    const value = operands.get(obj.ref);
    if (!value) throw new DataRefusal('financial_proof_invalid');
    return value;
  }
  if (typeof obj.constant === 'string' && typeof obj.unit === 'string' && obj.unit.length > 0) {
    return parseDecimal(obj.constant);
  }
  if (typeof obj.op === 'string' && Array.isArray(obj.args) && obj.args.length === 2) {
    const left = evalExpression(obj.args[0], operands, depth + 1, counter);
    const right = evalExpression(obj.args[1], operands, depth + 1, counter);
    if (obj.op === 'add') return ratAdd(left, right);
    if (obj.op === 'subtract') return ratSub(left, right);
    if (obj.op === 'multiply') return ratMul(left, right);
    if (obj.op === 'divide') return ratDiv(left, right);
  }
  throw new DataRefusal('financial_proof_invalid');
}

function validateFormulaProof(
  rawFormula: unknown,
  expectedCik: string,
  depth: number,
  state: { operands: number },
): Rational {
  if (depth > MAX_PROOF_DEPTH) throw new DataRefusal('financial_proof_invalid');
  const formula = record(rawFormula);
  if (!formula || 'formula_str' in formula || 'members' in formula || 'derived' in formula) throw new DataRefusal('financial_proof_invalid');
  if (formula.version !== 1) throw new DataRefusal('financial_proof_invalid');
  const target = record(formula.target);
  if (!target || inclusiveDays(target.start_date, target.end_date) !== target.days) throw new DataRefusal('financial_proof_invalid');
  if (formula.currency !== null && (typeof formula.currency !== 'string' || !CURRENCY.test(formula.currency))) throw new DataRefusal('financial_proof_invalid');
  if (formula.proof_status === 'partial' && (!Array.isArray(formula.reason_codes) || formula.reason_codes.length === 0)) throw new DataRefusal('financial_proof_invalid');
  if (!Array.isArray(formula.operands) || formula.operands.length === 0) throw new DataRefusal('financial_proof_invalid');
  state.operands += formula.operands.length;
  if (state.operands > MAX_PROOF_OPERANDS) throw new DataRefusal('financial_proof_invalid');

  const operandValues = new Map<string, Rational>();
  let hasEstimatedOperand = false;
  for (const rawOperand of formula.operands) {
    const op = record(rawOperand);
    if (!op || typeof op.ref !== 'string' || !op.ref.length || operandValues.has(op.ref)) throw new DataRefusal('financial_proof_invalid');
    if (op.issuer_cik !== expectedCik) throw new DataRefusal('financial_proof_invalid');
    if (op.accession !== null && (typeof op.accession !== 'string' || !ACCESSION.test(op.accession))) throw new DataRefusal('financial_proof_invalid');
    const period = record(op.period);
    if (!period || inclusiveDays(period.start_date, period.end_date) !== period.days) throw new DataRefusal('financial_proof_invalid');
    if (op.effective_date !== null && !date(op.effective_date)) throw new DataRefusal('financial_proof_invalid');
    if (op.currency !== null && (typeof op.currency !== 'string' || !CURRENCY.test(op.currency))) throw new DataRefusal('financial_proof_invalid');
    const rawVal = parseDecimal(op.raw_value);
    const normVal = parseExactNumber(op.normalized_value);
    const splitAdj = op.split_adjustment === null ? rat(1n, 1n) : parseExactNumber(op.split_adjustment);
    const signAdj = op.sign_adjustment === null ? rat(1n, 1n) : parseExactNumber(op.sign_adjustment);
    if (!ratEqual(ratMul(ratMul(rawVal, splitAdj), signAdj), normVal)) throw new DataRefusal('financial_proof_invalid');
    if (op.coefficient !== null) parseExactNumber(op.coefficient);
    if (op.contribution !== null) parseExactNumber(op.contribution);
    if (op.quality === 'estimated') hasEstimatedOperand = true;
    if (op.nested_proof !== undefined && op.nested_proof !== null) {
      const nested = record(op.nested_proof);
      if (!nested || nested.quality !== op.quality) throw new DataRefusal('financial_proof_invalid');
      const nestedResult = validateFormulaProof(nested, expectedCik, depth + 1, state);
      if (!ratEqual(nestedResult, rawVal)) throw new DataRefusal('financial_proof_invalid');
    }
    operandValues.set(op.ref, normVal);
  }

  if (hasEstimatedOperand && formula.quality !== 'estimated') throw new DataRefusal('financial_proof_invalid');

  const evaluated = evalExpression(formula.expression, operandValues, 0, { nodes: 0 });
  const rounding = record(formula.rounding);
  if (!rounding || typeof rounding.mode !== 'string' || typeof rounding.scale !== 'number') throw new DataRefusal('financial_proof_invalid');
  const rounded = roundRational(evaluated, rounding.mode, rounding.scale);
  const declared = parseDecimal(formula.result);
  if (!ratEqual(rounded, declared)) throw new DataRefusal('financial_proof_invalid');
  return declared;
}

export function researchArgs(name: string, value: unknown): Dict {
  if (isFilingName(name)) return filingArgs(name, value);
  if (name !== 'get_financials') throw new DataRefusal('unsupported_tool');
  const args = record(value);
  if (!args || Object.keys(args).some(key => !['company', 'period', 'fiscal_year', 'fiscal_quarter', 'as_of', 'filing', 'cursor', 'limit'].includes(key)) || typeof args.company !== 'string' || !/^\d{10}$/u.test(args.company) || !['annual', 'quarterly'].includes(String(args.period)) || !Number.isSafeInteger(args.fiscal_year) || Number(args.fiscal_year) < 1900 || Number(args.fiscal_year) > 2200 || (args.period === 'quarterly' && (!Number.isSafeInteger(args.fiscal_quarter) || Number(args.fiscal_quarter) < 1 || Number(args.fiscal_quarter) > 4)) || (args.period === 'annual' && args.fiscal_quarter !== undefined) || (Boolean(args.as_of) === Boolean(args.filing)) || (args.as_of !== undefined && !date(args.as_of)) || (args.filing !== undefined && (typeof args.filing !== 'string' || !ACCESSION.test(args.filing))) || (args.limit !== undefined && (!Number.isSafeInteger(args.limit) || Number(args.limit) < 1 || Number(args.limit) > 4)) || (args.cursor !== undefined && (typeof args.cursor !== 'string' || !args.cursor.length || args.cursor.length > 1024 || /[\u0000-\u001f]/u.test(args.cursor)))) throw new DataRefusal('arguments_invalid');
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

export function financialPayload(result: unknown, args: Dict) {
  const envelope = record(result);
  if (envelope?.isError === true) throw new DataRefusal('provider_refused');
  const payload = record(envelope?.structuredContent);
  if (!payload || envelope?.isError !== undefined && envelope.isError !== false || !isDeepStrictEqual(payload.operations, ['getStandardizedFinancialsDetailed']) || !Array.isArray(payload.data) || payload.data.length > Number(args.limit) || typeof payload.has_more !== 'boolean' || (payload.has_more && (typeof payload.next_cursor !== 'string' || !payload.next_cursor)) || (payload.next_cursor !== null && payload.next_cursor !== undefined && (typeof payload.next_cursor !== 'string' || payload.next_cursor.length > 1024))) throw new DataRefusal('financial_response_invalid');
  for (const raw of payload.data) {
    if (!Value.Check(rowSchema, raw)) throw new DataRefusal('financial_response_invalid');
    const row = record(raw)!; const company = record(row.company)!; const source = record(row.source)!;
    if (company.cik !== args.company || row.period !== args.period || row.fiscal_year !== args.fiscal_year || row.fiscal_quarter !== (args.fiscal_quarter ?? 4) || !date(row.period_end) || row.period_start !== null && !date(row.period_start) || typeof row.period_start === 'string' && row.period_start > String(row.period_end) || !instant(source.filed_at) || !ACCESSION.test(String(source.accession)) || typeof args.as_of === 'string' && String(source.filed_at).slice(0, 10) > args.as_of || (row.currency !== null && (typeof row.currency !== 'string' || !CURRENCY.test(row.currency)))) throw new DataRefusal('financial_identity_or_period');
    for (const statement of Object.values(record(row.statements)!)) for (const [metric, rawFact] of Object.entries(record(record(statement)?.facts) ?? {})) {
      const fact = record(rawFact)!;
      if ('derived' in fact || 'formula_str' in fact || 'members' in fact) throw new DataRefusal('financial_fact_invalid');
      const components = String(fact.fact_id).split('|');
      if (components.length !== 5 || Number(components[0]) !== Number(company.cik) || components[1] !== metric || components[2] !== row.period || Number(components[3]) !== row.fiscal_year || Number(components[4]) !== row.fiscal_quarter || !Number.isFinite(fact.value) || (fact.unit !== null && (typeof fact.unit !== 'string' || fact.unit.length > 80)) || (fact.currency !== null && (typeof fact.currency !== 'string' || !CURRENCY.test(fact.currency))) || (row.currency !== null && fact.currency !== null && fact.currency !== row.currency) || fact.accession !== null && !ACCESSION.test(String(fact.accession))) throw new DataRefusal('financial_fact_invalid');

      const reasons = Array.isArray(fact.reason_codes) ? fact.reason_codes : [];
      if (fact.proof_status === 'unavailable' && (fact.formula !== null || reasons.length === 0)) throw new DataRefusal('financial_fact_invalid');
      if (fact.proof_status === 'partial' && reasons.length === 0) throw new DataRefusal('financial_fact_invalid');
      if (fact.quality === null && (fact.formula !== null || fact.proof_status === 'complete' || reasons.length === 0)) throw new DataRefusal('financial_fact_invalid');
      if (fact.quality === 'reported' && (fact.formula !== null || fact.source_kind === 'calculation')) throw new DataRefusal('financial_fact_invalid');
      if (fact.quality === 'calculated' && fact.proof_status === 'complete' && fact.formula === null) throw new DataRefusal('financial_fact_invalid');

      if (fact.formula !== null) {
        const formula = record(fact.formula)!;
        const formulaReasons = Array.isArray(formula.reason_codes) ? formula.reason_codes : [];
        if (formula.quality !== fact.quality || formula.proof_status !== fact.proof_status || formula.unit_kind !== fact.unit_kind || formula.currency !== fact.currency) throw new DataRefusal('financial_proof_invalid');
        if (fact.quality === 'estimated' && reasons.length === 0 && formulaReasons.length === 0) throw new DataRefusal('financial_fact_invalid');
        validateFormulaProof(formula, String(company.cik), 0, { operands: 0 });
        const numericResult = Number(formula.result);
        if (!Number.isFinite(numericResult) || Math.abs(Number(fact.value) - numericResult) > Math.max(1e-9, Math.abs(numericResult) * 1e-12)) throw new DataRefusal('financial_proof_invalid');
      } else if (fact.quality === 'estimated' && reasons.length === 0) {
        throw new DataRefusal('financial_fact_invalid');
      }
    }
  }
  return { ...payload, data: payload.data.map(raw => projectSchema(raw, schema, schema)) };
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
