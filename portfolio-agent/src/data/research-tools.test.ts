import test from 'node:test';
import assert from 'node:assert/strict';
import contract from '@invinite-examples/research-data/filing-tool-contract' with { type: 'json' };
import { connectResearch, financialPayload, projectSchema, researchArgs, researchPolicy, RESEARCH_TOOLS, verifyResearchCatalog } from './research-tools.ts';
import { pinnedOutputValidator } from '@invinite-examples/research-data/transport';
import { record } from '../policy.ts';
import { ReadBudget } from '@invinite-examples/research-data/budget';
import { answer } from '@invinite-examples/research-data/test-support/consumer-fixtures';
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
  syntheticCalculatedEpsFact,
  syntheticNonUsdHtmlRow,
  syntheticResearchTransport,
} from '../../test/research-fixture.ts';

const args = () => researchArgs('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01' });
const q4Args = () => researchArgs('get_financials', { company: '0000000001', period: 'quarterly', fiscal_year: 2025, fiscal_quarter: 4, as_of: '2026-02-01' });

test('explicit bounded roster excludes prices, metrics, consensus, IPO, arbitrary API and shell tools', () => {
  assert.deepEqual(RESEARCH_TOOLS, ['search_filings', 'list_filings', 'read_filing', 'get_financials']);
  for (const name of ['execute', 'bash', 'call_api', 'get_metrics', 'get_consensus', 'get_prices', 'explain_fact', 'screen_companies', 'get_ipo_financials', 'getIpoFinancials', 'list_ipos', 'get_ipos']) {
    assert.throws(() => researchArgs(name, {}), { code: 'unsupported_tool' });
  }
  assert.throws(() => filingArgs('get_financials', args()), { code: 'refused' });
  for (const patch of [{ company: 'https://example.test' }, { view: 'summary' }, { limit: 5 }, { as_of: '2026-02-31' }, { period: 'ttm' }, { fiscal_year: 0 }, { filing: '0000000001-26-000001' }, { cursor: 'x'.repeat(1025) }, { statement: 'all' }, { max_chars: 40000 }]) {
    assert.throws(() => researchArgs('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01', ...patch }), { code: 'arguments_invalid' });
  }
  assert.deepEqual(args(), { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01', limit: 4, statement: 'all', basis: 'standardized', view: 'detailed', response_format: 'detailed' });
});

test('discovery validates candidate MCP catalog capability shapes and refuses missing/drifted fundamentals', () => {
  verifyResearchCatalog(syntheticCandidateCatalog());
  assert.throws(() => verifyResearchCatalog(contract), { code: 'capability_unavailable' });
  const drift = financialTool(); drift.inputSchema.properties.view.enum = ['summary'];
  assert.throws(() => verifyResearchCatalog([...contract, drift]), { code: 'capability_schema' });
  // A server that still takes max_chars, a changed answer and a tool that writes are all another contract.
  const stale = financialTool(); Object.assign(stale.inputSchema.properties, { max_chars: { type: 'integer', minimum: 500, maximum: 200000 } });
  const reshaped = financialTool(); reshaped.outputSchema.oneOf.pop();
  const writes = financialTool(); writes.annotations.readOnlyHint = false;
  for (const changed of [stale, reshaped, writes]) assert.throws(() => verifyResearchCatalog([...contract, changed]), { code: 'capability_schema' });
});

test('projectSchema resolves $defs references and value-matched unions and strips keys the pin does not name', () => {
  const fact = { ...syntheticCalculatedEpsFact(), privateCanary: 'drop-me' };
  const projected = projectSchema(fact, { $ref: '#/$defs/StandardizedDetailedFact' }, schema);
  assert.deepEqual(projected, syntheticCalculatedEpsFact());
  const cell = schema.$defs.StandardizedDetailedFact.properties.source_cell;
  assert.equal(projectSchema(null, cell, schema), null);
  assert.deepEqual(projectSchema({ table: 'Balance sheet', scale: null, extraSecret: 'drop-me-too' }, cell, schema), { table: 'Balance sheet', scale: null });

  // Unresolvable or external $ref must refuse rather than silently return {}.
  assert.throws(() => projectSchema({ a: 1 }, { $ref: '#/$defs/DoesNotExist' }, schema), { code: 'financial_response_invalid' });
  assert.throws(() => projectSchema({ a: 1 }, { $ref: 'https://example.invalid/schema.json' }, schema), { code: 'financial_response_invalid' });
});

test('detailed rows preserve direct, calculated, estimated and non-USD values with their short formulas while stripping extra keys', () => {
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

  const q4Row = {
    ...row(),
    period: 'quarterly',
    period_start: '2025-10-01',
    period_end: '2025-12-31',
    statements: { income_statement: { facts: { is_basic_eps: syntheticCalculatedEpsFact() } } },
  };
  const q4Out = financialPayload(result([q4Row]), q4Args());
  assert.deepEqual(q4Out.data, [q4Row]);

  const estFact = syntheticCalculatedEpsFact('0000000001', { quality: 'estimated', reason_codes: ['estimated_share_count'] });
  const estRow = { ...q4Row, statements: { income_statement: { facts: { is_basic_eps: estFact } } } };
  assert.deepEqual(financialPayload(result([estRow]), q4Args()).data, [estRow]);

  // Expanded scope: non-USD (EUR).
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

type Fact = Record<string, unknown>;
/** A period as the server writes it: only what differs from the defaults. */
const compactRow = (facts: Record<string, Fact>, statement: Fact = { accession: '0000000001-26-000001' }) => ({ ...row(), statements: { income_statement: { ...statement, facts } } });
const compact = (metric: string, cell: Fact = {}): Fact => ({ value: 5, quality: 'reported', scale: 0, fact_id: `1|${metric}|annual|2025|4`, ...cell });
const factOf = (reply: unknown, metric: string, of = args()) => { const [period] = financialPayload(reply, of).data; return ((period as ReturnType<typeof row>).statements.income_statement.facts as Record<string, Fact>)[metric]; };

test('defaults are written out per value: a value that differs says so itself, null and empty included', () => {
  const reply = result([compactRow({
    is_total_revenue: compact('is_total_revenue'),
    is_shares: compact('is_shares', { unit: 'shares', currency: null, unit_kind: 'shares', accession: '0000000001-25-000007', source_kind: 'html' }),
    is_estimate: compact('is_estimate', { quality: 'estimated', formula: { method: 'sum', expression: 'a + b' }, reason_codes: [] }),
    is_unknown: compact('is_unknown', { quality: null }),
  })]);
  assert.deepEqual(factOf(reply, 'is_total_revenue'), { ...syntheticDirectFact(), source_cell: null, html_tag_id: null });
  const shares = factOf(reply, 'is_shares');
  assert.deepEqual([shares.unit, shares.currency, shares.unit_kind, shares.accession, shares.source_kind, shares.proof_status], ['shares', null, 'shares', '0000000001-25-000007', 'html', 'complete']);
  assert.deepEqual(factOf(reply, 'is_estimate').reason_codes, []);
  const unknown = factOf(reply, 'is_unknown');
  assert.deepEqual([unknown.quality, unknown.proof_status, unknown.reason_codes], [null, 'partial', ['insufficient_evidence']]);
});

test('a value without a default for its quality, or a member nobody states, is refused and never guessed', () => {
  const one = (cell: Fact, change: (period: { defaults: Fact }, payload: Fact) => void = () => undefined, statement?: Fact) => {
    const reply = result([compactRow({ is_total_revenue: compact('is_total_revenue', cell) }, statement)]);
    change(reply.structuredContent.data[0] as unknown as { defaults: Fact }, reply.structuredContent); return () => financialPayload(reply, args());
  };
  assert.doesNotThrow(one({}));
  for (const refusedRead of [
    one({}, period => { delete (period.defaults.by_quality as Fact).reported; }),
    one({}, period => { delete ((period.defaults.by_quality as Fact).reported as Fact).source_kind; }),
    one({}, period => { delete period.defaults.currency; }),
    one({}, undefined, {}), // no accession on the statement or the value
    one({ quality: 'audited' }), one({ quality: undefined }), one({ context: true }), one({ quality: 'constructor' }),
  ]) assert.throws(refusedRead, (error: unknown) => ['financial_fact_invalid', 'financial_response_invalid'].includes(Reflect.get(Object(error), 'code')));
  assert.throws(one({}, period => { Reflect.deleteProperty(period, 'defaults'); }), { code: 'financial_response_invalid' });
  // The answer has to say what it leaves out; a formula also where its operands are.
  assert.throws(one({}, (_period, payload) => { delete payload.left_out; }), { code: 'financial_response_invalid' });
  assert.throws(one({ quality: 'calculated', formula: { method: 'sum', expression: 'a + b' } }, (_period, payload) => { payload.left_out = { members: 'x' }; }), { code: 'financial_response_invalid' });
  assert.throws(one({ quality: 'calculated', formula: { method: 'sum', expression: 'a + b', result: '5' } }), { code: 'financial_response_invalid' });
});

test('foreign issuer, fiscal period, future/restated source selection, currency mismatch and malformed facts refuse', () => {
  // The API writes filing times to the second.
  assert.equal(row().source.filed_at, '2026-01-01T00:00:00Z');
  for (const patch of [{ fiscal_year: 2024 }, { period: 'quarterly' }, { company: { cik: '0000000002', ticker: 'OTHER' } }, { period_end: '2025-02-31' }, { source: { ...row().source, filed_at: '2026-03-01T00:00:00Z' } }, { source: { ...row().source, filed_at: '2026-01-01T00:00:00' } }, { source: { ...row().source, filed_at: '2026-02-31T00:00:00Z' } }]) {
    const payload = result(); Object.assign(payload.structuredContent.data[0], patch); assert.throws(() => financialPayload(payload, args()));
  }
  const filedAt = (filed_at: string) => financialPayload(result([{ ...row(), source: { ...row().source, filed_at } }]), args()).data.length;
  assert.equal(filedAt('2026-02-02T01:30:00Z'), 1); // 20:30 on 1 February in New York
  assert.throws(() => filedAt('2026-02-02T05:00:00Z'), { code: 'financial_identity_or_period' });

  const badFactId = result(); badFactId.structuredContent.data[0].statements.income_statement.facts.is_total_revenue.fact_id = '1|other_metric|annual|2025|4';
  assert.throws(() => financialPayload(badFactId, args()), { code: 'financial_fact_invalid' });

  const badCurrency = result(); badCurrency.structuredContent.data[0].statements.income_statement.facts.is_total_revenue.currency = 'EUR';
  assert.throws(() => financialPayload(badCurrency, args()), { code: 'financial_fact_invalid' });
});

test('partial pages remain partial and pagination/malformed or text-only output cannot claim complete evidence', () => {
  const payload = result(); payload.structuredContent.has_more = true;
  assert.throws(() => financialPayload(payload, args()), { code: 'financial_response_invalid' });
  Object.assign(payload.structuredContent, { next_cursor: 'second' }); assert.equal(financialPayload(payload, args()).complete, false);
  assert.throws(() => financialPayload({ content: [{ type: 'text', text: '5 USD' }] }, args()), { code: 'financial_response_invalid' });
});

const refused = (id: string, operation = 'getStandardizedFinancialsDetailed') => {
  const reply = answer(id); const error = record(reply.structuredContent) && record(reply.structuredContent.error) ? reply.structuredContent.error : assert.fail('not a refusal');
  Object.assign(error, { detail: 'private-canary', remedy: 'private-canary', ...(error.operation_id ? { operation_id: operation } : {}) });
  return { ...reply, content: [{ type: 'text', text: JSON.stringify(reply.structuredContent) }] };
};
const codeOf = (reply: unknown) => { try { researchPolicy.payload('get_financials', reply, args()); } catch (error) { assert.ok(error instanceof Error); assert.equal(JSON.stringify([error.message, error]).includes('canary'), false); return Reflect.get(error, 'code'); } return assert.fail('expected a refusal'); };

test('real coded refusals keep quota, rate, entitlement, coverage, arguments and size apart, with or without structured content', () => {
  for (const [id, code] of [['insufficient_credits', 'quota'], ['rate_limited', 'rate_limit'], ['permission_refused', 'entitlement'], ['not_covered', 'not_covered'], ['tool_validation', 'arguments_invalid'],
    ['result_too_large', 'response_size'], ['api_maintenance', 'transport_unclassified'], ['unknown_future_code', 'provider_refused']] as const) {
    const reply = refused(id); assert.equal(codeOf(reply), code, id);
    assert.equal(codeOf({ isError: true, content: reply.content }), code, `${id} as text`);
  }
  assert.equal(codeOf(refused('insufficient_credits', 'getMacroGdp')), 'provider_refused');
  assert.equal(codeOf({ isError: true, content: [{ type: 'text', text: 'Error 402 from getStandardizedFinancialsDetailed: private-canary' }] }), 'provider_refused');
  const approval = refused('unknown_future_code'); const error = record(approval.structuredContent) && approval.structuredContent.error; Object.assign(Object(error), { code: 'approval_required', action: 'ask' });
  assert.equal(codeOf({ isError: true, structuredContent: approval.structuredContent, content: [] }), 'provider_refused');
});

test('a shortened page stays partial with the limit to repeat; a silently changed period refuses', () => {
  const cut = result(); Object.assign(cut.structuredContent, { state: 'partial', has_more: true, truncation: { reason: 'result_too_large', returned: 1, of: 2 } });
  const page = financialPayload(cut, args()); assert.equal(page.complete, false); assert.equal(page.kept, 1); assert.equal(page.cursor, null);
  Object.assign(cut.structuredContent, { state: 'complete' }); assert.throws(() => financialPayload(cut, args()), { code: 'financial_response_invalid' });

  const ttm = result([{ ...row(), period: 'ttm' }]); assert.throws(() => financialPayload(ttm, args()), { code: 'financial_identity_or_period' });
  const wrongYear = result([{ ...row(), fiscal_year: 2024 }]); assert.throws(() => financialPayload(wrongYear, args()), { code: 'financial_identity_or_period' });
  // The real answer is a TTM summary: neither the operation nor the row belongs to a detailed annual read.
  assert.throws(() => financialPayload(answer('complete_detailed'), args()), { code: 'financial_response_invalid' });
});

function filing() {
  const version = '10000000-2000-4000-8000-500000000001';
  return { content: [], structuredContent: { ok: true, state: 'complete', operations: ['getDocumentVersion'], next: '', data: { version: { id: version, accession: '0000000001-26-000001', filename: 'synthetic.htm' }, source: { form: '10-K', url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/synthetic.htm' }, selection: { blocks: 'b00001', status: 'ok', truncated: false, next_block: null }, blocks: [{ id: 'b00001', kind: 'paragraph', text: 'Synthetic issuer annual 2025 revenue was USD 5.', citation: { block_id: 'b00001', version_id: version } }] } } };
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
  // Only read_filing carries links: the two reads are pinned separately.
  assert.equal(check({ ...result().structuredContent, links: [] }).valid, true);
  assert.equal(provider.getValidator(financialTool().outputSchema)({ ...result().structuredContent, links: [] }).valid, false);
  assert.deepEqual(check({ ...result().structuredContent, operations: 7 }), { valid: false, data: undefined, errorMessage: 'schema_output_invalid' });
  const drift = structuredClone(contract[0].outputSchema); drift.oneOf[0].required = [];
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

test('actual MCP SDK keeps the contentHash of a calculated row and refuses an answer above 512 KiB', async () => {
  const q4Row = {
    ...row(),
    period: 'quarterly',
    period_start: '2025-10-01',
    period_end: '2025-12-31',
    statements: { income_statement: { facts: { is_basic_eps: syntheticCalculatedEpsFact() } } },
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

  // Oversized response (>512 KiB) must be refused by transport size guard.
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
  const research = await openSynthetic(changedSyntheticTransport((method, payload) => { if (method === 'tools/call') payload.structuredContent = { ...result().structuredContent, operations: 'synthetic-secret-canary' }; }));
  try { await assert.rejects(research.call('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01' }, new AbortController().signal), error => error instanceof Error && !error.message.includes('synthetic-secret-canary')); }
  finally { await research.close(); }
});

/** A server that pages three lines one by one, as statement lines are paged. */
function pagedServer(change: (page: Record<string, unknown>, from: number) => void = () => undefined) {
  const metrics = ['is_a', 'is_b', 'is_c']; const asked: unknown[] = [];
  const base = syntheticResearchTransport();
  const fetcher: typeof fetch = async (input, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (body.method !== 'tools/call') return base.fetcher(input, init);
    asked.push(body.params.arguments);
    const from = body.params.arguments.piece_from ?? 0; const last = from === metrics.length - 1;
    const page: Record<string, unknown> = { ...result([compactRow({ [metrics[from]]: compact(metrics[from]) })]).structuredContent, pieces: { from, to: from + 1, of: metrics.length },
      ...(last ? {} : { state: 'partial', has_more: true, next_cursor: null, truncation: { reason: 'result_too_large', returned: 1, of: metrics.length - from, retry: { tool: 'get_financials', arguments: { ...body.params.arguments, piece_from: from + 1 } } } }) };
    change(page, from);
    return Response.json({ jsonrpc: '2.0', id: body.id, result: { content: [], structuredContent: page } });
  };
  return { fetcher, asked };
}
const ask = { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01' };

test('a paged answer is read to its last line and joined; every page is a counted read', async () => {
  const { fetcher, asked } = pagedServer(); const research = await openSynthetic(fetcher);
  try {
    const before = research.usage().requests; const outcome = await research.call('get_financials', ask, new AbortController().signal);
    assert.ok('reads' in outcome); assert.equal(outcome.status, 'found'); assert.equal(outcome.reads, 3); assert.equal(research.usage().requests - before, 3);
    assert.deepEqual(Object.keys((outcome.data[0] as ReturnType<typeof row>).statements.income_statement.facts), ['is_a', 'is_b', 'is_c']);
    assert.deepEqual(asked.map(sent => Reflect.get(Object(sent), 'piece_from')), [undefined, 1, 2]);
    assert.equal(outcome.formulaOperands, 'not_included'); assert.equal(outcome.contentHash, contentDigest(outcome.data));
    // A continuation is ours alone: a caller cannot start in the middle and call the rest complete.
    await assert.rejects(research.call('get_financials', { ...ask, piece_from: 2 }, new AbortController().signal), { code: 'arguments_invalid' });
  } finally { await research.close(); }
});

test('the real server pages of one period are resolved and joined line by line', async () => {
  const [first, last] = ['statement_page_first', 'statement_page_last'].map(id => Object(answer(id).structuredContent));
  for (const page of [first, last]) page.data = page.data.slice(0, 1); // the adapter asks for one period
  const base = syntheticResearchTransport();
  const research = await openSynthetic(async (input, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {}; if (body.method !== 'tools/call') return base.fetcher(input, init);
    return Response.json({ jsonrpc: '2.0', id: body.id, result: { content: [], structuredContent: body.params.arguments.piece_from === last.pieces.from ? last : first } });
  });
  try {
    const { fiscal_year } = first.data[0];
    const outcome = await research.call('get_financials', { company: '0000000001', period: 'annual', fiscal_year, as_of: '2026-12-01' }, new AbortController().signal);
    assert.ok('reads' in outcome); assert.equal(outcome.reads, 2);
    // Every line is there; the server still offers older periods, so the read is not the whole list.
    assert.deepEqual([outcome.status, outcome.cursor], ['partial', last.next_cursor]); assert.ok(last.next_cursor);
    const facts = Object.values((outcome.data[0] as { statements: { balance_sheet: { facts: Record<string, Fact> } } }).statements.balance_sheet.facts);
    assert.equal(facts.length, Object.keys(first.data[0].statements.balance_sheet.facts).length + Object.keys(last.data[0].statements.balance_sheet.facts).length);
    for (const fact of facts) for (const member of ['unit', 'currency', 'source_kind', 'proof_status', 'accession']) assert.ok(Object.hasOwn(fact, member));
  } finally { await research.close(); }
});

test('a paged answer that stops, repeats, moves or never ends is refused by name', async () => {
  for (const [code, change] of [
    ['quota', (page: Record<string, unknown>, from: number) => { if (from === 1) { for (const key of Object.keys(page)) delete page[key]; Object.assign(page, { ok: false, error: { code: 'insufficient_credits', action: 'stop', retryable: false, remedy: 'x' } }); } }],
    ['financial_pages_changed', (page: Record<string, unknown>, from: number) => { if (from === 1) Object.assign((page.data as Record<string, unknown>[])[0], { calendar_year: 2024 }); }],
    ['financial_pages_changed', (page: Record<string, unknown>, from: number) => { if (from === 1) page.data = result([compactRow({ is_a: compact('is_a') })]).structuredContent.data; }],
    ['financial_response_invalid', (page: Record<string, unknown>, from: number) => { if (from === 1) page.pieces = { from: 0, to: 1, of: 3 }; }],
    ['financial_response_invalid', (page: Record<string, unknown>) => { page.state = 'complete'; }],
    ['response_size', (page: Record<string, unknown>, from: number) => { page.pieces = { from, to: from + 1, of: 99 }; page.data = result([compactRow({ [`is_x${from}`]: compact(`is_x${from}`) })]).structuredContent.data; Object.assign(page, { state: 'partial', has_more: true, next_cursor: null, truncation: { retry: { tool: 'get_financials', arguments: { piece_from: from + 1 } } } }); }],
  ] as const) {
    const { fetcher, asked } = pagedServer(change as never);
    const failing: typeof fetch = async (input, init) => { const response = await fetcher(input, init); if (code !== 'quota' || !init?.body || JSON.parse(String(init.body)).params?.arguments?.piece_from !== 1) return response; const body = await response.json() as { result: Record<string, unknown> }; return Response.json({ ...body, result: { ...body.result, isError: true } }); };
    const research = await openSynthetic(failing);
    try { await assert.rejects(research.call('get_financials', ask, new AbortController().signal), { code }); assert.ok(asked.length <= 5); } finally { await research.close(); }
  }
});

test('a job budget that ends between two pages refuses the read', async () => {
  const { fetcher } = pagedServer(); const signal = new AbortController().signal; const budget = new ReadBudget({ requests: 5, bytes: 10 * 1024 * 1024, deadline: Date.now() + 10000 });
  const research = await connectResearch('synthetic-key', signal, budget, { provider: 'data-mcp', reference: 'synthetic-only', privateCache: true, privateCompute: true, retainUntil: '2099-01-01T00:00:00.000Z', derivedText: { x: false, bluesky: false }, image: { x: false, bluesky: false } }, fetcher);
  try { await assert.rejects(research.call('get_financials', ask, signal), { code: 'read_budget' }); } finally { await research.close(); }
});

test('named metrics are sent as asked, an unasked line refuses, and a missing one is reported', async () => {
  const named = { ...ask, metrics: 'is_total_revenue,is_net_income' }; const signal = new AbortController().signal;
  const research = await openSynthetic(syntheticResearchTransport().fetcher);
  try { const outcome = await research.call('get_financials', named, signal); assert.ok('absentMetrics' in outcome); assert.deepEqual(outcome.absentMetrics, ['is_net_income']); assert.equal(outcome.status, 'partial'); } finally { await research.close(); }
  const empty = result([{ ...compactRow({}), statements: { income_statement: { facts: {} } } }]);
  const none = await openSynthetic(syntheticResearchTransport({ reply: () => empty }).fetcher);
  try { assert.equal((await none.call('get_financials', { ...ask, metrics: 'is_net_income' }, signal)).status, 'not_covered'); } finally { await none.close(); }
  assert.throws(() => financialPayload(result(), researchArgs('get_financials', { ...ask, metrics: 'is_net_income' })), { code: 'financial_fact_invalid' });
  for (const metrics of ['', 'is_a,', 'IS_A', 'is_a b', 'x'.repeat(5000)]) assert.throws(() => researchArgs('get_financials', { ...ask, metrics }), { code: 'arguments_invalid' });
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
