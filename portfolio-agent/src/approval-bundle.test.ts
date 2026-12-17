import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundleFixture, sheetBasisFixture } from './bundle-fixture.ts';
import { bundleHash, makeBundle, validateBundle } from './approval-bundle.ts';
import { newsContentDigest } from './data/news-evidence.ts';
import { paperProposalFixture } from './paper/proposal-fixture.ts';
import { proposePaperTrade } from './paper/proposal.ts';
test('canonical exact bundle detaches inputs, defaults only X, and binds every final content field', () => {
  const bundle = bundleFixture(); const hash = bundleHash(bundle);
  assert.equal(bundle.primary, 'x'); assert.equal(bundle.delta.kind, 'none');
  const reordered = Object.fromEntries(Object.entries(bundle).reverse()); assert.equal(bundleHash(reordered), hash);
  const copy = validateBundle(bundle); copy.variants[0].parts[0].text = 'Changed'; assert.notEqual(bundleHash(copy), hash); assert.notEqual(copy.variants[0].parts[0].text, bundle.variants[0].parts[0].text);
  for (const change of [(b: typeof bundle) => { b.primary = 'bluesky'; }, (b: typeof bundle) => { b.dueAt += 1; }, (b: typeof bundle) => { b.variants[0].accountId = 'another-account'; }, (b: typeof bundle) => { b.thesis.version = 'new'; }]) { const next = structuredClone(bundle); change(next); assert.notEqual(bundleHash(next), hash); }
  assert.throws(() => validateBundle({ ...bundle, ignored: true }), /bundle_shape_invalid/);
});
test('all six genuine Cold/Hot membership transitions need a reasoned original and typed Sheet basis', () => {
  for (const from of ['absent', 'cold', 'hot'] as const) for (const to of ['absent', 'cold', 'hot'] as const) {
    const bundle = bundleFixture(); bundle.sheet = sheetBasisFixture(); bundle.delta = { kind: 'watch', symbol: 'TEST', from, to };
    if (from === to) assert.throws(() => validateBundle(bundle), /watch_transition_invalid/);
    else { assert.equal(validateBundle(bundle).delta.kind, 'watch'); assert.throws(() => validateBundle({ ...bundle, sheet: null }), /reasoned_original_required/); assert.throws(() => validateBundle({ ...bundle, claims: [] }), /reasoned_original_required/); }
  }
  const bundle = bundleFixture(); bundle.sheet = sheetBasisFixture(); bundle.sheet.cells[0].value = '10000'; assert.throws(() => validateBundle(bundle), /sheet_cell_type_invalid/);
});
test('intent cannot smuggle executable fields and unknown price cannot become an approved trade', () => {
  const bundle = bundleFixture(); bundle.delta = { kind: 'intent', intentDigest: 'e'.repeat(64) }; assert.equal(validateBundle(bundle).delta.kind, 'intent');
  assert.throws(() => validateBundle({ ...bundle, delta: { ...bundle.delta, quantity: 1 } }), /bundle_shape_invalid/);
  assert.throws(() => validateBundle({ ...bundle, delta: { kind: 'trade', proposal: { price: null } } }), /bundle_shape_invalid/);
});
test('a rehashed invented lifecycle cannot impersonate the independently current canonical thesis body', () => {
  const input = paperProposalFixture(); const bundle = bundleFixture(); bundle.cutoffAt = input.price.cutoffAt; bundle.dueAt = Date.parse(input.now); bundle.expiresAt = Date.parse(input.book.expiresAt); bundle.sources[0].availableAt = '2026-11-25T00:00:00.000Z';
  bundle.sheet = { ...sheetBasisFixture(), snapshotId: input.book.snapshotId, contentFingerprint: input.book.fingerprint, mappingDigest: input.book.mappingDigest, actionDigest: input.book.actionDigest, observedAt: Date.parse(input.book.observedAt), expiresAt: Date.parse(input.book.expiresAt) };
  bundle.delta = { kind: 'trade', proposal: proposePaperTrade(input) }; assert.equal(validateBundle(bundle).delta.kind, 'trade');
  input.researchPlan.thesis.lifecycle![0].reviewReason = 'Invented new case not in canonical thesis';
  bundle.delta = { kind: 'trade', proposal: proposePaperTrade(input) };
  assert.throws(() => validateBundle(bundle), /trade_research_plan_mismatch/);
});
test('URL-bearing X copy is manual; explicit Bluesky primary is bound; replies are individually typed', () => {
  const bundle = bundleFixture(); bundle.variants[0].parts[0].text = 'Read https://example.test/source'; assert.throws(() => validateBundle(bundle), /x_url_requires_manual/);
  bundle.variants[0].mode = 'manual'; assert.equal(validateBundle(bundle).variants[0].mode, 'manual');
  const quoted = structuredClone(bundle); quoted.variants[0].target = { kind: 'quote', id: 'synthetic-quoted-post' }; assert.notEqual(bundleHash(quoted), bundleHash(bundle));
  assert.notEqual(bundleHash(bundle), bundleHash(makeBundle({ ...bundle, primary: 'bluesky' })));
  bundle.purpose = 'reply'; assert.throws(() => validateBundle(bundle), /publication_kind_mismatch/); for (const variant of bundle.variants) variant.target = { kind: 'reply', id: 'synthetic-target' }; assert.equal(validateBundle(bundle).purpose, 'reply');
});
test('news pins canonical public metadata+text digest, not private metadata intake digest', () => {
  const bundle = bundleFixture(); const metadataHash = 'e'.repeat(64); const textHash = 'f'.repeat(64);
  bundle.purpose = 'news'; bundle.news = { candidateId: 'synthetic-news', revision: 1, metadataHash, textHash, contentDigest: newsContentDigest(metadataHash, textHash), sourceDigest: 'a'.repeat(64), reviewDigest: 'b'.repeat(64), expiresAt: bundle.expiresAt };
  assert.equal(validateBundle(bundle).news?.contentDigest, newsContentDigest(metadataHash, textHash));
  bundle.news.contentDigest = metadataHash; assert.throws(() => validateBundle(bundle), /news_binding_invalid/);
});
