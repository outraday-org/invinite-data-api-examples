import assert from 'node:assert/strict';
import contract from '@invinite-examples/research-data/filing-tool-contract' with { type: 'json' };
/** Invented transport/financial fixtures shared by the actual MCP and Pi wiring cells. No live data. */
export const syntheticFinancialRow = () => ({ company: { cik: '0000000001', ticker: 'SYNTHETIC' }, fiscal_year: 2025, fiscal_quarter: 4, period: 'annual', period_start: '2025-01-01', period_end: '2025-12-31', calendar_year: 2025, calendar_quarter: 4, currency: 'USD', source: { accession: '0000000001-26-000001', form: '10-K', filed_at: '2026-01-01T00:00:00.000Z', restated: false, is_preliminary: false }, statements: { income_statement: { facts: { is_total_revenue: { value: 5, unit: 'USD', fact_id: '1|is_total_revenue|annual|2025|4', formula: null, accession: '0000000001-26-000001', html_tag_id: 'fact-1', parent_id: null, value_as_reported: null, split_factor: null } } } } });
export const syntheticFinancialReply = () => ({ structuredContent: { operations: ['getStandardizedFinancialsDetailed'], data: [syntheticFinancialRow()], has_more: false, next_cursor: null, next: '' }, content: [{ type: 'text', text: 'Untrusted preview, not evidence' }] });
export const syntheticFinancialTool = () => ({ name: 'get_financials', inputSchema: { type: 'object', properties: { company: { type: 'string' }, as_of: { type: 'string' }, filing: { type: 'string' }, cursor: { type: 'string' }, period: { enum: ['annual', 'quarterly', 'ytd', 'ttm'] }, basis: { enum: ['standardized', 'as_reported'] }, view: { enum: ['summary', 'detailed', 'presentation'] }, response_format: { enum: ['concise', 'detailed'] }, fiscal_year: { type: 'integer' }, fiscal_quarter: { type: 'integer' }, limit: { type: 'integer' }, max_chars: { type: 'integer' } } }, outputSchema: contract[0].outputSchema, annotations: contract[0].annotations });
export function syntheticResearchTransport() {
  let requests = 0; let toolStatus = 200;
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(String(input), 'https://api.data.invinite.com/mcp'); assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer synthetic-key'); requests += 1;
    if (init?.method === 'GET') return new Response(null, { status: 405 });
    const request = JSON.parse(String(init?.body));
    if (request.method.startsWith('notifications/')) return new Response(null, { status: 202 });
    const reply = (value: unknown) => Response.json({ jsonrpc: '2.0', id: request.id, result: value });
    if (request.method === 'initialize') return reply({ protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'synthetic', version: '1' } });
    if (request.method === 'tools/list') return reply({ tools: [...contract, syntheticFinancialTool()] });
    if (toolStatus !== 200) return new Response('private-canary', { status: toolStatus });
    return reply(syntheticFinancialReply());
  };
  return { fetcher, requests: () => requests, setStatus: (next: number) => { toolStatus = next; } };
}
