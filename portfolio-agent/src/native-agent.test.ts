import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { labEnvironment } from './tools/process-supervisor.ts';
import { nativeInteractive, runNativeResearch } from './native-agent.ts';
import { runnerFixture } from '../test/runner-fixture.ts';
import { makePiSession } from './pi-session.ts';
import { domainTools, loadMethodology } from './native-extension.ts';
test('harmless actual preflight refuses before auth/model/browser access; no fake successful job', async () => {
  await new Promise<void>((accept, reject) => execFile(process.execPath, [fileURLToPath(new URL('./native-agent.ts', import.meta.url))], { env: labEnvironment(), timeout: 10000 }, (error, stdout, stderr) => {
    try { assert.ok(error); assert.equal(Reflect.get(error!, 'code'), 2); assert.deepEqual(JSON.parse(stdout), { status: 'blocked', code: 'trusted_supervisor_and_owner_readiness_required', providerCalls: 0 }); assert.equal(stderr, ''); accept(); } catch (failure) { reject(failure); }
  }));
});
test('native boundary precedes actual SDK UI/runtime construction and is not an environment authorization override', async () => {
  const source = await readFile(new URL('./native-agent.ts', import.meta.url), 'utf8');
  const boundary = source.indexOf('  requireNativeCommandBoundary();');
  assert.ok(boundary > 0 && boundary < source.indexOf('new AgentSessionRuntime(') && boundary < source.indexOf('new InteractiveMode('));
  assert.match(source, /export function requireNativeCommandBoundary\(\): void \{ throw new RunnerRefusal\('native_sdk_command_boundary_unavailable'\); \}/u);
  assert.doesNotMatch(source, /(?:PI_NATIVE_ALLOW|nativeBoundaryVerified|allowNativeCommands)/u);
  const fixture = await runnerFixture();
  try {
    await assert.rejects(runNativeResearch(fixture.request, new Proxy(fixture.host, { get() { throw new Error('synthetic-unexpected-runner-host-access'); } })), /native_sdk_command_boundary_unavailable/);
    assert.equal(fixture.seen.length, 0); assert.equal(fixture.checkpoints.length, 0);
  } finally { await fixture.cleanup(); }
});
test('native interactive fails at the explicit SDK command-boundary CODE gate before UI startup', async () => {
  const fixture = await runnerFixture(); try { const domain = domainTools(fixture.host.tools, fixture.host.signal); const prepared = await makePiSession(fixture.host.pi, domain, await loadMethodology(fixture.host.skillHash), 'synthetic', fixture.host.signal); try { await assert.rejects(nativeInteractive(new Proxy(prepared, { get() { throw new Error('synthetic-unexpected-native-startup-access'); } }), 'synthetic', []), /native_sdk_command_boundary_unavailable/); assert.equal(fixture.seen.length, 0); } finally { await prepared.close(); } } finally { await fixture.cleanup(); }
});
