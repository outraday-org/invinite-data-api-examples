import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, createConnection } from 'node:net';
import { generateKeyPairSync } from 'node:crypto';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fixedProcess } from './tools/process-supervisor.ts';
import { runnerFixture, hash } from '../test/runner-fixture.ts';
import { fixture as memoryFixture, entity, source, claim, T1 } from './memory/memory-fixture.ts';
import { loadMethodology } from './native-extension.ts';
import { createRemoteRunnerHost, runRemoteResearch, type ResearchExchange } from './runner-host.ts';
import { remoteResearchService } from './research-remote-service.ts';
import { RESEARCH_WIRE, RESEARCH_WIRE_BYTES, wireEncode, wireDecode, decodeCompanyContext, decodeResearchCall, signResearchAnswer, verifyResearchAnswer, checkProjection, type ResearchBinding, type ResearchCall } from './research-protocol.ts';
import { digest, record } from './policy.ts';
import { currentLifecycle, companyContext } from './memory/company-context.ts';
import { lifecycleRefs, EARNINGS_TOPICS } from './memory/lifecycle.ts';
import { paperResearchPlanFixture } from './paper/proposal-fixture.ts';

async function setup() {
  const memory = memoryFixture(); const fixture = await runnerFixture();
  fixture.request.identity.entityKey = entity;
  memory.setTime(fixture.request.cutoffAt); memory.store.appendEvidence([source(), claim()]);
  const methodology = await loadMethodology(fixture.host.skillHash);
  const binding: ResearchBinding = { request: fixture.request, head: null, listingId: 'synthetic-listing', skillHash: fixture.host.skillHash, packetContractHash: methodology.packetContractHash };
  const keys = generateKeyPairSync('ed25519'); let authorized = true;
  const projection = fixture.host.context;
  const service = remoteResearchService({ store: memory.store, binding, policy: fixture.host.policy, claimEvents: new Map([['packet-claim', 'claim:one']]), signingKey: keys.privateKey, authorize: async (_operation, incoming, signal) => { signal.throwIfAborted(); assert.equal(digest(incoming), digest(binding)); if (!authorized) throw new Error('synthetic denied private details'); }, projections: async request => { const value = await projection(request); return { snapshot: value.snapshot, posts: value.posts, provenance: value.provenance }; } });
  return { memory, fixture, binding, keys, service, revoke: () => { authorized = false; }, cleanup: async () => { memory.cleanup(); await fixture.cleanup(); } };
}
/** Actual local socket byte transport; fake authenticated endpoint, not Linux peer/namespace proof. */
async function socketChannel(path: string, handler: ResearchExchange) {
  const server = createServer({ allowHalfOpen: true }, socket => {
    const chunks: Buffer[] = []; let size = 0;
    socket.on('data', chunk => { size += chunk.length; if (size > RESEARCH_WIRE_BYTES) socket.destroy(); else chunks.push(chunk); });
    socket.on('end', () => { void handler(Buffer.concat(chunks), new AbortController().signal).then(bytes => socket.end(bytes), () => socket.end('refused')); });
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(path, resolve); });
  const exchange: ResearchExchange = (request, signal) => new Promise((resolve, reject) => {
    const socket = createConnection(path); const chunks: Buffer[] = []; let size = 0;
    const abort = () => socket.destroy(new Error('cancelled'));
    signal.addEventListener('abort', abort, { once: true });
    socket.on('connect', () => { if (signal.aborted) abort(); else socket.end(request); });
    socket.on('data', chunk => { size += chunk.length; if (size > RESEARCH_WIRE_BYTES) socket.destroy(new Error('bounded')); else chunks.push(chunk); });
    socket.on('end', () => resolve(Buffer.concat(chunks))); socket.on('error', reject);
    socket.on('close', () => signal.removeEventListener('abort', abort));
  });
  return { exchange, close: () => new Promise<void>(resolve => server.close(() => resolve())) };
}
test('actual Unix bytes: canonical SQLite context → signed codec → actual Pi fake-provider host → atomic canonical commit', async () => {
  const f = await setup(); const channel = await socketChannel(join(f.fixture.root, 'research.sock'), f.service);
  try {
    const packet = f.fixture.result(); packet.claims = [{ id: 'packet-claim', text: 'Synthetic revenue fact.', sourceIds: ['packet-source'] }]; packet.sources = [{ id: 'packet-source', reference: { id: 'rich', sha256: hash }, availableAt: T1, retrievedAt: f.fixture.request.requestedAt, observedAt: f.fixture.request.requestedAt }]; packet.thesisCandidates = [{ basisVersion: f.fixture.request.versions.basisThesis, text: 'Synthetic known-vintage thesis.', claimIds: ['packet-claim'], lifecycle: null }];
    // Host projection binds exact sources/manifests; no source is learned from final prose.
    const projector = f.fixture.host.context;
    const service = remoteResearchService({ store: f.memory.store, binding: f.binding, policy: f.fixture.host.policy, claimEvents: new Map([['packet-claim', 'claim:one']]), signingKey: f.keys.privateKey, authorize: async (_operation, _binding, signal) => { signal.throwIfAborted(); }, projections: async request => { const value = await projector(request); return { snapshot: value.snapshot, posts: value.posts, provenance: { sources: packet.sources, manifests: packet.sources.map(row => row.reference) } }; } });
    await channel.close();
    const actual = await socketChannel(join(f.fixture.root, 'research-actual.sock'), service);
    try {
      f.fixture.setText(() => { const now = new Date().toISOString(); return JSON.stringify({ ...packet, completedAt: now, decisionAt: now }); }); f.memory.setTime('2099-01-01T00:00:00.000Z');
      const output = await runRemoteResearch({ binding: f.binding, servicePublicKey: f.keys.publicKey, exchange: actual.exchange, dependencies: f.fixture.host });
      assert.equal(output.thesisCandidates.length, 1); assert.ok(f.memory.store.head(entity)); assert.equal(f.fixture.seen.length, 1);
      const input = JSON.stringify(f.fixture.seen); assert.match(input, /Synthetic revenue/); assert.match(input, /lifecycleReview/); assert.match(input, /research-review-required/); assert.equal(input.includes(f.memory.path), false); assert.equal(input.includes('PRIVATE KEY'), false);
      const host = await createRemoteRunnerHost({ binding: f.binding, servicePublicKey: f.keys.publicKey, exchange: actual.exchange, dependencies: f.fixture.host });
      await host.commit(f.fixture.request, output); // Exact retry resolves the original canonical result.
      await assert.rejects(host.context(f.fixture.request), /research_wire_invalid/); // Endpoint refuses stale original basis; no fallback history read.
      assert.equal(Object.hasOwn(host, 'store'), false);
    } finally { await actual.close(); }
  } finally { await channel.close(); await f.cleanup(); }
});
test('signed context rejects tamper, stale/missing/version/scope and oversized messages; independent approval denial is sanitized', async () => {
  const f = await setup();
  try {
    const call: ResearchCall = { version: RESEARCH_WIRE, operation: 'context', binding: f.binding, result: null };
    const bytes = await f.service(wireEncode(call), f.fixture.host.signal);
    const good = verifyResearchAnswer(bytes, call, f.keys.publicKey); assert.ok(good.projection);
    const large = { synthetic: 'x'.repeat(300000) }; assert.deepEqual(wireDecode(wireEncode(large)), large);
    assert.throws(() => wireDecode(Buffer.alloc(RESEARCH_WIRE_BYTES + 1)), /research_wire_bytes/);
    assert.throws(() => decodeResearchCall(wireEncode({ ...call, binding: { ...f.binding, listingId: 'forged' } }), f.binding), /scope_mismatch/);
    assert.throws(() => decodeResearchCall(wireEncode({ ...call, binding: { ...f.binding, packetContractHash: 'b'.repeat(64) } }), f.binding), /scope_mismatch/);
    assert.throws(() => decodeResearchCall(wireEncode({ ...call, binding: { ...f.binding, request: { ...f.binding.request, cutoffAt: T1 } } }), f.binding), /scope_mismatch/);
    assert.throws(() => decodeResearchCall(wireEncode({ ...call, extra: true }), f.binding), /wire_invalid/);
    const raw = wireDecode(bytes); assert.ok(record(raw) && record(raw.answer)); raw.answer.head = 'forged';
    assert.throws(() => verifyResearchAnswer(wireEncode(raw), call, f.keys.publicKey), /signature_invalid/);
    assert.throws(() => verifyResearchAnswer(signResearchAnswer({ ...good, expiresAt: T1 }, f.keys.privateKey), call, f.keys.publicKey), /wire_invalid/);
    assert.throws(() => verifyResearchAnswer(signResearchAnswer({ ...good, projection: null }, f.keys.privateKey), call, f.keys.publicKey), /wire_invalid/);
    f.revoke(); await assert.rejects(f.service(wireEncode(call), f.fixture.host.signal), /research_service_refused/);
  } finally { await f.cleanup(); }
});
test('codec retains full per-listing lifecycle arrays and review metadata, refuses silent lifecycle edits', async () => {
  const f = await setup();
  try {
    const call: ResearchCall = { version: RESEARCH_WIRE, operation: 'context', binding: f.binding, result: null };
    const original = verifyResearchAnswer(await f.service(wireEncode(call), f.fixture.host.signal), call, f.keys.publicKey).projection!;
    const body = paperResearchPlanFixture('synthetic-listing', f.fixture.request.cutoffAt, f.fixture.request.deadlineAt).thesis;
    body.policyDigest = f.fixture.request.versions.policy;
    const plan = body.lifecycle![0];
    plan.earnings = { eventId: 'synthetic-earnings', calendarRevision: 'source:one', eventAt: f.fixture.request.deadlineAt, availableAt: T1, calendarSourceId: 'source:one', preparedAt: plan.reviewedAt, scenarios: structuredClone(plan.scenarios), checklist: EARNINGS_TOPICS.map(topic => ({ topic, question: `Synthetic ${topic} question`, claimIds: ['synthetic-condition'], missingReason: null })), comparison: null };
    f.memory.store.registerListing(plan.listingId, entity, 'Synthetic exact listing mapping');
    const refs = [...new Set(lifecycleRefs(plan))].filter(reference => !f.memory.store.get(reference));
    f.memory.store.appendEvidence(refs.map(reference => claim(reference, T1, { listing: plan.listingId, unit: 'USD/share' })));
    const head = f.memory.store.commit({ id: 'synthetic-thesis', entity, knownAt: f.fixture.request.cutoffAt, decisionAt: f.fixture.request.cutoffAt, data: body }, f.fixture.host.policy);
    const binding = { ...f.binding, head: head.id };
    const company = companyContext(f.memory.store, { ...original.context.company.request, basis: head.id, watermark: f.memory.store.watermark() });
    const small = companyContext(f.memory.store, { ...company.request, maxBytes: 24000, maxEvents: 20, maxSources: 20 });
    assert.deepEqual(decodeCompanyContext(wireDecode(wireEncode(small)), { entity, basis: head.id, cutoff: binding.request.cutoffAt }), small);
    const oversizedBudget = structuredClone(small); oversizedBudget.request.maxBytes = 262144;
    assert.throws(() => decodeCompanyContext(oversizedBudget, { entity, basis: head.id, cutoff: binding.request.cutoffAt }), /wire_invalid/);
    const projection = { context: { ...original.context, company }, lifecycle: currentLifecycle(company, binding.listingId) };
    const decoded = checkProjection(wireDecode(wireEncode(projection)), binding); assert.deepEqual(decoded.context.company.activeThesis?.data, body); assert.equal(decoded.lifecycle.plan?.scenarios.length, 3);
    Reflect.set(projection.lifecycle.review, 'financialEffect', 'forged');
    assert.throws(() => checkProjection(projection, binding), /wire_invalid/);
  } finally { await f.cleanup(); }
});
test('service final exact-result authorization cannot commit after cancellation, even if authorizer later resolves', async () => {
  const f = await setup(); const controller = new AbortController(); let calls = 0;
  try {
    const packet = f.fixture.result(); packet.claims = [{ id: 'packet-claim', text: 'Synthetic sourced claim.', sourceIds: ['packet-source'] }]; packet.sources = [{ id: 'packet-source', reference: { id: 'rich', sha256: hash }, availableAt: T1, retrievedAt: packet.decisionAt, observedAt: packet.decisionAt }]; packet.thesisCandidates = [{ basisVersion: f.fixture.request.versions.basisThesis, text: 'Synthetic canceled candidate.', claimIds: ['packet-claim'], lifecycle: null }];
    const service = remoteResearchService({ store: f.memory.store, binding: f.binding, policy: f.fixture.host.policy, claimEvents: new Map([['packet-claim', 'claim:one']]), signingKey: f.keys.privateKey, authorize: async (_operation, _binding, _signal, result) => { assert.deepEqual(result, packet); calls += 1; if (calls === 2) { controller.abort(); await delay(40); } }, projections: async request => { const value = await f.fixture.host.context(request); return { snapshot: value.snapshot, posts: value.posts, provenance: value.provenance }; } });
    await assert.rejects(service(wireEncode({ version: RESEARCH_WIRE, operation: 'commit', binding: f.binding, result: packet }), controller.signal), /cancelled/);
    await delay(70); assert.equal(calls, 2); assert.equal(f.memory.store.head(entity), null);
  } finally { await f.cleanup(); }
});
test('unknown packet/canonical availability and cancellation cannot advance head or deliver late success', async () => {
  const f = await setup();
  try {
    const packet = f.fixture.result(); packet.claims = [{ id: 'packet-claim', text: 'Synthetic unsupported fact.', sourceIds: ['packet-source'] }]; packet.sources = [{ id: 'packet-source', reference: { id: 'rich', sha256: hash }, availableAt: null, retrievedAt: packet.decisionAt, observedAt: packet.decisionAt }]; packet.thesisCandidates = [{ basisVersion: f.fixture.request.versions.basisThesis, text: 'Synthetic blocked candidate.', claimIds: ['packet-claim'], lifecycle: null }];
    const commit: ResearchCall = { version: RESEARCH_WIRE, operation: 'commit', binding: f.binding, result: packet };
    await assert.rejects(f.service(wireEncode(commit), f.fixture.host.signal), /thesis_availability_unverified/); assert.equal(f.memory.store.head(entity), null);
    f.memory.store.appendEvidence([source('source:unknown', T1, { availableAt: null }), claim('claim:unknown', T1, { sources: ['source:unknown'] })]);
    packet.sources[0].availableAt = T1;
    const canonical = remoteResearchService({ store: f.memory.store, binding: f.binding, policy: f.fixture.host.policy, claimEvents: new Map([['packet-claim', 'claim:unknown']]), signingKey: f.keys.privateKey, authorize: async () => undefined, projections: async request => { const value = await f.fixture.host.context(request); return { snapshot: value.snapshot, posts: value.posts, provenance: value.provenance }; } });
    await assert.rejects(canonical(wireEncode(commit), f.fixture.host.signal), /research_service_refused/); assert.equal(f.memory.store.head(entity), null); assert.ok(f.memory.store.get('source:unknown'));
    const controller = new AbortController(); const dependencies = { ...f.fixture.host, signal: controller.signal };
    let commits = 0; const delayed: ResearchExchange = async (request, signal) => { await delay(70); if (signal.aborted) throw new Error('synthetic late private rejection'); commits += 1; return f.service(request, signal); };
    const host = await createRemoteRunnerHost({ binding: f.binding, servicePublicKey: f.keys.publicKey, exchange: delayed, dependencies });
    const pending = assert.rejects(host.context(f.fixture.request), /deadline_or_cancelled/); controller.abort(); await pending; await delay(100); assert.equal(commits, 0); assert.equal(f.memory.store.head(entity), null);
    let exchanged = 0;
    const freshHost = await createRemoteRunnerHost({ binding: f.binding, servicePublicKey: f.keys.publicKey, exchange: async (request, signal) => { exchanged += 1; return f.service(request, signal); }, dependencies: f.fixture.host });
    f.fixture.host.pi.supervisor = { verify: async () => ({ enforced: [], expiresAt: 0, release: hash }) };
    await assert.rejects(freshHost.context(f.fixture.request), /isolation_required/); assert.equal(exchanged, 0); assert.equal(f.fixture.seen.length, 0);
    const hostSource = await readFile(new URL('./runner-host.ts', import.meta.url), 'utf8'); assert.doesNotMatch(hostSource, /from ['"].*(?:memory\/store|research-commit-service|research-remote-service)/);
    const script = `import{registerHooks}from'node:module';registerHooks({resolve(specifier,context,next){if(specifier==='node:sqlite'||specifier.endsWith('/memory/store.ts'))throw new Error('synthetic forbidden DB import');return next(specifier,context);}});await import(${JSON.stringify(new URL('./runner-host.ts', import.meta.url).href)});console.log('synthetic-db-free-import');`;
    const noDatabase = await fixedProcess({}, { executable: process.execPath, args: ['--input-type=module', '-e', script], cwd: f.fixture.root }, { signal: f.fixture.host.signal, deadline: Date.now() + 10000, requestBytes: 16, maxBytes: 1000 });
    assert.equal(noDatabase.code, 0); assert.match(noDatabase.stdout, /synthetic-db-free-import/);
  } finally { await f.cleanup(); }
});
