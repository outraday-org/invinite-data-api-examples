import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, readFileSync, existsSync } from 'node:fs';
import { ResearchStore } from './store.ts';
import { commitResearch } from './commit.ts';
import { policyFixture } from '../policy-fixture.ts';
import { fixture, source, claim, thesis, T1, T2, T3, identity, entity } from './memory-fixture.ts';

test('atomic idempotent commits compare basis across connections and retain stale candidate/evidence', () => {
  const f = fixture(); const other = new ResearchStore(f.path, identity(), undefined, () => T3); try {
    f.store.appendEvidence([source(), claim()]);
    const first = commitResearch(f.store, thesis(), policyFixture());
    assert.deepEqual(other.commit(thesis(), policyFixture()), first);
    other.appendEvidence([claim('claim:two', T2, { value: 12 })]);
    other.commit(thesis('thesis:two', T2, { basis: first.id, support: ['claim:two'] }), policyFixture());
    assert.throws(() => f.store.commit(thesis('thesis:stale', T2, { basis: first.id }), policyFixture()), /thesis_basis_moved/);
    assert.ok(f.store.proposal('thesis:stale')); assert.ok(f.store.get('claim:two'));
    assert.equal(f.store.head(entity), 'thesis:two');
    assert.throws(() => other.commit(thesis('thesis:one', T1, { title: 'Conflicting retry' }), policyFixture()), /research_id_conflict/);
  } finally { other.close(); f.cleanup(); }
});
test('invalid provenance, future facts, malformed numeric lineage and policy fail closed', () => {
  const f = fixture(); try {
    assert.throws(() => f.store.appendEvidence([claim()]), /research_basis_missing_or_future/);
    assert.throws(() => f.store.appendEvidence([source('source:future', T1, { publicAt: T2 })]), /source_temporal/);
    f.store.appendEvidence([source(), claim()]);
    assert.throws(() => f.store.appendEvidence([claim('calculated', T1, { calculation: 'calculated' })]), /claim_lineage/);
    assert.throws(() => f.store.commit(thesis('bad-policy', T1, { policyDigest: 'f'.repeat(64) }), policyFixture()), /research_policy_moved/);
    const policy = policyFixture(); policy.fields.exits = { status: 'unresolved', reason: 'fixture' };
    assert.throws(() => f.store.commit(thesis('unresolved'), policy), /research_policy_invalid/);
    f.store.appendEvidence([source('source:later', T2)]);
    assert.throws(() => f.store.appendEvidence([claim('future-reference', T1, { sources: ['source:later'] })]), /future/);
    assert.equal(f.store.head(entity), null);
  } finally { f.cleanup(); }
});
test('commit fault rolls back head/version but keeps candidate and immutable evidence', () => {
  const f = fixture(); const fault = new DatabaseSync(f.path); try {
    f.store.appendEvidence([source(), claim()]);
    fault.exec("CREATE TRIGGER fail_head BEFORE INSERT ON heads BEGIN SELECT RAISE(ABORT,'fixture_fault'); END");
    assert.throws(() => f.store.commit(thesis(), policyFixture()), /fixture_fault/);
    assert.equal(f.store.get('thesis:one'), null); assert.equal(f.store.head(entity), null); assert.ok(f.store.proposal('thesis:one'));
    fault.exec('DROP TRIGGER fail_head'); f.store.commit(thesis(), policyFixture());
    assert.throws(() => fault.exec("DELETE FROM events WHERE id='claim:one'"), /research_append_only/);
    assert.throws(() => fault.exec("UPDATE candidates SET data='{}'"), /research_append_only/);
  } finally { fault.close(); f.cleanup(); }
});
test('listing prices remain separate under one stable issuer', () => {
  const f = fixture(); try {
    f.store.registerListing('listing:classA', entity, 'Synthetic provider mapping A');
    f.store.registerListing('listing:classB', entity, 'Synthetic provider mapping B');
    f.store.appendEvidence([source(), claim('price:A', T1, { listing: 'listing:classA', value: 100, unit: 'share' }), claim('price:B', T1, { listing: 'listing:classB', value: 105, unit: 'share' })]);
    assert.notEqual(f.store.get('price:A')?.data, f.store.get('price:B')?.data);
    assert.throws(() => f.store.registerListing('listing:classA', 'other:issuer', 'changed'), /conflict/);
    assert.throws(() => f.store.appendEvidence([claim('wrong:listing', T1, { listing: 'missing' })]), /listing_identity/);
  } finally { f.cleanup(); }
});
test('expiry purges licensed payload and WAL bytes, retains permitted provenance and tombstone', () => {
  const f = fixture(); try {
    f.setTime(T1);
    f.store.appendEvidence([source()]); f.store.retainExcerpt('source:one', 'LICENSED_CANARY_EXCERPT', T2, 'synthetic:rights-grant');
    assert.equal(f.store.excerpt('source:one').replayable, true);
    f.setTime(T3);
    assert.equal(f.store.purge(), 1); assert.deepEqual(f.store.excerpt('source:one'), { body: null, replayable: false });
    assert.ok(f.store.get('source:one')); assert.equal(readFileSync(f.path).includes(Buffer.from('LICENSED_CANARY_EXCERPT')), false);
    if (existsSync(`${f.path}-wal`)) assert.equal(readFileSync(`${f.path}-wal`).includes(Buffer.from('LICENSED_CANARY_EXCERPT')), false);
    const raw = new DatabaseSync(f.path); try { assert.equal(raw.prepare('SELECT tombstone FROM payloads').get()?.tombstone, 1); } finally { raw.close(); }
  } finally { f.cleanup(); }
});
test('actual UID and file/mount permissions required; schema newer refused', () => {
  const f = fixture(); try {
    assert.throws(() => new ResearchStore(f.path, { researchUid: identity().marketingUid, marketingUid: identity().researchUid }), /process_identity/);
    assert.throws(() => new ResearchStore(f.path, { researchUid: identity().researchUid, marketingUid: identity().researchUid }), /process_identity/);
    chmodSync(f.folder, 0o755); assert.throws(() => new ResearchStore(f.path, identity()), /private_mount/); chmodSync(f.folder, 0o700);
    const raw = new DatabaseSync(f.path); raw.exec('PRAGMA user_version=2'); raw.close();
    assert.throws(() => new ResearchStore(f.path, identity()), /schema_newer/);
  } finally { f.cleanup(); }
});
test('actual COMMIT failure and writer contention never advance a thesis', () => {
  const f = fixture(); const raw = new DatabaseSync(f.path); try {
    f.store.appendEvidence([source(), claim()]);
    raw.exec('PRAGMA foreign_keys=ON; CREATE TABLE fault_parent(id INTEGER PRIMARY KEY); CREATE TABLE fault_child(id INTEGER REFERENCES fault_parent(id) DEFERRABLE INITIALLY DEFERRED); CREATE TRIGGER commit_fault AFTER INSERT ON heads BEGIN INSERT INTO fault_child VALUES(1); END');
    assert.throws(() => f.store.commit(thesis(), policyFixture()), /FOREIGN KEY/);
    assert.equal(f.store.head(entity), null); assert.equal(f.store.get('thesis:one'), null); assert.ok(f.store.proposal('thesis:one'));
    raw.exec('DROP TRIGGER commit_fault; BEGIN IMMEDIATE');
    assert.throws(() => f.store.commit(thesis(), policyFixture()), /locked/);
    raw.exec('ROLLBACK'); assert.equal(f.store.commit(thesis(), policyFixture()).id, 'thesis:one');
  } finally { raw.close(); f.cleanup(); }
});

test('history uses explicit bounds and indexed pagination across restart', () => {
  const f = fixture(); f.setTime(T1); try {
    f.store.appendEvidence([source(), claim()]); f.store.commit(thesis(), policyFixture());
    const reopened = new ResearchStore(f.path, identity()); try { const page = reopened.history(entity, T1, reopened.watermark(), 0, 1); assert.equal(page.events.length, 1); assert.equal(page.omitted, 2); assert.equal(page.next, 1); assert.throws(() => reopened.history(entity, T1, 9999), /bounds/); } finally { reopened.close(); }
  } finally { f.cleanup(); }
});
