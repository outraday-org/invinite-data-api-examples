import test from 'node:test';
import assert from 'node:assert/strict';
import contract from '@invinite-examples/research-data/filing-tool-contract' with { type: 'json' };
import { connectResearch, financialPayload, projectSchema, researchArgs, researchPolicy, RESEARCH_TOOLS, verifyResearchCatalog } from './research-tools.ts';
import { pinnedOutputValidator } from '@invinite-examples/research-data/transport';
import { record } from '../policy.ts';
import { ReadBudget } from '@invinite-examples/research-data/budget';
import { ResearchEvidence } from '@invinite-examples/research-data/filing-research';
import { filingArgs } from '@invinite-examples/research-data/filing-contract';
import { contentDigest } from './provenance.ts';
import schema from './financial-row-schema.json' with { type: 'json' };
import {
  syntheticCandidateCatalog,
  syntheticDirectFact,
  syntheticFinancialRow as row,
  syntheticFinancialReply as result,
  syntheticFinancialTool as financialTool,
  syntheticNestedEpsFact,
  syntheticNonUsdHtmlRow,
  syntheticResearchTransport,
  syntheticWeightedSharesProof,
} from '../../test/research-fixture.ts';

const args = () => researchArgs('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01' });
const q4Args = () => researchArgs('get_financials', { company: '0000000001', period: 'quarterly', fiscal_year: 2025, fiscal_quarter: 4, as_of: '2026-02-01' });

test('explicit bounded roster excludes prices, metrics, consensus, IPO, arbitrary API and shell tools', () => {
  assert.deepEqual(RESEARCH_TOOLS, ['search_filings', 'list_filings', 'read_filing', 'get_financials']);
  for (const name of ['execute', 'bash', 'call_api', 'get_metrics', 'get_consensus', 'get_prices', 'explain_fact', 'screen_companies', 'get_ipo_financials', 'getIpoFinancials', 'list_ipos', 'get_ipos']) {
    assert.throws(() => researchArgs(name, {}), { code: 'unsupported_tool' });
  }
  assert.throws(() => filingArgs('get_financials', args()), { code: 'refused' });
  for (const patch of [{ company: 'https://example.test' }, { view: 'summary' }, { limit: 5 }, { as_of: '2026-02-31' }, { period: 'ttm' }, { fiscal_year: 0 }, { filing: '0000000001-26-000001' }, { cursor: 'x'.repeat(1025) }]) {
    assert.throws(() => researchArgs('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01', ...patch }), { code: 'arguments_invalid' });
  }
});

test('discovery validates candidate MCP catalog capability shapes and refuses missing/drifted fundamentals', () => {
  verifyResearchCatalog(syntheticCandidateCatalog());
  assert.throws(() => verifyResearchCatalog(contract), { code: 'capability_unavailable' });
  const drift = financialTool(); drift.inputSchema.properties.view.enum = ['summary'];
  assert.throws(() => verifyResearchCatalog([...contract, drift]), { code: 'capability_schema' });
});

test('projectSchema resolves nested $defs references and value-matched unions without dropping refs or picking first branch', () => {
  const exprSchema = { $ref: '#/$defs/FormulaExpressionNode' };
  const refNode = { ref: 'fy_shares' };
  const constNode = { constant: '365', unit: 'days' };
  const binaryNode = { op: 'multiply', args: [refNode, constNode] };
  assert.deepEqual(projectSchema(refNode, exprSchema, schema), refNode);
  assert.deepEqual(projectSchema(constNode, exprSchema, schema), constNode);
  assert.deepEqual(projectSchema(binaryNode, exprSchema, schema), binaryNode);

  // Union with string | ExactRational | null: ExactRational must resolve its $ref and keep numerator/denominator while stripping extra keys.
  const coeffSchema = schema.$defs.FormulaOperand.properties.coefficient;
  assert.deepEqual(projectSchema('1', coeffSchema, schema), '1');
  assert.deepEqual(projectSchema(null, coeffSchema, schema), null);
  assert.deepEqual(projectSchema({ numerator: '365', denominator: '92' }, coeffSchema, schema), { numerator: '365', denominator: '92' });

  // Recursive nested_proof reference inside FormulaOperand must survive projection with unknown keys stripped.
  const proofWithExtra = structuredClone(syntheticWeightedSharesProof());
  Object.assign(proofWithExtra, { privateCanary: 'drop-me' });
  Object.assign(proofWithExtra.operands[0], { extraSecret: 'drop-me-too' });
  const projected = projectSchema(proofWithExtra, { $ref: '#/$defs/FormulaProof' }, schema);
  assert.deepEqual(projected, syntheticWeightedSharesProof());
  assert.equal(JSON.stringify(projected).includes('drop-me'), false);

  // Unresolvable or external $ref must refuse rather than silently return {}.
  assert.throws(() => projectSchema({ a: 1 }, { $ref: '#/$defs/DoesNotExist' }, schema), { code: 'financial_response_invalid' });
  assert.throws(() => projectSchema({ a: 1 }, { $ref: 'https://example.invalid/schema.json' }, schema), { code: 'financial_response_invalid' });
});

