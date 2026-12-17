import test from 'node:test';
import assert from 'node:assert/strict';
import { researchCommitService, researchContextService } from './research-commit-service.ts';
import { fixture as memoryFixture, source, claim, entity } from './memory/memory-fixture.ts';
import { runnerFixture } from '../test/runner-fixture.ts';
import { digest } from './policy.ts';
test('canonical context service actually reads bounded real SQLite history, never a model DB/path', async () => {
  const memory = memoryFixture(); const fixture = await runnerFixture();
  try {
    fixture.request.identity.entityKey = entity; memory.setTime(fixture.request.cutoffAt); memory.store.appendEvidence([source(), claim()]);
    const context = researchContextService(memory.store, { entity, packetVersion: fixture.request.versions.basisThesis, head: null, watermark: memory.store.watermark() }, async request => { const projected = await fixture.host.context(request); return { snapshot: projected.snapshot, posts: projected.posts, provenance: projected.provenance }; });
    const packet = await context(fixture.request); assert.equal(packet.company.replayability, 'provenance-only'); assert.ok(packet.company.sections.flatMap(section => section.events).some(event => event.id === 'source:one')); assert.equal(packet.company.activeThesis, null);
    await assert.rejects(context({ ...fixture.request, versions: { ...fixture.request.versions, basisThesis: 'wrong' } }), /context_binding/);
  } finally { memory.cleanup(); await fixture.cleanup(); }
});
test('ONLY canonical commit service advances real research DB, idempotently with original basis', async () => {
  const memory = memoryFixture(); const fixture = await runnerFixture();
  try {
    memory.store.appendEvidence([source(), claim()]);
    fixture.request.identity.entityKey = entity;
    const packet = fixture.result(); memory.setTime(packet.decisionAt); packet.thesisCandidates = [{ basisVersion: fixture.request.versions.basisThesis, text: 'Synthetic candidate supported by ingested evidence.', claimIds: ['packet-claim'], lifecycle: null }];
    packet.claims = [{ id: 'packet-claim', text: 'Synthetic fact.', sourceIds: ['packet-source'] }];
    packet.sources = [{ id: 'packet-source', reference: { id: 'synthetic-vintage', sha256: 'a'.repeat(64) }, availableAt: fixture.request.cutoffAt, retrievedAt: packet.decisionAt, observedAt: packet.decisionAt }];
    const commit = researchCommitService(memory.store, fixture.host.policy, { packetVersion: fixture.request.versions.basisThesis, head: null }, new Map([['packet-claim', 'claim:one']]));
    packet.sources[0].availableAt = null;
    await assert.rejects(commit(fixture.request, packet), /thesis_availability_unverified/); assert.equal(memory.store.head(entity), null); assert.equal(packet.thesisCandidates.length, 1);
    packet.sources[0].availableAt = packet.decisionAt;
    await assert.rejects(commit(fixture.request, packet), /thesis_availability_unverified/); assert.equal(memory.store.head(entity), null);
    packet.sources[0].availableAt = fixture.request.cutoffAt;
    await commit(fixture.request, packet); const firstHead = memory.store.head(entity); assert.ok(firstHead); await commit(fixture.request, packet); assert.equal(memory.store.head(entity), firstHead);
    const nextRequest = { ...fixture.request, jobId: 'synthetic-stale-job' }; const next = { ...packet, requestDigest: digest(nextRequest) };
    await assert.rejects(commit(nextRequest, next), /thesis_basis_moved/); assert.equal(memory.store.head(entity), firstHead);
    const missing = researchCommitService(memory.store, fixture.host.policy, { packetVersion: fixture.request.versions.basisThesis, head: firstHead }, new Map());
    await assert.rejects(missing(nextRequest, next), /thesis_claim_missing/);
  } finally { memory.cleanup(); await fixture.cleanup(); }
});
