import assert from 'node:assert/strict';
import contract from '@invinite-examples/research-data/text-filing-tool-contract' with { type: 'json' };

/** Invented REST financial rows (`GET /v1/financials/standardized/detailed`) and MCP filing answers. No live data. */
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

/** A calculated value as `get_financials` passes it on: of the published proof only the method. */
export const syntheticCalculatedEpsFact = (cik = '0000000001', overrides: Record<string, unknown> = {}) => syntheticDirectFact({
  value: 2, quality: 'calculated', unit_kind: 'per_share', unit: 'USD/shares', source_cell: null, html_tag_id: null,
  fact_id: `${Number(cik)}|is_basic_eps|quarterly|2025|4`, formula: { method: 'basic_eps_ratio' }, accession: `${cik}-26-000001`, ...overrides,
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
          unit_kind: 'money',
          unit: 'EUR',
          currency: 'EUR',
          scale: 6,
          source_cell: null,
          fact_id: '9|is_net_income|quarterly|2025|4',
          formula: { method: 'cumulative_residual_difference' },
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

export const syntheticFinancialReply = (rows: unknown[] = [syntheticFinancialRow()]) => ({
  data: rows,
  has_more: false,
  next_cursor: null,
  meta: { basis: 'standardized', coverage: { state: 'complete' } },
});

export const financialsPath = '/v1/financials/standardized/detailed';

type Options = { reply?: () => unknown; catalog?: () => unknown[]; filing?: () => unknown };

/** One offline wire for both doors: MCP for the filing reads, REST for the financials. */
export function syntheticResearchTransport(options: Options = {}) {
  let requests = 0; let toolStatus = 200;
  const rest: URL[] = []; const calls: unknown[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, 'https://api.data.invinite.com'); assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer synthetic-key'); requests += 1;
    if (url.pathname === financialsPath) {
      assert.equal(init?.method ?? 'GET', 'GET'); rest.push(url);
      if (toolStatus !== 200) return new Response('private-canary', { status: toolStatus });
      return Response.json(options.reply ? options.reply() : syntheticFinancialReply());
    }
    assert.equal(url.href, 'https://api.data.invinite.com/mcp'); assert.equal(new Headers(init?.headers).get('x-invinite-readonly'), 'true');
    if (init?.method === 'GET') return new Response(null, { status: 405 });
    const request = JSON.parse(String(init?.body));
    if (request.method.startsWith('notifications/')) return new Response(null, { status: 202 });
    const reply = (value: unknown) => Response.json({ jsonrpc: '2.0', id: request.id, result: value });
    if (request.method === 'initialize') return reply({ protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'synthetic', version: '4.0.0' } });
    if (request.method === 'tools/list') return reply({ tools: options.catalog ? options.catalog() : contract });
    calls.push(request.params);
    if (toolStatus !== 200) return new Response('private-canary', { status: toolStatus });
    return reply(options.filing ? options.filing() : { content: [{ type: 'text', text: '(no rows)' }] });
  };
  return { fetcher, rest, calls, requests: () => requests, setStatus: (next: number) => { toolStatus = next; } };
}
