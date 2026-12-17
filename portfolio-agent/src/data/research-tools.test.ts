import test from 'node:test';
import assert from 'node:assert/strict';
import contract from '@invinite-examples/research-data/filing-tool-contract' with { type: 'json' };
import { connectResearch, financialPayload, researchArgs, researchPolicy, RESEARCH_TOOLS, verifyResearchCatalog } from './research-tools.ts';
import { pinnedOutputValidator } from '@invinite-examples/research-data/transport';
import { record } from '../policy.ts';
import { ReadBudget } from '@invinite-examples/research-data/budget';
import { ResearchEvidence } from '@invinite-examples/research-data/filing-research';
import { filingArgs } from '@invinite-examples/research-data/filing-contract';
import { syntheticFinancialRow as row, syntheticFinancialReply as result, syntheticFinancialTool as financialTool, syntheticResearchTransport } from '../../test/research-fixture.ts';
const args = () => researchArgs('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01' });
test('explicit bounded roster excludes prices, metrics, consensus, arbitrary API and shell tools', () => {
  assert.deepEqual(RESEARCH_TOOLS, ['search_filings', 'list_filings', 'read_filing', 'get_financials']);
  for (const name of ['execute', 'bash', 'call_api', 'get_metrics', 'get_consensus', 'get_prices']) assert.throws(() => researchArgs(name, {}), { code: 'unsupported_tool' });
  assert.throws(() => filingArgs('get_financials', args()), { code: 'refused' });
  for (const patch of [{ company: 'https://example.test' }, { view: 'summary' }, { limit: 5 }, { as_of: '2026-02-31' }, { period: 'ttm' }, { fiscal_year: 0 }, { filing: '0000000001-26-000001' }, { cursor: 'x'.repeat(1025) }]) assert.throws(() => researchArgs('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01', ...patch }), { code: 'arguments_invalid' });
});
test('discovery validates only explicit consumer capability shapes and refuses missing/drifted fundamentals', () => {
  verifyResearchCatalog([...contract, financialTool()]);
  assert.throws(() => verifyResearchCatalog(contract), { code: 'capability_unavailable' });
  const drift = financialTool(); drift.inputSchema.properties.view.enum = ['summary'];
  assert.throws(() => verifyResearchCatalog([...contract, drift]), { code: 'capability_schema' });
});
test('detailed rows preserve full units, fiscal periods, filing accession, location and calculation lineage', () => {
  const payload = result(); const fact = payload.structuredContent.data[0].statements.income_statement.facts.is_total_revenue;
  assert.deepEqual(financialPayload(payload, args()).data, [row()]);
  assert.equal(fact.unit, 'USD'); assert.equal(fact.formula, null); assert.equal(fact.html_tag_id, 'fact-1');
  const extra = result(); Object.assign(extra.structuredContent.data[0], { privateDiagnostic: 'private-canary' }); Object.assign(extra.structuredContent.data[0].statements.income_statement.facts.is_total_revenue, { unknownUrl: 'https://example.test/?token=private-canary' });
  assert.equal(JSON.stringify(financialPayload(extra, args()).data).includes('private-canary'), false);
  const rendering = researchArgs('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, filing: '0000000001-26-000099' });
  assert.doesNotThrow(() => financialPayload(result(), rendering)); // Rendering identity is not the older value-source accession.
  const derived = structuredClone(payload); Object.assign(derived.structuredContent.data[0].statements.income_statement.facts.is_total_revenue, { formula: { formula_str: 'operand * 5', members: [{ type: 'reported', concept: 'synthetic', value: 1, end_date: '2025-12-31' }] } });
  assert.deepEqual(financialPayload(derived, args()).data, derived.structuredContent.data);
});
test('foreign issuer, fiscal period, future/restated source selection and malformed facts refuse', () => {
  for (const patch of [{ fiscal_year: 2024 }, { period: 'quarterly' }, { company: { cik: '0000000002', ticker: 'OTHER' } }, { period_end: '2025-02-31' }, { source: { ...row().source, filed_at: '2026-03-01T00:00:00.000Z' } }]) {
    const payload = result(); Object.assign(payload.structuredContent.data[0], patch); assert.throws(() => financialPayload(payload, args()));
  }
  const payload = result(); payload.structuredContent.data[0].statements.income_statement.facts.is_total_revenue.fact_id = '1|other_metric|annual|2025|4';
  assert.throws(() => financialPayload(payload, args()), { code: 'financial_fact_invalid' });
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
  for (const schema of [{ $ref: 'https://synthetic.invalid/schema' }, { $ref: 'file:///synthetic/secret' }, { $ref: '#/$defs/arbitrary' }, { type: 'object', properties: { x: { $dynamicRef: 'https://synthetic.invalid/dynamic' } } }, { type: 'object', arbitrary: 'synthetic-unknown-schema' }]) {
    assert.deepEqual(provider.getValidator(schema)({}), { valid: false, data: undefined, errorMessage: 'schema_unsupported' });
    if (Reflect.has(schema, '$ref') || Reflect.has(schema, 'properties')) assert.throws(() => pinnedOutputValidator([schema]), { code: 'schema' });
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
test('actual MCP SDK retains unrelated catalog tools without interpreting their unsupported schema or granting a call', async () => {
  const fetcher = changedSyntheticTransport((method, payload) => {
    if (method === 'tools/list') { assert.ok(Array.isArray(payload.tools)); payload.tools.push({ name: 'synthetic_unselected', inputSchema: { type: 'object' }, outputSchema: { type: 'object', $ref: 'file:///synthetic/never-read' } }); }
  });
  const research = await openSynthetic(fetcher);
  try {
    assert.equal((await research.call('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01' }, new AbortController().signal)).status, 'found');
    await assert.rejects(Reflect.apply(research.call, research, ['synthetic_unselected', {}, new AbortController().signal]), { code: 'unsupported_tool' });
  } finally { await research.close(); }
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
