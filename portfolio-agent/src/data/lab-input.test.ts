import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { ReadBudget, budgetFetch } from '@invinite-examples/research-data/budget';
import { contentDigest, type Rights } from './provenance.ts';
import { collectLabDaily, DailyResearchSession, labReceipt, runLabProcess, selectDailyListing, verifyLabPin } from './lab-input.ts';
async function temp() { const root = process.env.TEST_TMP_ROOT; assert.ok(root, 'explicit TEST_TMP_ROOT required'); await mkdir(root, { recursive: true }); return mkdtemp(join(root, 'data-lab-')); }
import { pinFor } from '../../test/lab-pin.ts';
test('CLI exit2 plus a valid partial receipt is retained; stderr is never relayed or guessed', () => {
  assert.equal(labReceipt({ code: 2, stdout: JSON.stringify({ id: 'a'.repeat(64), status: 'partial' }), stderr: 'private-canary' }).status, 'partial');
  assert.throws(() => labReceipt({ code: 2, stdout: 'bad', stderr: 'private-canary' }), { code: 'lab_response' });
  assert.throws(() => labReceipt({ code: 1, stdout: 'bad', stderr: 'massive-http-429 private-canary' }), { code: 'transport_unclassified' });
  assert.throws(() => labReceipt({ code: 1, stdout: JSON.stringify({ refusal: 'rate_limit' }), stderr: '' }), { code: 'rate_limit' });
});
test('external subprocess is killed on cancellation/deadline and stdout byte bound without collecting stderr', async () => {
  const root = await temp(); const worker = join(root, 'wait.mjs');
  try {
    await writeFile(worker, 'process.stderr.write("private-canary"); process.stdin.resume(); setInterval(() => undefined, 1000);');
    const controller = new AbortController(); const pending = runLabProcess({}, { signal: controller.signal, deadline: Date.now() + 5000, maxBytes: 100, env: {}, worker: pathToFileURL(worker) }); controller.abort();
    await assert.rejects(pending, { code: 'cancelled' });
    await assert.rejects(runLabProcess({}, { signal: new AbortController().signal, deadline: Date.now() + 40, maxBytes: 100, env: {}, worker: pathToFileURL(worker) }), { code: 'deadline' });
    await writeFile(worker, 'process.stdout.write("x".repeat(101)); process.stdin.resume();');
    await assert.rejects(runLabProcess({}, { signal: new AbortController().signal, deadline: Date.now() + 5000, maxBytes: 100, env: {}, worker: pathToFileURL(worker) }), { code: 'response_size' });
    if (process.platform !== 'win32') {
      const ready = join(root, 'descendant-ready'); const marker = join(root, 'descendant-alive');
      const descendantProgram = `const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(ready)},'ready');setTimeout(()=>fs.writeFileSync(${JSON.stringify(marker)},'alive'),150);`;
      await writeFile(worker, `import {spawn} from 'node:child_process';const descendant=spawn(process.execPath,['-e',${JSON.stringify(descendantProgram)}],{stdio:'ignore'});descendant.on('exit',()=>process.exit(0));`);
      // Positive control proves the actual descendant would write after its ready handshake.
      await runLabProcess({}, { signal: new AbortController().signal, deadline: Date.now() + 5000, maxBytes: 100, env: {}, worker: pathToFileURL(worker) });
      assert.equal(await readFile(marker, 'utf8'), 'alive'); await rm(marker); await rm(ready);
      const tree = new AbortController();
      const stopped = assert.rejects(runLabProcess({}, { signal: tree.signal, deadline: Date.now() + 5000, maxBytes: 100, env: {}, worker: pathToFileURL(worker) }), { code: 'cancelled' });
      try {
        let acknowledged = false;
        for (let attempt = 0; attempt < 100; attempt += 1) {
          if (await readFile(ready, 'utf8').catch(() => null) === 'ready') { acknowledged = true; break; }
          await delay(10);
        }
        assert.equal(acknowledged, true);
      } finally { tree.abort(); }
      await stopped; await delay(250);
      await assert.rejects(readFile(marker), { code: 'ENOENT' });
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('same-issuer share classes retain separate prices and missing supplemental listing is explicit', () => {
  const snapshot = { source: { provider: 'massive' }, basis: { currency: 'USD', prices: 'split-only' }, selection: { ranked: [{ listingId: 'CLASSA', issuerId: 'issuer' }, { listingId: 'CLASSB', issuerId: 'issuer' }] }, series: [{ listingId: 'CLASSA', bars: [{ close: 10, state: 'final' }] }, { listingId: 'CLASSB', bars: [{ close: 11, state: 'provisional' }] }] };
  assert.equal(selectDailyListing(snapshot, 'CLASSA', 'issuer').series.bars[0].close, 10);
  assert.equal(selectDailyListing(snapshot, 'CLASSB', 'issuer').series.bars[0].state, 'provisional');
  assert.throws(() => selectDailyListing(snapshot, 'CLASSC', 'issuer'), { code: 'supplemental_listing_unsupported' });
});
test('one universe collection per job is shared across companies and remains immutable; failures never retry', async () => {
  let calls = 0;
  const snapshot = { source: { provider: 'massive' }, basis: { currency: 'USD', prices: 'split-only' }, selection: { ranked: [{ listingId: 'CLASSA', issuerId: 'issuer' }] }, series: [{ listingId: 'CLASSA', bars: [{ close: 10, state: 'final' }] }] };
  const session = new DailyResearchSession(async () => { calls += 1; return { id: contentDigest(snapshot), status: 'complete', snapshot, usage: { requests: 500, receivedBytes: 1, reservedBytes: 1, billedUsage: null }, release: 'a'.repeat(64) }; });
  await Promise.all([session.listing('CLASSA', 'issuer'), session.listing('CLASSA', 'issuer')]);
  await assert.rejects(session.listing('CLASSB', 'issuer'), { code: 'supplemental_listing_unsupported' }); assert.equal(calls, 1);
  assert.throws(() => { snapshot.series[0].bars[0].close = 11; }, TypeError);
  const failed = new DailyResearchSession(async () => { calls += 1; throw new Error('fixture-only'); });
  await assert.rejects(failed.snapshot()); await assert.rejects(failed.snapshot()); assert.equal(calls, 2);
});
test('pinned executable closure rejects drift before any provider invocation', async () => {
  const root = await temp();
  try {
    await mkdir(join(root, 'scripts')); await writeFile(join(root, 'scripts/daily-input.mjs'), ''); await writeFile(join(root, 'scripts/massive-feed.mjs'), ''); await writeFile(join(root, 'package.json'), '{}'); await writeFile(join(root, 'pnpm-lock.yaml'), 'synthetic');
    const pin = await pinFor(root); await verifyLabPin(root, pin);
    await writeFile(join(root, 'scripts/daily-input.mjs'), 'private-canary');
    await assert.rejects(verifyLabPin(root, pin), { code: 'lab_pin_drift' });
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('actual Massive manifest discovery is metered before bulk and grouped-session witnesses also reserve transport', { skip: !process.env.LAB_SOURCE_ROOT }, async () => {
  const root = process.env.LAB_SOURCE_ROOT!;
  const { massiveSource, massiveSessionReconciler } = await import(pathToFileURL(join(root, 'scripts/massive-feed.mjs')).href);
  const { fixtureSnapshot } = await import(pathToFileURL(join(root, 'scripts/daily-input.mjs')).href);
  const fixture = fixtureSnapshot(); const time = Date.parse('2026-04-23T12:00:00.000Z');
  const budget = new ReadBudget({ requests: 3, bytes: 20 * 1024 * 1024, deadline: Date.now() + 10000 });
  const paths: string[] = [];
  const fetcher: typeof fetch = async input => {
    const path = new URL(String(input)).pathname; paths.push(path);
    if (path === '/stocks/financials/v1/ratios') return Response.json({ status: 'OK', results: Array.from({ length: 500 }, (_unused, index) => ({ date: '2026-04-22', ticker: `SYN${index}`, cik: String(index + 1).padStart(10, '0'), market_cap: 10000 - index })) });
    if (path === '/v3/reference/tickers') return Response.json({ status: 'OK', results: Array.from({ length: 500 }, (_unused, index) => ({ active: true, type: 'CS', market: 'stocks', locale: 'us', currency_name: 'usd', primary_exchange: 'SYNTHETIC', ticker: `SYN${index}`, cik: String(index + 1).padStart(10, '0') })) });
    return Response.json({ status: 'OK', results: [{ type: 'exchange', mic: 'SYNTHETIC' }] });
  };
  const adapter = massiveSource({ schema: 1, session: '2026-04-22', calendar: fixture.calendar }, { key: 'synthetic-key', now: () => time, fetchImpl: budgetFetch(budget, new AbortController().signal, url => url.origin === 'https://api.massive.com', 5 * 1024 * 1024, fetcher) });
  await assert.rejects(adapter.manifest({ signal: new AbortController().signal }));
  assert.deepEqual(paths, ['/stocks/financials/v1/ratios', '/v3/reference/tickers', '/v3/reference/exchanges']);
  assert.equal(budget.usage().requests, 3);
  const witnessBudget = new ReadBudget({ requests: 2, bytes: 20 * 1024 * 1024, deadline: Date.now() + 10000 }); let witnesses = 0;
  const reconcile = massiveSessionReconciler(['2026-04-21', '2026-04-22'], { key: 'synthetic-key', signal: new AbortController().signal, fetchImpl: budgetFetch(witnessBudget, new AbortController().signal, () => true, 5 * 1024 * 1024, async () => { witnesses += 1; return Response.json({ status: 'OK', adjusted: true, resultsCount: 0, results: [] }); }) });
  await assert.rejects(reconcile('SYNTHETIC', [{ day: '2026-04-20', open: 1, high: 2, low: 1, close: 2, volume: 1 }, { day: '2026-04-21', open: 2, high: 3, low: 2, close: 3, volume: 1 }]));
  assert.equal(witnesses, 2); assert.equal(witnessBudget.usage().requests, 2);
});
test('actual source-pinned Lab fixture traverses the existing collector worker with zero provider calls', { skip: !process.env.LAB_SOURCE_ROOT }, async () => {
  const root = process.env.LAB_SOURCE_ROOT!; const pin = await pinFor(root);
  const rights: Rights = { reference: 'synthetic-only', provider: 'massive', privateCompute: true, privateCache: true, retainUntil: '2099-01-01T00:00:00.000Z', derivedText: { x: false, bluesky: false }, image: { x: false, bluesky: false } };
  const result = await collectLabDaily({ root, pin, input: { session: '2026-01-30' }, labRights: null, rights, limits: { requests: 1, bytes: 5 * 1024 * 1024, deadline: Date.now() + 10000 }, signal: new AbortController().signal, key: '', synthetic: true });
  assert.ok(['complete', 'partial'].includes(String(result.status))); assert.deepEqual(result.usage, { requests: 0, receivedBytes: 0, reservedBytes: 0, billedUsage: null });
  assert.equal(contentDigest(result.snapshot), result.id);
});
