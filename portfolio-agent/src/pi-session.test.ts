import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { InMemoryCredentialStore } from '@earendil-works/pi-ai';
import { setTimeout as delay } from 'node:timers/promises';
import { runResearch } from './runner.ts';
import { PI_ROUTE } from './model-route.ts';
import { runnerFixture, syntheticResponses } from '../test/runner-fixture.ts';

async function actualRuntime() {
  const credentials = new InMemoryCredentialStore();
  await credentials.modify('openai', async () => ({ type: 'oauth', access: 'synthetic-transport-canary', refresh: 'synthetic-refresh-only', expires: Date.now() + 600000 }));
  return ModelRuntime.create({ credentials, modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
}
test('actual Pi SDK Responses adapter uses ONLY injected host fetch, exact route/auth and raw provider identity', async () => {
  const fixture = await runnerFixture(); let calls = 0; const originalFetch = globalThis.fetch;
  try {
    const runtime = await actualRuntime();
    const fetcher: typeof fetch = async (input, init) => {
      calls += 1;
      assert.equal(String(input), 'https://api.openai.com/v1/responses'); assert.equal(init?.redirect, 'error');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer synthetic-transport-canary');
      assert.equal(init?.signal?.aborted, false);
      const body: unknown = JSON.parse(String(init?.body)); assert.ok(body && typeof body === 'object');
      assert.equal(Reflect.get(body, 'model'), PI_ROUTE.model); assert.equal(Reflect.get(body, 'stream'), true);
      assert.equal(String(init?.body).includes('synthetic-transport-canary'), false);
      return syntheticResponses(JSON.stringify(fixture.result()));
    };
    const output = await runResearch(fixture.request, { ...fixture.host, pi: { ...fixture.host.pi, runtime, fetcher } });
    assert.equal(output.jobId, fixture.request.jobId); assert.equal(calls, 1); assert.equal(globalThis.fetch, originalFetch);
    const checkpoints = JSON.stringify(fixture.checkpoints); assert.match(checkpoints, /"servedModel":"matched"/); assert.equal(checkpoints.includes('synthetic-transport-canary'), false); assert.equal(checkpoints.includes('synthetic-refresh-only'), false);
  } finally { await fixture.cleanup(); }
});
test('actual injected-fetch SDK route preserves quota redaction and refuses missing/different raw identity without fallback', async () => {
  for (const mode of ['quota', 'uncaptured', 'mismatch', 'host-route']) {
    const fixture = await runnerFixture(); let calls = 0;
    try {
      const runtime = await actualRuntime();
      if (mode === 'host-route') { const getModel = runtime.getModel.bind(runtime); runtime.getModel = (provider, modelId) => { const selected = getModel(provider, modelId); return selected ? { ...selected, baseUrl: 'https://synthetic-forbidden.invalid/v1' } : selected; }; }
      const fetcher: typeof fetch = async () => { calls += 1; return mode === 'quota' ? new Response('synthetic-secret-body https://secret.invalid/key', { status: 429 }) : syntheticResponses(JSON.stringify(fixture.result()), mode === 'uncaptured' ? null : 'synthetic-wrong-model'); };
      await assert.rejects(runResearch(fixture.request, { ...fixture.host, pi: { ...fixture.host.pi, runtime, fetcher } }), new RegExp(mode === 'host-route' ? 'route_unsupported' : mode === 'quota' ? 'quota_exhausted' : mode === 'uncaptured' ? 'model_uncaptured' : 'model_mismatch'));
      assert.equal(calls, mode === 'host-route' ? 0 : 1); const checkpoints = JSON.stringify(fixture.checkpoints); assert.equal(checkpoints.includes('secret-body'), false); assert.equal(checkpoints.includes('secret.invalid'), false); assert.equal(checkpoints.includes('synthetic-transport-canary'), false);
    } finally { await fixture.cleanup(); }
  }
});
test('actual injected-fetch SDK abort reaches host transport, records incomplete, and late transport rejection cannot commit', async () => {
  const fixture = await runnerFixture(); const controller = new AbortController(); let invoked = false; let observedAbort = false; let commits = 0;
  try {
    const runtime = await actualRuntime();
    const fetcher: typeof fetch = async (_input, init) => {
      invoked = true; init?.signal?.addEventListener('abort', () => { observedAbort = true; }, { once: true });
      controller.abort(); await delay(80); throw new Error('synthetic late secret transport rejection');
    };
    await assert.rejects(runResearch(fixture.request, { ...fixture.host, signal: controller.signal, commit: async () => { commits += 1; }, pi: { ...fixture.host.pi, runtime, fetcher } }), /deadline_or_cancelled|cleanup_unknown/);
    await delay(100); assert.equal(invoked, true); assert.equal(observedAbort, true); assert.equal(commits, 0); assert.match(JSON.stringify(fixture.checkpoints), /unknown_requires_supervisor/); assert.equal(JSON.stringify(fixture.checkpoints).includes('late secret'), false);
  } finally { await fixture.cleanup(); }
});
