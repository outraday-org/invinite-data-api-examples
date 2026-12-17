import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { canonicalJson } from '../policy.ts';
import { ResearchStore } from './store.ts';
import type { Append } from './store.ts';
import type { MembershipReceipt } from './records.ts';
import { proposeWatch, liveMembership } from './watch-candidates.ts';
import { fixture, source, claim, T1, identity, entity } from './memory-fixture.ts';

test('watch candidates are proposals only; a manual Sheet edit remains authoritative', () => {
  const f = fixture(); try {
    f.store.appendEvidence([source(), claim()]);
    const snapshot = { fingerprint: 'a'.repeat(64), members: [] };
    const result = proposeWatch(f.store, { id: 'watch:one', entity, knownAt: T1, decisionAt: T1, data: { kind: 'watchProposal', action: 'candidateHot', sheetFingerprint: snapshot.fingerprint, reason: 'Synthetic research proposal', evidence: ['claim:one'] } });
    assert.equal(result.status, 'proposed'); assert.equal(liveMembership(snapshot, entity, null).membership, 'absent');
    assert.deepEqual(liveMembership({ fingerprint: 'b'.repeat(64), members: [{ entity, membership: 'cold' }] }, entity, snapshot.fingerprint), { source: 'sheet', membership: 'cold', reconciliationRequired: true });
    assert.equal(f.store.head(entity), null);
  } finally { f.cleanup(); }
});
test('only signed reconciled executor receipts append observations; no live membership authority', () => {
  const f = fixture(); const key = generateKeyPairSync('ed25519'); const other = generateKeyPairSync('ed25519');
  const service = new ResearchStore(f.path, identity(), key.publicKey.export({ format: 'pem', type: 'spki' }).toString());
  const receipt: Append & { data: MembershipReceipt } = { id: 'receipt:one', entity, knownAt: T1, decisionAt: T1, data: { kind: 'membershipReceipt', operationId: 'operation:one', sheetFingerprint: 'a'.repeat(64), publicationRef: 'synthetic:publication', reconciliationRef: 'synthetic:confirmed-sheet-read', before: 'absent', after: 'hot' } };
  try {
    const signature = sign(null, Buffer.from(canonicalJson(receipt)), key.privateKey).toString('base64');
    assert.throws(() => f.store.appendEvidence([receipt]), /batch_invalid/);
    assert.throws(() => f.store.observeReconciledMembership(receipt, signature), /receipt_required/);
    assert.throws(() => service.observeReconciledMembership(receipt, sign(null, Buffer.from(canonicalJson(receipt)), other.privateKey).toString('base64')), /receipt_required/);
    const event = service.observeReconciledMembership(receipt, signature); assert.deepEqual(service.observeReconciledMembership(receipt, signature), event);
    assert.equal(liveMembership({ fingerprint: 'a'.repeat(64), members: [] }, entity, 'a'.repeat(64)).membership, 'absent');
  } finally { service.close(); f.cleanup(); }
});