test('detailed rows preserve canonical direct, calculated (nested proof), estimated, and non-USD HTML proofs while stripping extra keys', () => {
  const payload = result();
  const fact = payload.structuredContent.data[0].statements.income_statement.facts.is_total_revenue;
  assert.deepEqual(financialPayload(payload, args()).data, [row()]);
  assert.equal(fact.unit, 'USD'); assert.equal(fact.quality, 'reported'); assert.equal(fact.formula, null); assert.equal(fact.html_tag_id, 'fact-1');

  const extra = result();
  Object.assign(extra.structuredContent.data[0], { privateDiagnostic: 'private-canary' });
  Object.assign(extra.structuredContent.data[0].statements.income_statement.facts.is_total_revenue, { unknownUrl: 'https://example.test/?token=private-canary' });
  assert.equal(JSON.stringify(financialPayload(extra, args()).data).includes('private-canary'), false);

  const rendering = researchArgs('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, filing: '0000000001-26-000099' });
  assert.doesNotThrow(() => financialPayload(result(), rendering)); // Rendering identity is not the older value-source accession.

  // Calculated with nonempty nested proof (Task 11 365/273/92-day weighted shares nested inside EPS).
  const q4Row = {
    ...row(),
    period: 'quarterly',
    period_start: '2025-10-01',
    period_end: '2025-12-31',
    statements: { income_statement: { facts: { is_basic_eps: syntheticNestedEpsFact() } } },
  };
  const q4Out = financialPayload(result([q4Row]), q4Args());
  assert.deepEqual(q4Out.data, [q4Row]);

  // Estimated proof (inherited from an estimated operand) with disclosed reason_codes.
  const estFact = structuredClone(syntheticNestedEpsFact());
  estFact.quality = 'estimated';
  estFact.reason_codes = ['estimated_share_count'];
  estFact.formula.quality = 'estimated';
  estFact.formula.reason_codes = ['estimated_share_count'];
  estFact.formula.operands[1].quality = 'estimated';
  estFact.formula.operands[1].nested_proof!.quality = 'estimated';
  estFact.formula.operands[1].nested_proof!.reason_codes = ['estimated_share_count'];
  estFact.formula.operands[1].nested_proof!.operands[0].quality = 'estimated';
  const estRow = { ...q4Row, statements: { income_statement: { facts: { is_basic_eps: estFact } } } };
  assert.deepEqual(financialPayload(result([estRow]), q4Args()).data, [estRow]);

  // Expanded scope: non-USD (EUR) and checked HTML operand through strict portfolio schema.
  const eurArgs = researchArgs('get_financials', { company: '0000000009', period: 'quarterly', fiscal_year: 2025, fiscal_quarter: 4, as_of: '2026-02-01' });
  const eurRow = syntheticNonUsdHtmlRow();
  assert.deepEqual(financialPayload(result([eurRow]), eurArgs).data, [eurRow]);
});

test('strict schema separates partial, unknown numeric, unavailable with reason, and invalid null, and rejects legacy payloads', () => {
  // Partial proof (with reason_codes) is accepted.
  const partialFact = syntheticDirectFact({ quality: 'calculated', source_kind: 'calculation', proof_status: 'partial', reason_codes: ['nested_proof_depth_capped'], formula: null });
  const partialRow = { ...row(), statements: { income_statement: { facts: { is_total_revenue: partialFact } } } };
  assert.deepEqual(financialPayload(result([partialRow]), args()).data, [partialRow]);

  // Unknown numeric (quality: null, proof_status: partial, non-empty reason_codes, formula: null) is accepted.
  const unknownFact = syntheticDirectFact({ quality: null, source_kind: null, proof_status: 'partial', reason_codes: ['insufficient_evidence'], formula: null });
  const unknownRow = { ...row(), statements: { income_statement: { facts: { is_total_revenue: unknownFact } } } };
  assert.deepEqual(financialPayload(result([unknownRow]), args()).data, [unknownRow]);

  // Unavailable with reason (proof_status: unavailable, reason_codes non-empty, formula: null) is accepted.
  const unavailableFact = syntheticDirectFact({ quality: null, source_kind: null, proof_status: 'unavailable', reason_codes: ['missing_prior_period'], formula: null });
  const unavailableRow = { ...row(), statements: { income_statement: { facts: { is_total_revenue: unavailableFact } } } };
  assert.deepEqual(financialPayload(result([unavailableRow]), args()).data, [unavailableRow]);

  // Invalid nulls and contradictory statuses must refuse.
  const invalidCases: Record<string, unknown>[] = [
    { value: null }, // invalid null value
    { quality: null, proof_status: 'complete', reason_codes: [] }, // unknown quality cannot claim complete
    { quality: null, proof_status: 'partial', reason_codes: [] }, // missing reason_codes
    { quality: null, proof_status: 'unavailable', reason_codes: [] }, // unavailable without reason
    { quality: 'reported', source_kind: 'calculation', formula: null }, // reported cannot have calculation source_kind
    { quality: 'calculated', proof_status: 'complete', formula: null }, // complete calculated requires formula
  ];
  for (const patch of invalidCases) {
    const badRow = { ...row(), statements: { income_statement: { facts: { is_total_revenue: syntheticDirectFact(patch) } } } };
    assert.throws(() => financialPayload(result([badRow]), args()));
  }

  // Legacy payloads (formula_str/members or derived boolean) must be explicitly rejected.
  const legacyFormula = result();
  Object.assign(legacyFormula.structuredContent.data[0].statements.income_statement.facts.is_total_revenue, {
    formula: { formula_str: 'operand * 5', members: [{ type: 'reported', concept: 'synthetic', value: 1, end_date: '2025-12-31' }] },
  });
  assert.throws(() => financialPayload(legacyFormula, args()), { code: 'financial_response_invalid' });

  const legacyDerived = result();
  Object.assign(legacyDerived.structuredContent.data[0].statements.income_statement.facts.is_total_revenue, { derived: false });
  assert.throws(() => financialPayload(legacyDerived, args()), { code: 'financial_fact_invalid' });

  // Operation allowlist refuses IPO operations.
  const ipoOp = result();
  ipoOp.structuredContent.operations = ['getIpoFinancials'];
  assert.throws(() => financialPayload(ipoOp, args()), { code: 'financial_response_invalid' });
});

test('tampered proof (mismatched result, upgraded estimated operand, wrong day count, cross-issuer operand) refuses', () => {
  const baseQ4Row = () => ({
    ...row(),
    period: 'quarterly',
    period_start: '2025-10-01',
    period_end: '2025-12-31',
    statements: { income_statement: { facts: { is_basic_eps: syntheticNestedEpsFact() } } },
  });

  // Tampered evaluated result.
  const tamperedResult = baseQ4Row();
  tamperedResult.statements.income_statement.facts.is_basic_eps.value = 3;
  tamperedResult.statements.income_statement.facts.is_basic_eps.formula.result = '3.00';
  assert.throws(() => financialPayload(result([tamperedResult]), q4Args()), { code: 'financial_proof_invalid' });

  // Tampered quality upgrade: estimated operand inside a 'calculated' formula.
  const tamperedQuality = baseQ4Row();
  tamperedQuality.statements.income_statement.facts.is_basic_eps.formula.operands[0].quality = 'estimated';
  assert.throws(() => financialPayload(result([tamperedQuality]), q4Args()), { code: 'financial_proof_invalid' });

  // Tampered period day count (91 instead of 92).
  const tamperedDays = baseQ4Row();
  tamperedDays.statements.income_statement.facts.is_basic_eps.formula.target.days = 91;
  assert.throws(() => financialPayload(result([tamperedDays]), q4Args()), { code: 'financial_proof_invalid' });

  // Tampered nested proof result.
  const tamperedNested = baseQ4Row();
  tamperedNested.statements.income_statement.facts.is_basic_eps.formula.operands[1].nested_proof!.result = '1771358697';
  assert.throws(() => financialPayload(result([tamperedNested]), q4Args()), { code: 'financial_proof_invalid' });

  // Tampered cross-issuer operand.
  const tamperedIssuer = baseQ4Row();
  tamperedIssuer.statements.income_statement.facts.is_basic_eps.formula.operands[0].issuer_cik = '0000000002';
  assert.throws(() => financialPayload(result([tamperedIssuer]), q4Args()), { code: 'financial_proof_invalid' });
});

test('foreign issuer, fiscal period, future/restated source selection, currency mismatch and malformed facts refuse', () => {
  for (const patch of [{ fiscal_year: 2024 }, { period: 'quarterly' }, { company: { cik: '0000000002', ticker: 'OTHER' } }, { period_end: '2025-02-31' }, { source: { ...row().source, filed_at: '2026-03-01T00:00:00.000Z' } }]) {
    const payload = result(); Object.assign(payload.structuredContent.data[0], patch); assert.throws(() => financialPayload(payload, args()));
  }
  const badFactId = result(); badFactId.structuredContent.data[0].statements.income_statement.facts.is_total_revenue.fact_id = '1|other_metric|annual|2025|4';
  assert.throws(() => financialPayload(badFactId, args()), { code: 'financial_fact_invalid' });

  const badCurrency = result(); badCurrency.structuredContent.data[0].statements.income_statement.facts.is_total_revenue.currency = 'EUR';
  assert.throws(() => financialPayload(badCurrency, args()), { code: 'financial_fact_invalid' });
});

test('partial pages remain partial and pagination/malformed or text-only output cannot claim complete evidence', () => {
  const payload = result(); payload.structuredContent.has_more = true;
  assert.throws(() => financialPayload(payload, args()), { code: 'financial_response_invalid' });
  Object.assign(payload.structuredContent, { next_cursor: 'second' }); assert.equal(financialPayload(payload, args()).has_more, true);
  assert.throws(() => financialPayload({ content: [{ type: 'text', text: '5 USD' }] }, args()), { code: 'financial_response_invalid' });
});

test('portfolio tool-level quota and rate refusal stay distinct and contain no provider secret', () => {
  for (const [status, code] of [[402, 'quota'], [429, 'rate_limit']] as const) assert.throws(() => researchPolicy.payload('get_financials', { isError: true, content: [{ type: 'text', text: `Error ${status} from getStandardizedFinancialsDetailed: private-canary` }] }, args()), error => error instanceof Error && error.message === code);
});

function filing() {
  const version = '10000000-2000-4000-8000-500000000001';
  return { content: [], structuredContent: { operations: ['getDocumentVersion'], next: '', data: { version: { id: version, accession: '0000000001-26-000001', filename: 'synthetic.htm' }, source: { form: '10-K', url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/synthetic.htm' }, selection: { blocks: 'b00001', status: 'ok', truncated: false, next_block: null }, blocks: [{ id: 'b00001', kind: 'paragraph', text: 'Synthetic issuer annual 2025 revenue was USD 5.', citation: { block_id: 'b00001', version_id: version } }] } } };
}

test('full shared filing validator requires exact passage/version/accession/SEC URL and rejects truncation', () => {
  const evidence = new ResearchEvidence(); const payload = filing(); const read = { version_id: payload.structuredContent.data.version.id, blocks: 'b00001' };
  assert.equal(evidence.receive('read_filing', read, payload).status, 'found');
  assert.throws(() => evidence.receive('read_filing', { ...read, version_id: '10000000-2000-4000-8000-500000000002' }, payload), { code: 'malformed' });
  payload.structuredContent.data.selection.truncated = true;
  assert.throws(() => evidence.receive('read_filing', read, payload), { code: 'partial' });
  payload.structuredContent.data.selection.truncated = false; payload.structuredContent.data.source.url = 'https://example.test/document';
  assert.throws(() => evidence.receive('read_filing', read, payload), { code: 'malformed' });
});

test('pinned SDK output provider interprets real contract data, rejects invalid output, drift, references and unknown schemas', () => {
  const provider = pinnedOutputValidator(researchPolicy.outputSchemas);
  const check = provider.getValidator(contract[0].outputSchema);
  assert.equal(check(result().structuredContent).valid, true);
  assert.deepEqual(check({ operations: 7, data: [], next: '' }), { valid: false, data: undefined, errorMessage: 'schema_output_invalid' });
  const drift = structuredClone(contract[0].outputSchema); drift.required = [];
  assert.deepEqual(provider.getValidator(drift)(result().structuredContent), { valid: false, data: undefined, errorMessage: 'schema_unsupported' });
  for (const s of [{ $ref: 'https://synthetic.invalid/schema' }, { $ref: 'file:///synthetic/secret' }, { $ref: '#/$defs/arbitrary' }, { type: 'object', properties: { x: { $dynamicRef: 'https://synthetic.invalid/dynamic' } } }, { type: 'object', arbitrary: 'synthetic-unknown-schema' }]) {
    assert.deepEqual(provider.getValidator(s)({}), { valid: false, data: undefined, errorMessage: 'schema_unsupported' });
    if (Reflect.has(s, '$ref') || Reflect.has(s, 'properties')) assert.throws(() => pinnedOutputValidator([s]), { code: 'schema' });
  }
});

function changedSyntheticTransport(transform: (method: string, payload: Record<string, unknown>) => void): typeof fetch {
  const base = syntheticResearchTransport();
  return async (input, init) => {
    const response = await base.fetcher(input, init);
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return response;
    const request: unknown = JSON.parse(String(init?.body)); const envelope: unknown = await response.json();
    assert.ok(record(request) && typeof request.method === 'string' && record(envelope) && record(envelope.result));
    transform(request.method, envelope.result); return Response.json(envelope);
  };
}

async function openSynthetic(fetcher: typeof fetch) {
  const signal = new AbortController().signal;
  return connectResearch('synthetic-key', signal, new ReadBudget({ requests: 30, bytes: 10 * 1024 * 1024, deadline: Date.now() + 10000 }), { provider: 'data-mcp', reference: 'synthetic-only', privateCache: true, privateCompute: true, retainUntil: '2099-01-01T00:00:00.000Z', derivedText: { x: false, bluesky: false }, image: { x: false, bluesky: false } }, fetcher);
}

test('actual MCP SDK refuses output-schema drift/external references before any tool execution', async () => {
  for (const external of [false, true]) {
    let toolCalls = 0;
    const fetcher = changedSyntheticTransport((method, payload) => {
      if (method === 'tools/call') toolCalls += 1;
      if (method === 'tools/list') {
        assert.ok(Array.isArray(payload.tools));
        const selected = payload.tools.find(tool => record(tool) && tool.name === 'get_financials'); assert.ok(record(selected));
        selected.outputSchema = external ? { type: 'object', $ref: 'https://synthetic.invalid/untrusted-schema' } : { type: 'object', properties: {}, required: ['synthetic-drift'] };
      }
    });
    await assert.rejects(openSynthetic(fetcher)); assert.equal(toolCalls, 0);
  }
});

test('actual MCP SDK retains unrelated candidate catalog tools without granting call authority', async () => {
  const fetcher = changedSyntheticTransport((method, payload) => {
    if (method === 'tools/list') { assert.ok(Array.isArray(payload.tools)); payload.tools.push({ name: 'synthetic_unselected', inputSchema: { type: 'object' }, outputSchema: { type: 'object', $ref: 'file:///synthetic/never-read' } }); }
  });
  const research = await openSynthetic(fetcher);
  try {
    assert.equal((await research.call('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01' }, new AbortController().signal)).status, 'found');
    for (const denied of ['synthetic_unselected', 'call_api', 'screen_companies', 'explain_fact', 'get_ipo_financials']) {
      await assert.rejects(Reflect.apply(research.call, research, [denied, {}, new AbortController().signal]), { code: 'unsupported_tool' });
    }
  } finally { await research.close(); }
});

test('actual MCP SDK exercises nonempty nested proof below 512 KiB (preserving contentHash) and refuses above 512 KiB', async () => {
  const q4Row = {
    ...row(),
    period: 'quarterly',
    period_start: '2025-10-01',
    period_end: '2025-12-31',
    statements: { income_statement: { facts: { is_basic_eps: syntheticNestedEpsFact() } } },
  };
  const underTransport = syntheticResearchTransport({ reply: () => result([q4Row]) });
  const underResearch = await openSynthetic(underTransport.fetcher);
  try {
    const outcome = await underResearch.call('get_financials', { company: '0000000001', period: 'quarterly', fiscal_year: 2025, fiscal_quarter: 4, as_of: '2026-02-01' }, new AbortController().signal);
    assert.equal(outcome.status, 'found');
    assert.equal(outcome.evidenceKind, 'financial_data');
    assert.equal(outcome.contentHash, contentDigest([q4Row]));
    assert.deepEqual(outcome.data, [q4Row]);
  } finally { await underResearch.close(); }

  // Oversized response (>512 KiB) containing nested proof must be refused by transport size guard.
  const oversizedReply = result([q4Row]);
  oversizedReply.content = [{ type: 'text', text: 'x'.repeat(520 * 1024) }];
  const overTransport = syntheticResearchTransport({ reply: () => oversizedReply });
  const overResearch = await openSynthetic(overTransport.fetcher);
  try {
    await assert.rejects(
      overResearch.call('get_financials', { company: '0000000001', period: 'quarterly', fiscal_year: 2025, fiscal_quarter: 4, as_of: '2026-02-01' }, new AbortController().signal),
      error => error instanceof Error && (Reflect.get(error, 'code') === 'size' || Reflect.get(error, 'code') === 'response_size'),
    );
  } finally { await overResearch.close(); }
});

test('actual MCP SDK interpreted output validation refuses malformed structured output without leaking provider content', async () => {
  const research = await openSynthetic(changedSyntheticTransport((method, payload) => { if (method === 'tools/call') payload.structuredContent = { operations: 'synthetic-secret-canary', data: [], next: '' }; }));
  try { await assert.rejects(research.call('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01' }, new AbortController().signal), error => error instanceof Error && !error.message.includes('synthetic-secret-canary')); }
  finally { await research.close(); }
});

test('real SDK portfolio consumer uses pinned endpoint/discovery and spends a bounded request for every wire operation', async () => {
  const transport = syntheticResearchTransport();
  const budget = new ReadBudget({ requests: 30, bytes: 10 * 1024 * 1024, deadline: Date.now() + 10000 });
  const signal = new AbortController().signal;
  const research = await connectResearch('synthetic-key', signal, budget, { provider: 'data-mcp', reference: 'synthetic-only', privateCache: true, privateCompute: true, retainUntil: '2099-01-01T00:00:00.000Z', derivedText: { x: false, bluesky: false }, image: { x: false, bluesky: false } }, transport.fetcher);
  try {
    const data = await research.call('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01' }, signal);
    assert.equal(data.status, 'found');
    const before = transport.requests();
    await assert.rejects(research.call('bash' as never, {}, signal), { code: 'unsupported_tool' }); assert.equal(transport.requests(), before);
    transport.setStatus(429); await assert.rejects(research.call('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01' }, signal), { code: 'rate_limit' });
    assert.equal(budget.usage().requests, transport.requests()); assert.equal(budget.usage().billedUsage, null); assert.deepEqual(research.usage(), budget.usage());
  } finally { await research.close(); }
});
