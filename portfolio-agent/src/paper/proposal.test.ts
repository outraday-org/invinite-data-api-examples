import assert from 'node:assert/strict';
import { test } from 'node:test';
import { digest } from '../policy.ts';
import { proposePaperTrade, paperIntent } from './proposal.ts';
import { paperProposalFixture as fixture } from './proposal-fixture.ts';
test('whole-share floor and USD1 PER TRADE debit are bound with snapshot, price and fresh exact approval requirement', () => {
 const input = fixture(); const proposal = proposePaperTrade(input);
 assert.equal(proposal.quantity, 9); assert.equal(proposal.feeUsd, 1); assert.equal(proposal.cashDelta, -901); assert.equal(proposal.resultingCash, 9099); assert.equal(proposal.approval, 'new_exact_priced_bundle_required');
 const repeat = proposePaperTrade(input); assert.equal(repeat.digest, proposal.digest); assert.equal(input.book.cash, 10000); assert.equal(input.book.positions.length, 0);
});
test('decimal price arithmetic rounds debits up/credits down without binary penny loss', () => {
 const input = fixture(); input.side = 'sell'; input.requestedShares = 100; input.book.positions = [{ listingId: 'synthetic-A', symbol: 'SYNTH', sector: input.sector, quantity: 100, mark: 0.29, basis: 'as-traded' }]; input.price.referencePrice = 0.29; input.price.evidence.price = 0.29;
 const { binding, ...body } = input.price; input.price.binding = digest(body); assert.notEqual(input.price.binding, binding);
 assert.equal(proposePaperTrade(input).cashDelta, 28);
 const tiny = fixture(); tiny.price.referencePrice = 0.001; tiny.price.evidence.price = 0.001; const { binding: tinyBinding, ...tinyBody } = tiny.price; tiny.price.binding = digest(tinyBody); assert.notEqual(tiny.price.binding, tinyBinding); tiny.requestedShares = 1;
 assert.equal(proposePaperTrade(tiny).cashDelta, -1.01);
 const result = proposePaperTrade(tiny); const oldInputDigest = result.inputsDigest; tiny.book.cash = 20000; assert.equal(digest(result.inputs), oldInputDigest);
});
test('partial reductions and final exit cost one fee; no invented holdings or cash', () => {
 const input = fixture(); input.side = 'sell'; input.book.positions = [{ listingId: 'synthetic-A', symbol: 'SYNTH', sector: input.sector, quantity: 10, mark: 100, basis: 'as-traded' }]; input.requestedShares = 3.8;
 assert.equal(proposePaperTrade(input).cashDelta, 299); assert.equal(proposePaperTrade(input).resultingQuantity, 7);
 input.requestedShares = 10; assert.equal(proposePaperTrade(input).resultingQuantity, 0);
 input.requestedShares = 11; assert.throws(() => proposePaperTrade(input), { code: 'invalid_reduction' });
 input.book.positions = []; assert.throws(() => proposePaperTrade(input), { code: 'invalid_reduction' });
});
test('cash, risk, lot, mark basis, stale snapshot and tampered bindings refuse without effects', () => {
 const lowCash = fixture(); lowCash.book.cash = 10; assert.throws(() => proposePaperTrade(lowCash), { code: 'insufficient_cash' });
 const risk = fixture(); risk.requestedShares = 11; assert.throws(() => proposePaperTrade(risk), { code: 'risk_limit' });
 const lot = fixture(); lot.requestedShares = 0.9; assert.throws(() => proposePaperTrade(lot), { code: 'below_minimum_lot' });
 const stale = fixture(); stale.expectedFingerprint = 'd'.repeat(64); assert.throws(() => proposePaperTrade(stale), { code: 'snapshot_stale' });
 const time = fixture(); time.now = time.book.expiresAt; assert.throws(() => proposePaperTrade(time), { code: 'snapshot_stale' });
 const changed = fixture(); changed.price.referencePrice = 1; assert.throws(() => proposePaperTrade(changed), { code: 'price_binding_changed' });
 const unknown = fixture(); unknown.book.actionIssues = ['unknown-action']; assert.throws(() => proposePaperTrade(unknown), { code: 'book_incomplete' });
 const alternate = fixture(); alternate.side = 'sell'; alternate.book.positions = [{ listingId: 'synthetic-B', symbol: 'OTHER', sector: alternate.sector, quantity: 10, mark: 100, basis: 'as-traded' }]; assert.throws(() => proposePaperTrade(alternate), { code: 'invalid_reduction' });
});
test('missing, stale or unsourced risk-plan entries require research review, never a universal stop or automatic fill', () => {
 const missing = fixture(); missing.researchPlan.thesis.lifecycle = null;
 assert.throws(() => proposePaperTrade(missing), { code: 'research_review_required' });
 const riskLine = fixture(); riskLine.researchPlan.thesis.lifecycle![0].priceRisk.levelClaimId = null;
 assert.throws(() => proposePaperTrade(riskLine), { code: 'research_review_required' });
 const stale = fixture(); stale.researchPlan.thesis.lifecycle![0].nextReviewAt = stale.now;
 assert.throws(() => proposePaperTrade(stale), { code: 'research_review_required' });
 const wrongListing = fixture(); wrongListing.researchPlan.thesis.lifecycle![0].listingId = 'other-share-class';
 assert.throws(() => proposePaperTrade(wrongListing), { code: 'research_review_required' });
 const reduction = fixture(); reduction.side = 'sell'; reduction.requestedShares = 1; reduction.book.positions = [{ listingId: 'synthetic-A', symbol: 'SYNTH', sector: reduction.sector, quantity: 2, mark: 100, basis: 'as-traded' }]; reduction.researchPlan.thesis.lifecycle = null;
 assert.equal(proposePaperTrade(reduction).approval, 'new_exact_priced_bundle_required');
});
test('pre-open intent contains NO executed delta; a later price produces a separate digest, never upgrades approval', () => {
 const intent = paperIntent('approved_public_intent', { symbol: 'SYNTH', nextOpen: true }); assert.ok('executedDelta' in intent); if ('executedDelta' in intent) assert.equal(intent.executedDelta, null);
 const proposal = proposePaperTrade(fixture()); assert.notEqual(proposal.digest, 'intentDigest' in intent ? intent.intentDigest : null); assert.equal(proposal.approval, 'new_exact_priced_bundle_required');
});
