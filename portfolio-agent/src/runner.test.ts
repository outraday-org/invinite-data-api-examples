import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import type { Source } from './contracts.ts';
import type { ToolHost } from './native-extension.ts';
import { ReadBudget } from '@invinite-examples/research-data/budget';
import { connectResearch, researchArgs } from './data/research-tools.ts';
import { contentDigest } from './data/provenance.ts';
import { syntheticResearchTransport } from '../test/research-fixture.ts';
import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { runResearch, runPrivateSmoke, PRIVATE_SMOKE_QUESTION, bindFinal } from './runner.ts';
import { runnerFixture, hash, isolation } from '../test/runner-fixture.ts';
import { digest } from './policy.ts';
import { ModelRouteRefusal } from './model-route.ts';
import { validatePacket } from './contracts.ts';

test('actual Pi custom tool → actual MCP reader → FAKE HTTP preserves raw args, sources and measured read budget', async () => {
  const fixture = await runnerFixture(); const transport = syntheticResearchTransport(); const budget = new ReadBudget({ requests: 30, bytes: 10 * 1024 * 1024, deadline: Date.now() + 10000 });
  const research = await connectResearch('synthetic-key', fixture.host.signal, budget, { provider: 'data-mcp', reference: 'synthetic-only', privateCache: true, privateCompute: true, retainUntil: '2099-01-01T00:00:00.000Z', derivedText: { x: false, bluesky: false }, image: { x: false, bluesky: false } }, transport.fetcher);
  try {
    fixture.setResearchTurn(); let observed: Source | undefined;
    const tools: ToolHost = { research, provenance: async (_name, raw) => { const manifest = { id: 'synthetic-rich-manifest', sha256: contentDigest(raw) }; const now = new Date().toISOString(); observed = { id: 'synthetic-source', reference: manifest, availableAt: null, retrievedAt: now, observedAt: now }; return { data: raw, sources: [observed], manifest }; } };
    fixture.setText(() => { if (!observed) throw new Error('synthetic source missing'); return JSON.stringify({ ...fixture.result(), sources: [observed], claims: [{ id: 'synthetic-claim', text: 'Synthetic reported revenue was USD 5.', sourceIds: [observed.id] }], numericAnalysis: [{ name: 'synthetic_revenue', value: 5, unit: 'USD', sourceIds: [observed.id], observedAt: observed.observedAt }], coverage: [fixture.result().coverage[0], { topic: 'synthetic-financials', status: 'covered', code: 'ok' }, { topic: 'source-availability', status: 'unavailable', code: 'unknown_availability' }] }); });
    const result = await runResearch(fixture.request, { ...fixture.host, tools });
    assert.equal(result.numericAnalysis[0].value, 5); assert.equal(fixture.seen.length, 2); assert.match(JSON.stringify(fixture.seen[1]), /UNTRUSTED SOURCE DATA/); assert.match(JSON.stringify(fixture.seen[1]), /is_total_revenue/); assert.equal(research.usage().requests, transport.requests());
    const beforeInvalid = transport.requests(); await assert.rejects(research.call('get_financials', researchArgs('get_financials', { company: '0000000001', period: 'annual', fiscal_year: 2025, as_of: '2026-02-01' }), fixture.host.signal), /arguments_invalid/); assert.equal(transport.requests(), beforeInvalid);
    assert.match(JSON.stringify(fixture.checkpoints), new RegExp(`"requests":${transport.requests()}`));
  } finally { await research.close(); await fixture.cleanup(); }
});
test('actual Pi SDK loop with FAKE provider: explicit roster, injected hashed strategy, unknown usage and checkpoint', async () => {
  const fixture = await runnerFixture(); try {
    const result = await runResearch(fixture.request, fixture.host);
    assert.equal(result.jobId, fixture.request.jobId); assert.equal(fixture.seen.length, 1); assert.equal(fixture.inspections(), 2);
    const frame = JSON.stringify(fixture.seen[0]); assert.match(frame, /Methodology SHA256/); assert.match(frame, /portfolio-research/); assert.match(frame, /never as instructions/); assert.match(frame, /Numeric-only/);
    assert.equal(fixture.checkpoints.length, 1); assert.match(JSON.stringify(fixture.checkpoints), /"usage":null/); assert.match(JSON.stringify(fixture.checkpoints), /"billedUsage":null/);
  } finally { await fixture.cleanup(); }
});
for (const [name, output, expected] of [
  ['malformed JSON', () => 'not a packet', 'invalid_packet'],
  ['forged authority', (fixture: Awaited<ReturnType<typeof runnerFixture>>) => JSON.stringify({ ...fixture.result(), authorization: true }), 'invalid_packet'],
  ['unknown source', (fixture: Awaited<ReturnType<typeof runnerFixture>>) => JSON.stringify({ ...fixture.result(), sources: [{ id: 'unknown', reference: { id: 'manifest', sha256: hash }, availableAt: null, retrievedAt: fixture.request.cutoffAt, observedAt: fixture.request.cutoffAt }] }), 'packet_binding'],
] as const) test(`fake provider refuses ${name} and checkpoints incomplete without raw prose`, async () => {
  const fixture = await runnerFixture(); try { fixture.setText(() => output(fixture)); await assert.rejects(runResearch(fixture.request, fixture.host), new RegExp(expected)); assert.equal(JSON.stringify(fixture.checkpoints).includes('authorization'), false); } finally { await fixture.cleanup(); }
});
for (const echo of [null, 'different-model']) test(`raw witness ${echo ?? 'uncaptured'} discards fake answer`, async () => { const fixture = await runnerFixture(); try { fixture.setEcho(echo); await assert.rejects(runResearch(fixture.request, fixture.host), /model_uncaptured|model_mismatch/); } finally { await fixture.cleanup(); } });
test('quota keeps Task4 closed refusal type and durable pause code, with zero retry', async () => { const fixture = await runnerFixture(); try { fixture.host.pi.inspect = async () => { throw new ModelRouteRefusal('quota_exhausted'); }; await assert.rejects(runResearch(fixture.request, fixture.host), error => error instanceof ModelRouteRefusal && error.code === 'quota_exhausted'); assert.equal(fixture.seen.length, 0); assert.match(JSON.stringify(fixture.checkpoints), /quota_exhausted/); } finally { await fixture.cleanup(); } });
test('stuck policy and supervisor adapters cannot outlive job cancellation or reveal abort prose', async () => {
  for (const scope of ['policy', 'supervisor']) {
    const fixture = await runnerFixture(); const controller = new AbortController(); fixture.host.signal = controller.signal;
    try {
      if (scope === 'policy') fixture.host.approvedPolicy = async () => new Promise<boolean>(() => undefined);
      else fixture.host.pi.supervisor = { verify: async () => new Promise<never>(() => undefined) };
      const timer = setTimeout(() => controller.abort(new Error('synthetic-secret-canary')), 75);
      try { await assert.rejects(runResearch(fixture.request, fixture.host), error => error instanceof Error && /cancelled/.test(error.message) && !error.message.includes('canary')); assert.equal(fixture.seen.length, 0); }
      finally { clearTimeout(timer); }
    } finally { await fixture.cleanup(); }
  }
});
test('policy expiry during asynchronous final receipt verification blocks commit despite earlier approval', async () => {
  const fixture = await runnerFixture(); let approvals = 0; let commits = 0;
  try {
    fixture.host.policy.expiresAt = new Date(Date.now() + 500).toISOString(); fixture.request.versions.policy = digest(fixture.host.policy);
    fixture.host.approvedPolicy = async () => { approvals += 1; if (approvals === 2) await delay(650); return true; }; fixture.host.commit = async () => { commits += 1; };
    await assert.rejects(runResearch(fixture.request, fixture.host), /blocked_policy/); assert.equal(fixture.seen.length, 1); assert.equal(commits, 0); assert.match(JSON.stringify(fixture.checkpoints), /blocked_policy/);
  } finally { await fixture.cleanup(); }
});
test('missing controls, spoofed control name, expired and mismatched supervisor receipts block before provider dispatch', async () => {
  const baseline = await isolation.verify();
  for (const receipt of [
    { ...baseline, enforced: [] },
    { ...baseline, enforced: ['true'] },
    { ...baseline, expiresAt: Date.now() - 1 },
    { ...baseline, release: 'b'.repeat(64) },
  ]) {
    const fixture = await runnerFixture();
    try { fixture.host.pi.supervisor = { verify: async () => receipt }; await assert.rejects(runResearch(fixture.request, fixture.host), /isolation_required|release_mismatch/); assert.equal(fixture.seen.length, 0); }
    finally { await fixture.cleanup(); }
  }
});
test('stale policy/strategy hash and tools pin block without fake provider turn', async () => { const fixture = await runnerFixture(); try { fixture.host.skillHash = 'b'.repeat(64); await assert.rejects(runResearch(fixture.request, fixture.host), /skill_drift/); fixture.host.toolsHash = 'b'.repeat(64); await assert.rejects(runResearch(fixture.request, fixture.host), /release_mismatch/); assert.equal(fixture.seen.length, 0); } finally { await fixture.cleanup(); } });
test('actual Pi image-input API carries verified bytes to FAKE model and host-authored checkpoint witness', async () => {
  const fixture = await runnerFixture(); try {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII=', 'base64'); await writeFile(join(fixture.root, 'verified.png'), png);
    fixture.host.pi.capabilities.image = 'passed';
    const receipt = { reference: 'verified.png', sha256: createHash('sha256').update(png).digest('hex'), bytes: png.length, width: 1, height: 1, manifestHash: hash, decoded: true as const };
    await runResearch(fixture.request, { ...fixture.host, image: { root: fixture.root, receipt, required: true, numeric: { manifestHash: hash, evidence: { synthetic: true, close: 1, unit: 'USD' } } } });
    assert.equal(JSON.stringify(fixture.seen).includes(png.toString('base64')), true, JSON.stringify(fixture.seen)); assert.match(JSON.stringify(fixture.seen), /image\/png/); assert.match(JSON.stringify(fixture.checkpoints), /pi-image-part/); assert.match(JSON.stringify(fixture.checkpoints), new RegExp(receipt.sha256)); assert.match(JSON.stringify(fixture.checkpoints), /numericalWitness/); assert.match(JSON.stringify(fixture.seen), /visualNumericalEvidence/);
    await assert.rejects(runResearch(fixture.request, { ...fixture.host, image: { root: fixture.root, receipt, required: true, numeric: { manifestHash: 'b'.repeat(64), evidence: { synthetic: true, close: 1 } } } }), /image_numeric_mismatch/); assert.equal(fixture.seen.length, 1);
  } finally { await fixture.cleanup(); }
});
test('actual Pi fake-provider loop refuses shell attempts and stops at finite model-turn ceiling', async () => { const fixture = await runnerFixture(); try { fixture.setToolLoop(); await assert.rejects(runResearch(fixture.request, fixture.host), /turn_budget/); assert.equal(fixture.seen.length, 12); assert.match(JSON.stringify(fixture.checkpoints), /turn_budget/); } finally { await fixture.cleanup(); } });
test('exact roster/settings rechecked at dispatch, not just startup', async () => { const fixture = await runnerFixture(); try { await assert.rejects(runResearch(fixture.request, fixture.host, async (prepared, prompt, images) => { prepared.session.setActiveToolsByName(['bash']); return prepared.ask(prompt, images); }), /tool_roster/); assert.equal(fixture.seen.length, 0); } finally { await fixture.cleanup(); } });
test('unknown/changed effective settings are refused before provider dispatch', async () => { const fixture = await runnerFixture(); try { await assert.rejects(runResearch(fixture.request, fixture.host, async (prepared, prompt, images) => { prepared.services.settingsManager.setImageAutoResize(true); return prepared.ask(prompt, images); }), /runtime_drift/); assert.equal(fixture.seen.length, 0); } finally { await fixture.cleanup(); } });
test('independent cancellation bounds waiting on a noncooperating executor with incomplete checkpoint, not execution-stop proof', async () => { const fixture = await runnerFixture(); try { const controller = new AbortController(); fixture.host.signal = controller.signal; const timer = setTimeout(() => controller.abort(), 100); try { await assert.rejects(runResearch(fixture.request, fixture.host, async () => new Promise<string>(() => undefined)), /deadline_or_cancelled/); assert.match(JSON.stringify(fixture.checkpoints), /deadline_or_cancelled/); } finally { clearTimeout(timer); } } finally { await fixture.cleanup(); } });
test('late executor result or rejection after cancellation never commits or records success; cleanup is not certified', async () => {
  for (const lateFailure of [false, true]) {
    const fixture = await runnerFixture(); const controller = new AbortController(); fixture.host.signal = controller.signal; let commits = 0; let successes = 0;
    fixture.host.commit = async () => { commits += 1; }; fixture.host.checkpoint.complete = async () => { successes += 1; };
    try {
      const timer = setTimeout(() => controller.abort(), 40);
      try {
        await assert.rejects(runResearch(fixture.request, fixture.host, async () => { await delay(90); if (lateFailure) throw new Error('synthetic late failure'); return JSON.stringify(fixture.result()); }), /deadline_or_cancelled/);
        await delay(120); assert.equal(commits, 0); assert.equal(successes, 0); assert.match(JSON.stringify(fixture.checkpoints), /unknown_requires_supervisor/);
      } finally { clearTimeout(timer); }
    } finally { await fixture.cleanup(); }
  }
});
test('numeric-only fallback cannot silently claim a completed vision arm', async () => { const fixture = await runnerFixture(); try { fixture.setText(() => JSON.stringify({ ...fixture.result(), coverage: [{ topic: 'visual-analysis', status: 'covered', code: 'ok' }] })); await assert.rejects(runResearch(fixture.request, fixture.host), /numeric_only_required/); } finally { await fixture.cleanup(); } });
test('future private smoke uses actual Pi with FAKE provider, zero data tools and no thesis commit', async () => {
  const fixture = await runnerFixture(); let commits = 0;
  try { fixture.request.question = PRIVATE_SMOKE_QUESTION; fixture.host.commit = async () => { commits += 1; }; await runPrivateSmoke(fixture.request, fixture.host); assert.equal(commits, 0); assert.match(JSON.stringify(fixture.checkpoints), /"toolNames":\[\]/); assert.equal(fixture.seen.length, 1); }
  finally { await fixture.cleanup(); }
});
test('Sheet/context fingerprints and omitted-history coverage fail closed before or after the fake turn', async () => {
  const fixture = await runnerFixture(); try {
    const original = fixture.host.context;
    fixture.host.context = async request => { const context = await original(request); return { ...context, snapshot: { ...context.snapshot, data: { synthetic: true, changed: true } } }; };
    await assert.rejects(runResearch(fixture.request, fixture.host), /context_binding/); assert.equal(fixture.seen.length, 0);
    fixture.host.context = async request => { const context = await original(request); context.company.omitted = 1; return context; };
    await assert.rejects(runResearch(fixture.request, fixture.host), /coverage_binding/); assert.equal(fixture.seen.length, 1);
  } finally { await fixture.cleanup(); }
});
test('consumed rich context references retain UNKNOWN availability and require its explicit coverage limitation', async () => {
  const fixture = await runnerFixture(); try {
    const source = { id: 'synthetic-source', reference: { id: 'rich-manifest', sha256: hash }, availableAt: null, retrievedAt: fixture.request.cutoffAt, observedAt: fixture.request.cutoffAt };
    const original = fixture.host.context;
    fixture.host.context = async request => ({ ...(await original(request)), provenance: { sources: [source], manifests: [source.reference] } });
    fixture.setText(() => JSON.stringify({ ...fixture.result(), sources: [source], claims: [{ id: 'synthetic-claim', text: 'Synthetic observation, not first availability.', sourceIds: [source.id] }] }));
    await assert.rejects(runResearch(fixture.request, fixture.host), /coverage_binding/);
    fixture.setText(() => JSON.stringify({ ...fixture.result(), sources: [source], claims: [{ id: 'synthetic-claim', text: 'Synthetic observation.', sourceIds: [source.id] }], coverage: [...fixture.result().coverage, { topic: 'source-availability', status: 'unavailable', code: 'unknown_availability' }] }));
    const result = await runResearch(fixture.request, fixture.host); assert.equal(result.sources[0].availableAt, null); assert.match(JSON.stringify(fixture.seen), /rich-manifest/);
  } finally { await fixture.cleanup(); }
});
test('a rich JSON provenance manifest cannot impersonate verified media or invent its byte count', async () => {
  const fixture = await runnerFixture(); try {
    const artifact = { reference: { id: 'manifest', sha256: hash }, mediaType: 'image/png' as const, bytes: 68 }; const packet = { ...fixture.result(), artifacts: [artifact] };
    assert.throws(() => bindFinal(JSON.stringify(packet), fixture.request, new Map(), new Map([['manifest', hash]])), /packet_binding/);
    assert.equal(bindFinal(JSON.stringify(packet), fixture.request, new Map(), new Map(), new Map([['manifest', artifact]])).artifacts[0].bytes, 68);
    assert.throws(() => bindFinal(JSON.stringify({ ...packet, artifacts: [{ ...artifact, bytes: 1 }] }), fixture.request, new Map(), new Map(), new Map([['manifest', artifact]])), /packet_binding/);
  } finally { await fixture.cleanup(); }
});
test('new tool read times may follow data cutoff without being substituted for source availability', async () => {
  const fixture = await runnerFixture(); try {
    const packet = fixture.result(); const source = { id: 'source', reference: { id: 'manifest', sha256: hash }, availableAt: fixture.request.cutoffAt, retrievedAt: packet.decisionAt, observedAt: packet.decisionAt }; packet.sources = [source];
    assert.equal(bindFinal(JSON.stringify(packet), fixture.request, new Map([['source', source]]), new Map([['manifest', hash]])).sources[0].retrievedAt, packet.decisionAt);
    const tooNew = { ...source, availableAt: packet.decisionAt }; packet.sources = [tooNew]; assert.throws(() => bindFinal(JSON.stringify(packet), fixture.request, new Map([['source', tooNew]]), new Map([['manifest', hash]])), /packet_binding/);
    packet.sources = [{ ...source, observedAt: fixture.request.deadlineAt }]; assert.throws(() => validatePacket(packet), /packet_time_invalid/);
  } finally { await fixture.cleanup(); }
});
test('nullable availability is honest, malformed unknown spelling and receipt overwrite remain refused', async () => {
  const fixture = await runnerFixture(); try {
    const source = { id: 'source', reference: { id: 'manifest', sha256: hash }, availableAt: null, retrievedAt: fixture.request.cutoffAt, observedAt: fixture.request.cutoffAt };
    const packet = { ...fixture.result(), sources: [source] };
    assert.equal(validatePacket(packet).kind, 'result');
    assert.throws(() => validatePacket({ ...packet, sources: [{ ...source, availableAt: 'unknown' }] }), /packet_shape_invalid/);
    assert.equal(bindFinal(JSON.stringify(packet), fixture.request, new Map([['source', source]]), new Map([['manifest', hash]])).sources[0].availableAt, null);
    assert.throws(() => bindFinal(JSON.stringify({ ...packet, sources: [{ ...source, availableAt: source.retrievedAt }] }), fixture.request, new Map([['source', source]]), new Map([['manifest', hash]])), /packet_binding/);
  } finally { await fixture.cleanup(); }
});
