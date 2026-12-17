import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, source, claim, thesis, entity, T1, T2, T3 } from './memory-fixture.ts';
import { policyFixture } from '../policy-fixture.ts';
import { currentLifecycle, companyContext, companyMarkdown } from './company-context.ts';
import { EARNINGS_TOPICS, lifecycleReview, validLifecycle, publicLifecycleSelection, mergeLifecycleSets, validLifecycleSet } from './lifecycle.ts';
import type { LifecyclePlan, ProposedAction, ScenarioName } from './lifecycle.ts';

function plan(): LifecyclePlan {
  const names: ScenarioName[] = ['bear', 'base', 'bull'];
  const actions: ProposedAction[] = ['hold', 'reassess', 'add', 'reduce', 'exit'];
  const scenarios = names.map((name, index) => ({ name, lowClaimId: `low:${name}`, highClaimId: `high:${name}`, assumptionClaimIds: ['condition'], conditionClaimIds: ['condition'], action: actions[index], reason: `Synthetic ${name} company-specific scenario, subject to actual reported facts and fresh individual approval` }));
  return { schemaVersion: 1, listingId: 'listing:A', reviewedAt: T1, nextReviewAt: T2, reviewReason: 'Synthetic dated initial case review', horizon: { minMonths: 12, maxMonths: 36, rationale: 'Working quality/valuation horizon, not forced liquidation', forcedLiquidation: false }, scenarios, thesisInvalidationClaimIds: ['condition'], priceRisk: { method: 'close-below-level', levelClaimId: 'risk:level', conditionClaimIds: ['condition'], context: 'Synthetic dated listing-specific close-level risk, not business invalidation', automaticOrder: false }, entry: { conditionClaimIds: ['condition'], stabilizationClaimIds: ['condition'], labReceipt: null }, actions: actions.map(action => ({ action, conditionClaimIds: ['condition'], reason: `Synthetic ${action} recommendation only under existing sizing/cash/exposure policy` })), earnings: { eventId: 'earnings:one', calendarRevision: 'calendar-v1', eventAt: '2026-12-16T14:00:00.000Z', availableAt: T1, calendarSourceId: 'source:one', preparedAt: T1, scenarios: structuredClone(scenarios), checklist: EARNINGS_TOPICS.map(topic => ({ topic, question: `Synthetic issuer-specific ${topic} metric and source-vintage expectation`, claimIds: ['condition'], missingReason: null })), comparison: null } };
}
function seed(store: ReturnType<typeof fixture>['store']) {
  store.registerListing('listing:A', entity, 'Synthetic exact-listing mapping');
  store.appendEvidence([source('source:one', T1, { vintage: 'calendar-v1' }), claim(), claim('condition', T1, { category: 'invalidation' }), claim('risk:level', T1, { listing: 'listing:A', unit: 'USD/share', value: 80 }), ...(['bear', 'base', 'bull'] as const).flatMap((name, index) => [claim(`low:${name}`, T1, { category: 'expectation', listing: 'listing:A', value: 90 + index * 20, unit: 'USD/share' }), claim(`high:${name}`, T1, { category: 'expectation', listing: 'listing:A', value: 100 + index * 20, unit: 'USD/share' })])]);
}
test('canonical memory retains sourced horizon/risk/targets/checklist/scenarios and survives stable replay', () => {
  const f = fixture();
  try {
    seed(f.store); const input = thesis('plan:one', T1, { lifecycle: [plan()] });
    const first = f.store.commit(input, policyFixture()); const watermark = f.store.watermark();
    assert.equal(f.store.commit(input, policyFixture()).seq, first.seq); assert.equal(f.store.watermark(), watermark);
    const context = companyContext(f.store, { entity, basis: first.id, cutoff: T3, watermark, after: 0, maxBytes: 48000, maxEvents: 100, maxSources: 32 });
    const lifecycle = currentLifecycle(context, 'listing:A'); assert.equal(lifecycle.plan?.horizon.maxMonths, 36); assert.equal(lifecycle.plan?.priceRisk.levelClaimId, 'risk:level');
    assert.equal(lifecycle.plan?.earnings?.scenarios.length, 3); assert.equal(lifecycle.review.status, 'research-review-required');
    assert.match(companyMarkdown(context), /Lifecycle review/);
    const publicView = publicLifecycleSelection(plan(), ['horizon', 'nextReviewAt']); assert.equal('earnings' in publicView, false); assert.equal('listingId' in publicView, false);
  } finally { f.cleanup(); }
});
test('one issuer retains independent canonical plans/valuation/risk for two actual share classes across updates', () => {
  const f = fixture();
  try {
    seed(f.store); f.store.registerListing('listing:B', entity, 'Synthetic second-class mapping');
    f.store.appendEvidence([claim('risk:B', T1, { listing: 'listing:B', unit: 'USD/share', value: 8 }), ...(['bear', 'base', 'bull'] as const).flatMap((name, index) => [claim(`low:${name}:B`, T1, { category: 'expectation', listing: 'listing:B', value: 9 + index * 2, unit: 'USD/share' }), claim(`high:${name}:B`, T1, { category: 'expectation', listing: 'listing:B', value: 10 + index * 2, unit: 'USD/share' })])]);
    const first = plan(); const second = plan(); second.listingId = 'listing:B'; second.priceRisk.levelClaimId = 'risk:B'; second.scenarios = second.scenarios.map(item => ({ ...item, lowClaimId: `${item.lowClaimId}:B`, highClaimId: `${item.highClaimId}:B` })); second.earnings!.scenarios = structuredClone(second.scenarios);
    const original = f.store.commit(thesis('class:A', T1, { lifecycle: [first] }), policyFixture());
    const merged = mergeLifecycleSets([first], [second]); const next = f.store.commit(thesis('classes:both', T1, { basis: original.id, lifecycle: merged }), policyFixture());
    const context = companyContext(f.store, { entity, basis: next.id, cutoff: T3, watermark: f.store.watermark(), after: 0, maxBytes: 48000, maxEvents: 100, maxSources: 32 });
    assert.equal(currentLifecycle(context, 'listing:A').plan?.priceRisk.levelClaimId, 'risk:level'); assert.equal(currentLifecycle(context, 'listing:B').plan?.priceRisk.levelClaimId, 'risk:B');
    const changed = structuredClone(second); changed.reviewReason = 'Synthetic second-class-only revised assessment';
    const updated = mergeLifecycleSets(merged, [changed]); assert.deepEqual(updated?.[0], first); assert.equal(updated?.[1].reviewReason, changed.reviewReason);
    assert.equal(validLifecycleSet([first, first]), false); assert.equal(validLifecycleSet([]), false);
  } finally { f.cleanup(); }
});

