import test from 'node:test';
import assert from 'node:assert/strict';
import contract from '@invinite-examples/research-data/text-filing-tool-contract' with { type: 'json' };
import { answer } from '@invinite-examples/research-data/test-support/consumer-fixtures';
import { ReadBudget } from '@invinite-examples/research-data/budget';
import { connectResearch, financialPayload, projectSchema, researchArgs, RESEARCH_TOOLS } from './research-tools.ts';
import { record } from '../policy.ts';
import { contentDigest, type Rights } from './provenance.ts';
import schema from './financial-row-schema.json' with { type: 'json' };
import {
  syntheticDirectFact,
  syntheticFinancialRow as row,
  syntheticFinancialReply as reply,
  syntheticCalculatedEpsFact,
  syntheticNonUsdHtmlRow,
  syntheticResearchTransport,
} from '../../test/research-fixture.ts';

const ask = { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01' };
const askQ4 = { company: '0000000001', period: 'quarterly', fiscal_year: 2025, fiscal_quarter: 4, as_of: '2026-02-01' };
const args = () => researchArgs('get_financials', ask);
const q4Args = () => researchArgs('get_financials', askQ4);
const q4Row = (fact: Record<string, unknown> = syntheticCalculatedEpsFact()) => ({ ...row(), period: 'quarterly', period_start: '2025-10-01', period_end: '2025-12-31', statements: { income_statement: { facts: { is_basic_eps: fact } } } });
const revenueRow = (patch: Record<string, unknown>) => ({ ...row(), statements: { income_statement: { facts: { is_total_revenue: syntheticDirectFact(patch) } } } });
const rights: Rights = { provider: 'data-mcp', reference: 'synthetic-only', privateCache: true, privateCompute: true, retainUntil: '2099-01-01T00:00:00.000Z', derivedText: { x: false, bluesky: false }, image: { x: false, bluesky: false } };
const signal = () => new AbortController().signal;
const newBudget = (requests = 30) => new ReadBudget({ requests, bytes: 10 * 1024 * 1024, deadline: Date.now() + 10000 });
const open = (fetcher: typeof fetch, budget = newBudget()) => connectResearch('synthetic-key', signal(), budget, rights, fetcher);

test('explicit bounded roster excludes prices, metrics, consensus, IPO, arbitrary API and shell tools', () => {
  assert.deepEqual(RESEARCH_TOOLS, ['search_filings', 'list_filings', 'read_filing', 'get_financials']);
  for (const name of ['execute', 'bash', 'call_api', 'get_metrics', 'get_consensus', 'get_prices', 'explain_fact', 'screen_companies', 'get_ipo_financials', 'getIpoFinancials', 'list_ipos', 'get_ipos']) {
    assert.throws(() => researchArgs(name, {}), { code: 'unsupported_tool' });
  }
  for (const patch of [{ company: 'https://example.test' }, { view: 'summary' }, { limit: 5 }, { as_of: '2026-02-31' }, { period: 'ttm' }, { fiscal_year: 0 }, { filing: '0000000001-26-000001' }, { cursor: 'x'.repeat(1025) }, { statement: 'all' }, { max_chars: 40000 }, { metrics: '' }, { metrics: 'is_a,' }, { metrics: 'IS_A' }, { metrics: 'is_a b' }, { metrics: 'x'.repeat(5000) }]) {
    assert.throws(() => researchArgs('get_financials', { ...ask, ...patch }), { code: 'arguments_invalid' });
  }
  assert.deepEqual(args(), { ...ask, limit: 4 });
});

test('get_financials is one GET of the detailed statements with the model arguments; the outcome is hashed evidence', async () => {
  const transport = syntheticResearchTransport({ reply: () => reply([q4Row()]) }); const research = await open(transport.fetcher);
  try {
    const before = research.usage().requests;
    const outcome = await research.call('get_financials', askQ4, signal());
    assert.equal(research.usage().requests - before, 1); assert.equal(transport.calls.length, 0);
    assert.deepEqual(Object.fromEntries(transport.rest[0].searchParams), { company: '0000000001', period: 'quarterly', fiscal_year: '2025', fiscal_quarter: '4', as_of: '2026-02-01', limit: '4' });
    assert.ok('evidenceKind' in outcome && 'formulaOperands' in outcome);
    assert.equal(outcome.status, 'found'); assert.equal(outcome.evidenceKind, 'financial_data'); assert.equal(outcome.formulaOperands, 'not_included');
    assert.deepEqual(outcome.data, [q4Row()]); assert.equal(outcome.contentHash, contentDigest([q4Row()]));
  } finally { await research.close(); }
});

test('a value is checked on quality alone; unproven is valid and the leaving proof members are tolerated and dropped', () => {
  for (const quality of ['reported', 'calculated', 'estimated', null]) {
    const current = revenueRow({ quality });
    assert.deepEqual(financialPayload(reply([current]), args()).data, [current]);
    const older = revenueRow({ quality, source_kind: 'xbrl', proof_status: 'unavailable', reason_codes: ['missing_prior_period'], calculation: [{ metric_id: 'is_a', weight: 1 }] });
    assert.deepEqual(financialPayload(reply([older]), args()).data, [current]);
  }
  for (const patch of [{ quality: 'audited' }, { quality: undefined }, { value: null }, { formula: { expression: 'a + b' } }, { unit_kind: 'gold' }]) {
    assert.throws(() => financialPayload(reply([revenueRow(patch)]), args()), { code: 'financial_response_invalid' });
  }
});

test('the row keeps direct, calculated and non-USD values and strips everything the pin does not name', () => {
  const proof = { method: 'basic_eps_ratio', operands: [{ source_id: 'private-canary' }], expression: { op: 'divide' }, result: '2' };
  const extra = reply([q4Row(syntheticCalculatedEpsFact('0000000001', { formula: proof, unknownUrl: 'https://example.test/?token=private-canary' }))]);
  Object.assign(extra.data[0] as object, { privateDiagnostic: 'private-canary' }); Object.assign(extra.meta, { private: 'private-canary' });
  const out = financialPayload(extra, q4Args());
  assert.deepEqual(out.data, [q4Row()]); assert.equal(JSON.stringify(out).includes('canary'), false);

  const eurArgs = researchArgs('get_financials', { ...askQ4, company: '0000000009' });
  assert.deepEqual(financialPayload(reply([syntheticNonUsdHtmlRow()]), eurArgs).data, [syntheticNonUsdHtmlRow()]);
  const rendering = researchArgs('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, filing: '0000000001-26-000099' });
  assert.doesNotThrow(() => financialPayload(reply(), rendering)); // Rendering identity is not the older value-source accession.

  const cell = schema.$defs.StandardizedDetailedFact.properties.source_cell;
  assert.equal(projectSchema(null, cell, schema), null);
  assert.deepEqual(projectSchema({ table: 'Balance sheet', scale: null, extraSecret: 'drop-me' }, cell, schema), { table: 'Balance sheet', scale: null });
  // Unresolvable or external $ref must refuse rather than silently return {}.
  assert.throws(() => projectSchema({ a: 1 }, { $ref: '#/$defs/DoesNotExist' }, schema), { code: 'financial_response_invalid' });
  assert.throws(() => projectSchema({ a: 1 }, { $ref: 'https://example.invalid/schema.json' }, schema), { code: 'financial_response_invalid' });
});

test('foreign issuer, fiscal period, future source, currency mismatch and malformed facts refuse', () => {
  for (const patch of [{ fiscal_year: 2024 }, { period: 'quarterly' }, { period: 'ttm' }, { company: { cik: '0000000002', ticker: 'OTHER' } }, { period_end: '2025-02-31' }, { source: { ...row().source, filed_at: '2026-03-01T00:00:00Z' } }, { source: { ...row().source, filed_at: '2026-01-01T00:00:00' } }, { source: { ...row().source, filed_at: '2026-02-31T00:00:00Z' } }]) {
    assert.throws(() => financialPayload(reply([{ ...row(), ...patch }]), args()), { code: 'financial_identity_or_period' });
  }
  const filedAt = (filed_at: string) => financialPayload(reply([{ ...row(), source: { ...row().source, filed_at } }]), args()).data.length;
  assert.equal(filedAt('2026-02-02T01:30:00Z'), 1); // 20:30 on 1 February in New York
  assert.throws(() => filedAt('2026-02-02T05:00:00Z'), { code: 'financial_identity_or_period' });
  for (const patch of [{ fact_id: '1|other_metric|annual|2025|4' }, { fact_id: '2|is_total_revenue|annual|2025|4' }, { currency: 'EUR' }, { accession: 'x' }]) {
    assert.throws(() => financialPayload(reply([revenueRow(patch)]), args()), { code: 'financial_fact_invalid' });
  }
});

test('further pages and unfinished coverage stay partial; a malformed page cannot claim evidence', () => {
  const payload = reply();
  assert.equal(financialPayload(payload, args()).complete, true);
  assert.equal(financialPayload({ ...payload, has_more: true, next_cursor: 'second' }, args()).complete, false);
  assert.equal(financialPayload({ ...payload, meta: { coverage: { state: 'pending' } } }, args()).complete, false);
  for (const wrong of [{ ...payload, has_more: true }, { ...payload, next_cursor: 'second' }, { ...payload, next_cursor: 'x'.repeat(1025), has_more: true }, { ...payload, data: {} }, { ...payload, data: Array(5).fill(row()) }, { content: [{ type: 'text', text: '5 USD' }] }, null]) {
    assert.throws(() => financialPayload(wrong, args()), { code: 'financial_response_invalid' });
  }
});

test('named metrics are sent as asked, an unasked line refuses, and a missing one is reported', async () => {
  const named = { ...ask, metrics: 'is_total_revenue,is_net_income' };
  const transport = syntheticResearchTransport(); const research = await open(transport.fetcher);
  try {
    const outcome = await research.call('get_financials', named, signal());
    assert.ok('absentMetrics' in outcome); assert.deepEqual(outcome.absentMetrics, ['is_net_income']); assert.equal(outcome.status, 'partial');
    assert.equal(transport.rest[0].searchParams.get('metrics'), named.metrics);
  } finally { await research.close(); }
  const none = await open(syntheticResearchTransport({ reply: () => reply([{ ...row(), statements: { income_statement: { facts: {} } } }]) }).fetcher);
  try { assert.equal((await none.call('get_financials', { ...ask, metrics: 'is_net_income' }, signal())).status, 'not_covered'); } finally { await none.close(); }
  assert.throws(() => financialPayload(reply(), researchArgs('get_financials', { ...ask, metrics: 'is_net_income' })), { code: 'financial_fact_invalid' });
});

/** A REST refusal in the published `Problem` shape, with provider prose that must never leave. */
const problem = (status: number, code: string) => () => new Response(JSON.stringify({ type: 'https://data.invinite.com/docs/errors', title: 'private-canary', status, detail: 'private-canary', code, remedy: 'private-canary', request_id: 'private-canary', docs_url: 'https://data.invinite.com' }), { status, headers: { 'content-type': 'application/problem+json' } });
/** The financial read answers `response`; discovery stays real. */
const refusing = (response: () => Response) => {
  const base = syntheticResearchTransport(); let reads = 0;
  const fetcher: typeof fetch = async (input, init) => { if (String(input).includes('/v1/')) { reads += 1; return response(); } return base.fetcher(input, init); };
  return { fetcher, reads: () => reads, calls: base.calls };
};
const clean = (code: string) => (error: unknown) => error instanceof Error && Reflect.get(error, 'code') === code && !JSON.stringify([error.message, error]).includes('canary');

test('problem bodies keep quota, rate, entitlement, coverage and arguments apart, without retry, fallback or provider words', async () => {
  for (const [response, code] of [
    [problem(402, 'insufficient_credits'), 'quota'], [problem(429, 'rate_limited'), 'rate_limit'], [problem(403, 'plan_required'), 'entitlement'],
    [problem(401, 'unauthorized'), 'authentication'], [problem(404, 'not_covered'), 'not_covered'], [problem(400, 'invalid_parameter'), 'arguments_invalid'],
    [problem(503, 'unavailable'), 'transport_unclassified'], [problem(409, 'future_code'), 'provider_refused'],
    [() => new Response('private-canary', { status: 429 }), 'rate_limit'], [() => new Response('private-canary', { status: 502 }), 'transport_unclassified'],
    [() => new Response('private-canary', { status: 418 }), 'transport_unclassified'], [() => new Response('private-canary'), 'financial_response_invalid'],
    [() => new Response(null, { status: 302 }), 'redirect_refused'], [() => new Response('x'.repeat(2 * 1024 * 1024 + 1)), 'response_size'],
  ] as const) {
    const transport = refusing(response); const research = await open(transport.fetcher);
    try {
      await assert.rejects(research.call('get_financials', ask, signal()), clean(code), code);
      assert.equal(transport.reads(), 1); assert.equal(transport.calls.length, 0);
    } finally { await research.close(); }
  }
});

test('a job budget that is spent refuses the read before it is sent', async () => {
  const transport = syntheticResearchTransport(); const probe = await open(transport.fetcher); const discovery = probe.usage().requests; await probe.close();
  const second = syntheticResearchTransport(); const research = await open(second.fetcher, newBudget(discovery));
  try { await assert.rejects(research.call('get_financials', ask, signal()), { code: 'read_budget' }); assert.equal(second.rest.length, 0); } finally { await research.close(); }
});

test('missing rights stop before any request', async () => {
  const transport = syntheticResearchTransport();
  await assert.rejects(connectResearch('synthetic-key', signal(), newBudget(), { ...rights, privateCompute: false }, transport.fetcher), { code: 'rights_required' });
  assert.equal(transport.requests(), 0);
});

const accession = '0000000001-26-000001';
const url = `https://www.sec.gov/Archives/edgar/data/1/${accession.replaceAll('-', '')}/${accession}-index.htm`;
const passage = (link = url) => ({ content: [{ type: 'text', text: `${accession} · section 1A · Quoted source text\n\n[page 1]\nSynthetic issuer annual 2025 revenue was USD 5. {b00001}\n\nDocuments (public links):\n- 10-K · EDGAR index: ${link}` }] });

test('a passage read is evidence with issuer, accession, SEC address and hash; lists and outlines are only discovery', async () => {
  let answered: unknown = passage();
  const transport = syntheticResearchTransport({ filing: () => answered }); const research = await open(transport.fetcher);
  try {
    const outcome = await research.call('read_filing', { accession, section: '1A' }, signal());
    assert.ok('issuerCik' in outcome);
    assert.deepEqual([outcome.status, outcome.evidenceKind, outcome.issuerCik, outcome.accession, outcome.url], ['found', 'passage', '0000000001', accession, url]);
    assert.equal(outcome.contentHash, contentDigest(outcome.data));
    answered = passage('https://example.test/document');
    await assert.rejects(research.call('read_filing', { accession, section: '1A' }, signal()), { code: 'malformed' });
    answered = { content: [{ type: 'text', text: `${accession}\n\n### sections\n\n| item_id |\n| 1A |` }] };
    assert.equal((await research.call('read_filing', { accession }, signal())).evidenceKind, 'discovery');
    answered = { content: [{ type: 'text', text: 'Partial search: not every filing was read.\n\n(no rows)' }] };
    const search = await research.call('search_filings', { q: 'revenue' }, signal());
    assert.deepEqual([search.status, search.evidenceKind], ['incomplete', 'discovery']);
    const before = transport.requests();
    await assert.rejects(research.call('read_filing', { accession, pages: '1' }, signal()), { code: 'arguments' });
    assert.equal(transport.requests(), before);
  } finally { await research.close(); }
});

test('coded refusals of the filing tools become the same named codes, from structured content and from text alone', async () => {
  let answered: unknown;
  const research = await open(syntheticResearchTransport({ filing: () => answered }).fetcher);
  try {
    for (const [id, code] of [['insufficient_credits', 'quota'], ['rate_limited', 'rate_limit'], ['permission_refused', 'entitlement'], ['tool_validation', 'arguments_invalid'], ['api_maintenance', 'transport_unclassified'], ['unknown_future_code', 'provider_refused']] as const) {
      const refused = answer(id); const error = record(refused.structuredContent) && record(refused.structuredContent.error) ? refused.structuredContent.error : assert.fail('not a refusal');
      Object.assign(error, { detail: 'private-canary', remedy: 'private-canary' });
      const content = [{ type: 'text', text: JSON.stringify(refused.structuredContent) }];
      for (const form of [{ ...refused, content }, { isError: true, content }]) {
        answered = form; await assert.rejects(research.call('list_filings', { company: 'SYNTHETIC' }, signal()), clean(code), id);
      }
    }
    answered = { isError: true, content: [{ type: 'text', text: 'Error 402: private-canary' }] };
    await assert.rejects(research.call('list_filings', { company: 'SYNTHETIC' }, signal()), clean('provider_refused'));
  } finally { await research.close(); }
});

test('a changed filing catalog stops before any call; other listed tools never gain authority', async () => {
  const drifted = structuredClone(contract); Object.assign(drifted[0].inputSchema.properties, { max_chars: { type: 'integer' } });
  const stale = syntheticResearchTransport({ catalog: () => drifted });
  await assert.rejects(open(stale.fetcher), { code: 'schema' }); assert.equal(stale.calls.length, 0);
  const transport = syntheticResearchTransport({ catalog: () => [...contract, { name: 'call_api', inputSchema: { type: 'object' } }, { name: 'get_financials', inputSchema: { type: 'object' } }] });
  const research = await open(transport.fetcher);
  try {
    await research.call('get_financials', ask, signal()); assert.equal(transport.calls.length, 0);
    const before = transport.requests();
    for (const denied of ['call_api', 'screen_companies', 'explain_fact']) await assert.rejects(Reflect.apply(research.call, research, [denied, {}, signal()]), { code: 'unsupported_tool' });
    assert.equal(transport.requests(), before);
  } finally { await research.close(); }
});

test('every wire operation of both doors spends the one job budget', async () => {
  const transport = syntheticResearchTransport(); const budget = newBudget(); const research = await open(transport.fetcher, budget);
  try {
    assert.equal((await research.call('get_financials', ask, signal())).status, 'found');
    assert.equal((await research.call('list_filings', { company: 'SYNTHETIC' }, signal())).status, 'empty');
    transport.setStatus(429); await assert.rejects(research.call('get_financials', ask, signal()), { code: 'rate_limit' });
    assert.equal(budget.usage().requests, transport.requests()); assert.equal(budget.usage().billedUsage, null); assert.deepEqual(research.usage(), budget.usage());
  } finally { await research.close(); }
});
