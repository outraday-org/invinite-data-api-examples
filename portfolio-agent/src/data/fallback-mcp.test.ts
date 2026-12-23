import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connectMassiveMcpFallback, fetchSecEdgarSubmissions } from './fallback-mcp.ts';

test('no configured Massive binary means the fallback is off; the explicit setting wins and nothing is spawned', async t => {
  assert.ok(process.env.TEST_TMP_ROOT, 'TEST_TMP_ROOT required');
  const root = mkdtempSync(join(process.env.TEST_TMP_ROOT, 'fallback-')); const previous = process.env.MASSIVE_MCP_BIN;
  t.after(() => { if (previous === undefined) delete process.env.MASSIVE_MCP_BIN; else process.env.MASSIVE_MCP_BIN = previous; rmSync(root, { recursive: true, force: true }); });
  delete process.env.MASSIVE_MCP_BIN;
  assert.equal(await connectMassiveMcpFallback({ massiveApiKey: 'synthetic-key' }), null);

  const marker = join(root, 'started'); const binary = join(root, 'mcp');
  writeFileSync(binary, `#!/bin/sh\n: > '${marker}'\n`, { mode: 0o700 });
  process.env.MASSIVE_MCP_BIN = binary;
  assert.equal(await connectMassiveMcpFallback({ massiveApiKey: 'synthetic-key', massiveMcpBin: join(root, 'missing') }), null);
  assert.equal(existsSync(marker), false);
});

/** A fake Massive binary: a Node script that answers the handshake and then does what the test says. */
function fakeBinary(t: TestContext, onCall: string, mode = 0o700, first = '') {
  assert.ok(process.env.TEST_TMP_ROOT, 'TEST_TMP_ROOT required');
  const root = mkdtempSync(join(process.env.TEST_TMP_ROOT, 'fallback-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const binary = join(root, 'mcp');
  writeFileSync(binary, `#!${process.execPath}
${first}
const send = (id, body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line);
  if (method === 'initialize') send(id, { result: {} });
  else if (method === 'tools/list') send(id, { result: { tools: [{ name: 'bars' }] } });
  else if (method === 'tools/call') { ${onCall} }
});
`, { mode });
  return binary;
}
const failure = async (pending: Promise<unknown>) => { try { await pending; } catch (error) { assert.ok(error instanceof Error); return `${error.message} ${String(error.cause ?? '')}`.trim(); } return assert.fail('expected a refusal'); };

test('the Massive child sees only how to run and its own key', async t => {
  const canaries = { INVINITE_DATA_API_KEY: 'canary-data', ANTHROPIC_API_KEY: 'canary-model', OPENAI_API_KEY: 'canary-model', SYNTHETIC_UNKNOWN: 'canary-any' };
  const before = Object.fromEntries(Object.keys(canaries).map(name => [name, process.env[name]])); Object.assign(process.env, canaries);
  t.after(() => { for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  const connection = await connectMassiveMcpFallback({ massiveApiKey: 'synthetic-key', massiveMcpBin: fakeBinary(t, 'send(id, { result: process.env });') });
  assert.ok(connection); assert.deepEqual(connection.tools, ['bars']);
  try {
    const seen = await connection.call('bars', {}) as Record<string, string>;
    const allowed = ['PATH', 'HOME', 'TMPDIR', 'MASSIVE_API_KEY', 'POLYGON_API_KEY', 'MCP_TRANSPORT'];
    // macOS adds this one to every process itself.
    assert.deepEqual(Object.keys(seen).filter(name => !allowed.includes(name) && name !== '__CF_USER_TEXT_ENCODING'), []);
    assert.equal(seen.MASSIVE_API_KEY, 'synthetic-key'); assert.equal(JSON.stringify(seen).includes('canary'), false);
  } finally { connection.close(); }
  assert.equal(await failure(connection.call('bars', {})), 'massive_mcp_closed');
});

test('what the Massive binary writes into an error never reaches ours', async t => {
  const connection = await connectMassiveMcpFallback({ massiveApiKey: 'synthetic-key', massiveMcpBin: fakeBinary(t, "send(id, { error: { message: 'bad key canary-key at https://example.test' } });") });
  assert.ok(connection);
  try { assert.equal(await failure(connection.call('bars', {})), 'massive_mcp_error'); } finally { connection.close(); }
});

test('a binary that cannot start or exits at once is no fallback, without waiting for a timeout', { timeout: 10_000 }, async t => {
  const started = Date.now();
  for (const binary of [fakeBinary(t, '', 0o600), fakeBinary(t, '', 0o700, 'process.exit(3);')]) {
    assert.equal(await connectMassiveMcpFallback({ massiveApiKey: 'synthetic-key', massiveMcpBin: binary }), null);
  }
  assert.ok(Date.now() - started < 9_000);
});

test('a binary that dies later rejects the open call and every later one by name', { timeout: 10_000 }, async t => {
  const connection = await connectMassiveMcpFallback({ massiveApiKey: 'synthetic-key', massiveMcpBin: fakeBinary(t, 'process.exit(1);') });
  assert.ok(connection);
  assert.deepEqual(await Promise.all([failure(connection.call('bars', {})), failure(connection.call('bars', {}))]), ['massive_mcp_unavailable', 'massive_mcp_unavailable']);
  assert.equal(await failure(connection.call('bars', {})), 'massive_mcp_unavailable'); connection.close();
});

test('SEC EDGAR sends no key and names its failures without the page or the cause', async t => {
  let reply: () => Promise<Response> = async () => Response.json({ name: 'Synthetic', filings: { recent: { form: ['10-K', '4'], filingDate: ['2026-01-02', '2026-01-01'], reportDate: ['2025-12-31', ''], accessionNumber: ['0000000001-26-000001', 'x'] } } });
  const headers: string[][] = []; t.mock.method(globalThis, 'fetch', async (_input: unknown, init?: RequestInit) => { headers.push([...new Headers(init?.headers).keys()]); return reply(); });
  assert.deepEqual((await fetchSecEdgarSubmissions('0000000001'))?.recentFilings.map(filing => filing.form), ['10-K']); assert.deepEqual(headers, [['accept', 'user-agent']]);
  reply = async () => new Response('no', { status: 403 }); assert.equal(await fetchSecEdgarSubmissions('0000000001'), null);
  for (const broken of [async () => new Response('<html>canary-page</html>'), async () => { throw new Error('canary-cause'); }, async () => Response.json(null)]) { reply = broken; assert.equal(await failure(fetchSecEdgarSubmissions('0000000001')), 'sec_edgar_unavailable'); }
});