test('price break requires re-evaluation, not business failure/order; missing/stale plan blocks entry recommendations', () => {
  assert.equal(lifecycleReview(null, T1, 'periodic', true).status, 'research-review-required');
  const missingRisk = plan(); missingRisk.priceRisk.levelClaimId = null;
  assert.ok(lifecycleReview(missingRisk, T1, 'periodic', true).reasons.includes('sourced_price_risk_level_missing'));
  const priceBreak = lifecycleReview(plan(), T1, 'price-break'); assert.equal(priceBreak.proposal, 'reassess'); assert.equal(priceBreak.financialEffect, 'none'); assert.equal(priceBreak.distinction, 'price-break-is-not-business-failure');
  assert.equal(lifecycleReview(plan(), T1, 'fundamental-break').proposal, 'exit');
  assert.equal(lifecycleReview(plan(), T1, 'valuation-reached').proposal, 'reduce');
  assert.equal(lifecycleReview(plan(), T1, 'material-event').status, 'research-review-required');
  assert.ok(lifecycleReview(plan(), T3, 'periodic').reasons.includes('periodic_review_due'));
  const missingMetric = plan(); missingMetric.earnings!.checklist[0].claimIds = []; missingMetric.earnings!.checklist[0].missingReason = 'Consensus vintage unavailable';
  assert.ok(lifecycleReview(missingMetric, T1, 'periodic', true).reasons.includes('earnings_company_metrics_missing'));
});
test('unknown or later exact-vintage availability cannot advance any canonical thesis, even outside runner', () => {
  const f = fixture();
  try {
    f.store.appendEvidence([source('unknown', T1, { availableAt: null }), claim('unknown:claim', T1, { sources: ['unknown'] })]);
    assert.throws(() => f.store.commit(thesis('blocked:unknown', T1, { support: ['unknown:claim'] }), policyFixture()), /source_availability_unverified/);
    assert.equal(f.store.head(entity), null); assert.ok(f.store.get('unknown')); assert.ok(f.store.proposal('blocked:unknown'));
    f.store.appendEvidence([source('later', T2), claim('later:claim', T2, { sources: ['later'] })]);
    assert.throws(() => f.store.assertEvidenceAt(entity, ['later:claim'], T1), /source_availability_unverified/);
    assert.equal(f.store.head(entity), null);
  } finally { f.cleanup(); }
});
test('unknown report leaves prior head; sourced post-release review preserves pre-report scenarios without retrofitting', () => {
  const f = fixture();
  try {
    seed(f.store); const before = f.store.commit(thesis('pre:one', T1, { lifecycle: [plan()] }), policyFixture());
    f.store.appendEvidence([source('report:unknown', T3, { availableAt: null }), claim('actual:unknown', T3, { sources: ['report:unknown'] })]);
    const after = plan(); after.reviewedAt = T3; after.nextReviewAt = '2026-12-18T01:00:00.000Z'; after.reviewReason = 'Compare actuals against retained prior expectations';
    after.earnings!.comparison = { priorThesisId: before.id, reportSourceIds: ['report:unknown'], actualClaimIds: ['actual:unknown'], decision: 'reassess', reason: 'Source availability missing; not a beat claim' };
    assert.throws(() => f.store.commit(thesis('post:unknown', T3, { basis: before.id, lifecycle: [after] }), policyFixture()), /report_availability_required/); assert.equal(f.store.head(entity), before.id);
    f.store.appendEvidence([source('report:known', T3), claim('actual:known', T3, { sources: ['report:known'] })]);
    after.earnings!.comparison = { priorThesisId: before.id, reportSourceIds: ['report:known'], actualClaimIds: ['actual:known'], decision: 'hold', reason: 'Actual reported result reviewed, no financial effect' };
    const next = thesis('post:known', T3, { basis: before.id, lifecycle: [after], counter: ['actual:known'] });
    const committed = f.store.commit(next, policyFixture()); const watermark = f.store.watermark();
    assert.equal(f.store.commit(next, policyFixture()).id, committed.id); assert.equal(f.store.watermark(), watermark);
    assert.deepEqual(f.store.get(before.id)?.data, before.data);
    const retrofit = structuredClone(after); retrofit.earnings!.scenarios[0].reason = 'Retrofitted after seeing actuals';
    assert.throws(() => f.store.commit(thesis('post:retrofit', T3, { basis: committed.id, lifecycle: [retrofit] }), policyFixture()), /prior_plan_required/);
    assert.equal(f.store.head(entity), committed.id);
  } finally { f.cleanup(); }
});
test('backdated earnings plan/report and optional unverified geometry receipts refuse without requiring zones globally', () => {
  const f = fixture();
  try {
    seed(f.store); const backdated = plan(); backdated.earnings!.preparedAt = '2026-12-14T01:00:00.000Z';
    assert.throws(() => f.store.commit(thesis('backdated', T1, { lifecycle: [backdated] }), policyFixture()), /calendar_or_preplan_invalid/);
    const lab = plan(); lab.entry.labReceipt = { digest: 'a'.repeat(64), reference: 'Synthetic alleged receipt' };
    assert.throws(() => f.store.commit(thesis('lab:unverified', T1, { lifecycle: [lab] }), policyFixture()), /optional_lab_receipt_unverified/);
    assert.ok(f.store.commit(thesis('no:lab', T1, { lifecycle: [plan()] }), policyFixture()));
    const forced = plan(); Reflect.set(forced.horizon, 'forcedLiquidation', true); assert.equal(validLifecycle(forced), false);
  } finally { f.cleanup(); }
});
