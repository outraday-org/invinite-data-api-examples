import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileCheckpoints } from './checkpoints.ts';
import { runnerFixture, hash } from '../test/runner-fixture.ts';
test('real fsync checkpoints survive reopen and dedupe exact job; conflicting retry and held lock fail closed', async () => {
  const fixture = await runnerFixture(); try {
    const store = await fileCheckpoints(fixture.root); assert.deepEqual(await store.begin(fixture.request.jobId, hash), { status: 'started' });
    const concurrent = await fileCheckpoints(fixture.root); await assert.rejects(concurrent.begin(fixture.request.jobId, hash), /job_locked_recovery_required/);
    const packet = fixture.result(); await store.complete(fixture.request.jobId, packet, { usage: null });
    await store.incomplete(fixture.request.jobId, 'provider_failed');
    assert.deepEqual(await concurrent.begin(fixture.request.jobId, hash), { status: 'complete', packet });
    await assert.rejects(concurrent.begin(fixture.request.jobId, 'b'.repeat(64)), /checkpoint_conflict/);
  } finally { await fixture.cleanup(); }
});
test('maximum-sized valid packet plus bounded witness is durable without the policy JSON envelope truncating it', async () => {
  const fixture = await runnerFixture(); try {
    const store = await fileCheckpoints(fixture.root); await store.begin(fixture.request.jobId, hash);
    const packet = fixture.result(); packet.sources = [{ id: 'synthetic-source', reference: { id: 'synthetic-manifest', sha256: hash }, availableAt: fixture.request.cutoffAt, retrievedAt: fixture.request.cutoffAt, observedAt: fixture.request.cutoffAt }]; packet.claims = Array.from({ length: 64 }, (_value, index) => ({ id: `synthetic-claim-${index}`, text: 'Synthetic fixture only '.padEnd(3900, 'x'), sourceIds: ['synthetic-source'] }));
    await store.complete(fixture.request.jobId, packet, { syntheticWitness: 'x'.repeat(20000), usage: null });
    assert.ok(Buffer.byteLength(await readFile(join(fixture.root, fixture.request.jobId, 'checkpoint.json'), 'utf8')) > 262144);
    const reopened = await fileCheckpoints(fixture.root); const previous = await reopened.begin(fixture.request.jobId, hash); assert.equal(previous.status, 'complete'); if (previous.status === 'complete') assert.equal(previous.packet.claims.length, 64);
  } finally { await fixture.cleanup(); }
});
test('incomplete checkpoint keeps same identity; no provider error prose persisted; crash lock requires recovery', async () => {
  const fixture = await runnerFixture(); try {
    const store = await fileCheckpoints(fixture.root); await store.begin('incomplete-job', hash); await store.incomplete('incomplete-job', 'deadline');
    const reopened = await fileCheckpoints(fixture.root); assert.deepEqual(await reopened.begin('incomplete-job', hash), { status: 'started' });
    await reopened.incomplete('incomplete-job', 'cancelled'); assert.match(await readFile(join(fixture.root, 'incomplete-job', 'checkpoint.json'), 'utf8'), /incomplete-not-publishable/);
    await store.begin('crashed-job', hash); await assert.rejects(reopened.begin('crashed-job', hash), /job_locked_recovery_required/);
  } finally { await fixture.cleanup(); }
});
