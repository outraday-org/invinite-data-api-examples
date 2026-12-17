import test from 'node:test';
import assert from 'node:assert/strict';
import { ReadBudget, budgetFetch } from './budget.ts';
const signal = () => new AbortController().signal;
const limits = () => ({ requests: 4, bytes: 1024, deadline: Date.now() + 10000 });
test('reserves actual transport calls before manifest/discovery, releases to actual bytes and keeps billed usage unknown', async () => {
  const budget = new ReadBudget(limits()); let requests = 0;
  const read = budgetFetch(budget, signal(), url => url.origin === 'https://example.test', 512, async () => { requests += 1; return new Response('123'); });
  await read('https://example.test/manifest'); await read('https://example.test/universe'); await read('https://example.test/grouped'); await read('https://example.test/prices');
  await assert.rejects(read('https://example.test/bulk'), { code: 'read_budget' });
  assert.equal(requests, 4); assert.deepEqual(budget.usage(), { requests: 4, receivedBytes: 12, reservedBytes: 12, billedUsage: null });
});
test('concurrent reservations cannot overspend bytes', () => {
  const budget = new ReadBudget(limits()); const first = budget.reserve(700);
  assert.throws(() => budget.reserve(700), { code: 'read_budget' }); first.consume(100); first.close();
  assert.doesNotThrow(() => budget.reserve(700));
});
test('known auth, entitlement, quota, rate and timeout remain distinct without retries or secrets', async () => {
  for (const [status, code] of [[401, 'authentication'], [403, 'entitlement'], [402, 'quota'], [429, 'rate_limit'], [504, 'timeout']] as const) {
    const budget = new ReadBudget(limits()); let calls = 0;
    const read = budgetFetch(budget, signal(), () => true, 512, async () => { calls += 1; return new Response('private-canary', { status }); });
    await assert.rejects(read('https://example.test'), error => error instanceof Error && error.message === code && !error.message.includes('canary'));
    assert.equal(calls, 1);
  }
});
test('endpoint, redirect and streaming size restrictions hold before JSON parsing', async () => {
  const read = budgetFetch(new ReadBudget(limits()), signal(), url => url.origin === 'https://example.test', 10, async () => new Response('x'.repeat(11)));
  await assert.rejects(read('https://other.test'), { code: 'endpoint_refused' });
  await assert.rejects(read('https://user:secret@example.test'), { code: 'endpoint_refused' });
  await assert.rejects(read('https://example.test'), { code: 'response_size' });
  const redirect = budgetFetch(new ReadBudget(limits()), signal(), () => true, 512, async () => new Response(null, { status: 302 }));
  await assert.rejects(redirect('https://example.test'), { code: 'redirect_refused' });
});
test('cancellation/deadline reaches pending transport and errors contain no upstream details', async () => {
  const run = new AbortController(); const started = Promise.withResolvers<void>();
  const read = budgetFetch(new ReadBudget(limits()), run.signal, () => true, 512, async (_input, init) => { started.resolve(); await new Promise<void>(done => init!.signal!.addEventListener('abort', () => done(), { once: true })); throw new Error('private-canary'); });
  const pending = read('https://example.test'); await started.promise; run.abort(); await assert.rejects(pending, { code: 'cancelled' });
  const budget = new ReadBudget({ ...limits(), deadline: Date.now() + 20 });
  const deadline = budgetFetch(budget, signal(), () => true, 512, async (_input, init) => { await new Promise<void>(done => init!.signal!.addEventListener('abort', () => done(), { once: true })); throw new Error('private-canary'); });
  const hold = setTimeout(() => undefined, 1000);
  try { await assert.rejects(deadline('https://example.test'), { code: 'deadline' }); } finally { clearTimeout(hold); }
});
test('deadline independently bounds ignored fetch and body cancellation signals', async () => {
  const hold = setTimeout(() => undefined, 1000);
  try {
    const stalledFetch = budgetFetch(new ReadBudget({ ...limits(), deadline: Date.now() + 20 }), signal(), () => true, 512, () => new Promise<Response>(() => undefined));
    await assert.rejects(stalledFetch('https://example.test'), { code: 'deadline' });
    const stalledBody = budgetFetch(new ReadBudget({ ...limits(), deadline: Date.now() + 20 }), signal(), () => true, 512, async () => new Response(new ReadableStream({ pull: () => new Promise<void>(() => undefined), cancel: () => new Promise<void>(() => undefined) })));
    await assert.rejects(stalledBody('https://example.test'), { code: 'deadline' });
  } finally { clearTimeout(hold); }
});
