import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { ReadBudget, budgetFetch, DataRefusal } from '@invinite-examples/research-data/budget';
import { contentDigest } from './provenance.ts';
import { verifyLabPin } from './lab-input.ts';

// Private Node boundary. stdin is operator-owned configuration; never an agent shell/tool.
let bytes = 0;
let transportRefusal = null;
const chunks = [];
try {
  for await (const chunk of process.stdin) {
    bytes += chunk.byteLength;
    if (bytes > 16 * 1024 * 1024) throw new DataRefusal('response_size');
    chunks.push(chunk);
  }
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  await verifyLabPin(request.root, request.pin);
  const budget = new ReadBudget(request.limits);
  const signal = budget.signal(new AbortController().signal);
  const daily = await import(pathToFileURL(join(request.root, 'scripts/daily-input.mjs')).href);
  let snapshot;
  if (request.synthetic) {
    snapshot = daily.fixtureSnapshot(request.input.session);
  } else {
    const massive = await import(pathToFileURL(join(request.root, 'scripts/massive-feed.mjs')).href);
    daily.requirePrivateEntitlement(massive.massiveProvenance, request.rights);
    // The existing adapter owns endpoint construction, pagination, split basis and grouped witnesses.
    // One reservation per ACTUAL request includes all work inside manifest(), including discovery.
    const endpoints = url => url.origin === 'https://api.massive.com' && (
      /^\/v2\/aggs\/ticker\/[A-Za-z0-9%_.-]+\/range\/1\/day\/\d{4}-\d{2}-\d{2}\/\d{4}-\d{2}-\d{2}$/u.test(url.pathname) ||
      /^\/v2\/aggs\/grouped\/locale\/us\/market\/stocks\/\d{4}-\d{2}-\d{2}$/u.test(url.pathname) ||
      ['/v3/reference/tickers', '/stocks/financials/v1/ratios', '/v3/reference/exchanges'].includes(url.pathname));
    // Maximum response size of every currently supported route; conservative reservation,
    // released to actual bytes after each read, including concurrent grouped witnesses.
    const boundedFetch = budgetFetch(budget, signal, endpoints, 5 * 1024 * 1024);
    const fetchImpl = async (input, init) => {
      try { return await boundedFetch(input, init); }
      catch (error) { if (error instanceof DataRefusal) transportRefusal = error.code; throw error; }
    };
    const adapter = massive.massiveSource(request.input, { key: process.env.MASSIVE_API_KEY, fetchImpl });
    snapshot = await daily.collectDailyInput(adapter, { rights: request.rights, timeoutMs: Math.max(1, request.limits.deadline - Date.now()) });
  }
  const output = { id: contentDigest(snapshot), status: snapshot.status, snapshot, usage: budget.usage() };
  process.stdout.write(JSON.stringify(output));
  process.exitCode = snapshot.status === 'complete' ? 0 : 2;
} catch (error) {
  // massiveJson wraps fetch errors; retain only named provider statuses it actually preserved.
  const known = new Map([['massive-http-402', 'quota'], ['massive-http-429', 'rate_limit'], ['massive-http-401', 'authentication'], ['massive-http-403', 'entitlement'], ['massive-http-408', 'timeout'], ['massive-http-504', 'timeout'], ['adapter-deadline', 'deadline']]);
  const refusal = transportRefusal ?? (error instanceof DataRefusal ? error.code : known.get(error?.message) ?? 'transport_unclassified');
  process.stdout.write(JSON.stringify({ refusal }));
  process.exitCode = 1;
}
