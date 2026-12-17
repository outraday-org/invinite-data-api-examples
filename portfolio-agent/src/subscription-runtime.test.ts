import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { subscriptionRuntime } from './subscription-runtime.ts';
import { runnerFixture, hash, isolation, inspection } from '../test/runner-fixture.ts';
import { PI_ENDPOINT } from './model-route.ts';
import { subscriptionFetch } from './pi-session.ts';

test('actual installed runtime freshly inspects ONLY isolated Anthropic api_key file; runtime/wrong-provider injection refused', async () => {
  const fixture = await runnerFixture();
  try {
    const authDir = join(fixture.root, 'auth'); const agentDir = join(fixture.root, 'workspace'); await mkdir(authDir, { mode: 0o700 }); await mkdir(agentDir, { mode: 0o700 });
    const file = join(authDir, 'auth.json'); await writeFile(file, JSON.stringify({ anthropic: { type: 'api_key', key: 'synthetic-anthropic-only' } }), { mode: 0o600 });
    const prepared = await subscriptionRuntime({ release: hash, authDir, cwd: agentDir, agentDir, supervisor: isolation, signal: fixture.host.signal, consent: async () => inspection().consent, capabilities: fixture.host.pi.capabilities, identityWitness: 'matched' });
    assert.equal((await prepared.inspect()).credentials.source, 'api_key');
    await prepared.runtime.setRuntimeApiKey('anthropic', 'synthetic-key-only'); await assert.rejects(prepared.inspect(), /api_key_injection/); await prepared.runtime.removeRuntimeApiKey('anthropic');
    await writeFile(file, JSON.stringify({ openai: { type: 'oauth', access: 'synthetic-only', refresh: 'synthetic-only', expires: Date.now() + 600000 } })); await assert.rejects(prepared.inspect(), /credential_unverified/);
    await chmod(file, 0o644); await assert.rejects(prepared.inspect(), /auth_home_unsafe/);
  } finally { await fixture.cleanup(); }
});
test('actual supported fetch hook sanitizes quota, login and permission; no retries, URL/error retention or redirects', async () => {
  for (const [status, code] of [[429, 'quota_exhausted'], [401, 'login_expired'], [403, 'permission_refused']] as const) {
    let calls = 0; let failure: Error | undefined;
    const fetcher = subscriptionFetch(new AbortController().signal, error => { failure = error; }, async () => { calls += 1; return new Response('untrusted secret canary', { status }); });
    await assert.rejects(fetcher(PI_ENDPOINT), new RegExp(code)); assert.equal(calls, 1); assert.equal(failure?.message, code);
    await assert.rejects(fetcher('https://invalid.test/key?secret=canary'), /route_unsupported/); assert.equal(calls, 1); assert.equal(failure?.message.includes('canary'), false);
  }
});
