import assert from 'node:assert/strict';
import contract from '@invinite-examples/research-data/filing-tool-contract' with { type: 'json' };
import financialContract from '../src/data/financial-tool-contract.json' with { type: 'json' };

/** Invented transport/financial fixtures aligned with the pinned MCP contract and the the tool's short formulas. No live data. */
export const syntheticSourceCell = (overrides: Record<string, unknown> = {}) => ({
  version_ref: '10000000-2000-4000-8000-500000000001',
  table: 'Consolidated Statements of Operations',
  row: 'Total revenue',
  column: 'FY 2025',
  printed_text: '5',
  scale: 0,
  ...overrides,
});

export const syntheticDirectFact = (overrides: Record<string, unknown> = {}) => ({
  value: 5,
  quality: 'reported',
  source_kind: 'xbrl',
  proof_status: 'complete',
  reason_codes: [],
  unit_kind: 'money',
  unit: 'USD',
  currency: 'USD',
  scale: 0,
  source_cell: syntheticSourceCell(),
  fact_id: '1|is_total_revenue|annual|2025|4',
  formula: null,
  accession: '0000000001-26-000001',
  html_tag_id: 'fact-1',
  parent_id: null,
  value_as_reported: null,
  split_factor: null,
  ...overrides,
});

/** A calculated value as the tool states it: the method and the expression in words, without the operands. */
export const syntheticCalculatedEpsFact = (cik = '0000000001', overrides: Record<string, unknown> = {}) => syntheticDirectFact({
  value: 2, quality: 'calculated', source_kind: 'calculation', unit_kind: 'per_share', unit: 'USD/shares', source_cell: null, html_tag_id: null,
  fact_id: `${Number(cik)}|is_basic_eps|quarterly|2025|4`,
  formula: { method: 'basic_eps_ratio', expression: 'q4_net_income ÷ q4_basic_shares' },
  accession: `${cik}-26-000001`, ...overrides,
});

export const syntheticNonUsdHtmlRow = () => ({
  company: { cik: '0000000009', ticker: 'EURSYN' },
  fiscal_year: 2025,
  fiscal_quarter: 4,
  period: 'quarterly',
  period_start: '2025-10-01',
  period_end: '2025-12-31',
  calendar_year: 2025,
  calendar_quarter: 4,
  currency: 'EUR',
  source: {
    accession: '0000000009-26-000001',
    form: '20-F',
    filed_at: '2026-01-15T00:00:00.000Z',
    restated: false,
    is_preliminary: false,
  },
  statements: {
    income_statement: {
      facts: {
        is_net_income: {
          value: -90000000,
          quality: 'calculated',
          source_kind: 'calculation',
          proof_status: 'complete',
          reason_codes: [],
          unit_kind: 'money',
          unit: 'EUR',
          currency: 'EUR',
          scale: 6,
          source_cell: null,
          fact_id: '9|is_net_income|quarterly|2025|4',
          formula: { method: 'cumulative_residual_difference', expression: 'fy_eur - ytd9m_html_eur' },
          accession: '0000000009-26-000001',
          html_tag_id: null,
          parent_id: null,
          value_as_reported: null,
          split_factor: null,
        },
      },
    },
  },
});

export const syntheticFinancialRow = () => ({
  company: { cik: '0000000001', ticker: 'SYNTHETIC' },
  fiscal_year: 2025,
  fiscal_quarter: 4,
  period: 'annual',
  period_start: '2025-01-01',
  period_end: '2025-12-31',
  calendar_year: 2025,
  calendar_quarter: 4,
  currency: 'USD',
  source: {
    accession: '0000000001-26-000001',
    form: '10-K',
    filed_at: '2026-01-01T00:00:00Z',
    restated: false,
    is_preliminary: false,
  },
  statements: {
    income_statement: {
      facts: {
        is_total_revenue: syntheticDirectFact(),
      },
    },
  },
});

/** What a value has where it does not say otherwise. */
export const syntheticDefaults = () => ({
  unit: 'USD', currency: 'USD', unit_kind: 'money',
  by_quality: {
    reported: { source_kind: 'xbrl', proof_status: 'complete', reason_codes: [] as string[] },
    calculated: { source_kind: 'calculation', proof_status: 'complete', reason_codes: [] as string[] },
    estimated: { source_kind: 'calculation', proof_status: 'complete', reason_codes: ['estimated_share_count'] },
    null: { source_kind: null, proof_status: 'partial', reason_codes: ['insufficient_evidence'] },
  },
});

export const syntheticLeftOut = () => ({ members: 'null or empty members; a member named in defaults only where a cell differs', formula: 'operands and nested proofs: explain_fact' });

export const syntheticFinancialReply = (rows: unknown[] = [syntheticFinancialRow()]) => ({
  structuredContent: {
    ok: true,
    state: 'complete',
    operations: ['getStandardizedFinancialsDetailed'],
    data: rows.map(row => ({ defaults: syntheticDefaults(), ...Object(row) })),
    left_out: syntheticLeftOut(),
    has_more: false,
    next_cursor: null,
    next: '',
  },
  content: [{ type: 'text', text: 'Untrusted preview, not evidence' }],
});

/** The pinned `get_financials` tool as a server lists it, with its prose. */
export const syntheticFinancialTool = () => ({ title: 'Financial statements', description: 'Untrusted tool description', ...structuredClone(financialContract) });

/** Representative candidate MCP catalog including unselected tools that must remain uncallable. */
export const syntheticCandidateCatalog = () => [
  ...contract,
  syntheticFinancialTool(),
  { name: 'explain_fact', inputSchema: { type: 'object', properties: { fact_id: { type: 'string' } }, required: ['fact_id'] }, outputSchema: contract[0].outputSchema, annotations: contract[0].annotations },
  { name: 'screen_companies', inputSchema: { type: 'object', properties: { basis: { type: 'string' } } }, outputSchema: contract[0].outputSchema, annotations: contract[0].annotations },
  { name: 'call_api', inputSchema: { type: 'object', properties: { operation_id: { type: 'string' } }, required: ['operation_id'] }, outputSchema: contract[0].outputSchema, annotations: contract[0].annotations },
];

export function syntheticResearchTransport(options: { reply?: () => unknown; catalog?: () => unknown[] } = {}) {
  let requests = 0; let toolStatus = 200;
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(String(input), 'https://api.data.invinite.com/mcp'); assert.equal(new Headers(init?.headers).get('x-invinite-readonly'), 'true'); assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer synthetic-key'); requests += 1;
    if (init?.method === 'GET') return new Response(null, { status: 405 });
    const request = JSON.parse(String(init?.body));
    if (request.method.startsWith('notifications/')) return new Response(null, { status: 202 });
    const reply = (value: unknown) => Response.json({ jsonrpc: '2.0', id: request.id, result: value });
    if (request.method === 'initialize') return reply({ protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'synthetic', version: '3.0.0' } });
    if (request.method === 'tools/list') return reply({ tools: options.catalog ? options.catalog() : syntheticCandidateCatalog() });
    if (toolStatus !== 200) return new Response('private-canary', { status: toolStatus });
    return reply(options.reply ? options.reply() : syntheticFinancialReply());
  };
  return { fetcher, requests: () => requests, setStatus: (next: number) => { toolStatus = next; } };
}
