import test from 'node:test';
import assert from 'node:assert/strict';
import { companyContext, companyMarkdown, marketingResearchReader, selectedPublicExport, earningsComparison } from './company-context.ts';
import type { ContextRequest } from './company-context.ts';
import { fixture, source, claim, thesis, T1, T2, T3, entity, identity } from './memory-fixture.ts';
import { ResearchStore } from './store.ts';
import { policyFixture } from '../policy-fixture.ts';
const request = (watermark: number): ContextRequest => ({ entity, basis: 'thesis:one', cutoff: T1, watermark, after: 0, maxBytes: 12000, maxEvents: 30, maxSources: 5 });

test('quarter-to-quarter context preserves known-then expectations despite later revisions/corrections/posts', () => {
  const f = fixture(); f.setTime(T1); try {
    f.store.appendEvidence([source(), claim(), claim('expected', T1, { category: 'expectation', value: 12 })]);
    f.store.commit(thesis('thesis:one', T1, { expectations: ['expected'] }), policyFixture());
    const oldRequest = request(f.store.watermark()); const before = companyContext(f.store, oldRequest);
    f.setTime(T2);
    f.store.appendEvidence([source('revised', T2, { supersedes: 'source:one', vintage: 'revised' }), claim('corrected', T2, { category: 'correction', value: 9, sources: ['revised'], supersedes: 'claim:one', reason: 'Earlier source restated revenue' }), { id: 'public:one', entity, knownAt: T2, decisionAt: T2, data: { kind: 'publicPost', url: 'https://example.invalid/published', text: 'Synthetic publication', publishedAt: T2 } }]);
    f.store.commit(thesis('thesis:two', T2, { basis: 'thesis:one', support: ['corrected'], counter: ['claim:one'], expectations: ['expected'], reason: 'The earlier expectation failed after a restatement' }), policyFixture());
    assert.deepEqual(companyContext(f.store, oldRequest), before);
    assert.deepEqual(companyContext(f.store, { ...oldRequest, watermark: f.store.watermark() }), { ...before, request: { ...oldRequest, watermark: f.store.watermark() } });
    const now = companyContext(f.store, { ...oldRequest, cutoff: T3, basis: 'thesis:two', watermark: f.store.watermark() });
    assert.match(companyMarkdown(now), /earlier expectation failed/); assert.match(companyMarkdown(now), /expected/);
    assert.throws(() => companyContext(f.store, { ...oldRequest, basis: 'thesis:two', watermark: f.store.watermark() }), /basis_not_visible/);
    assert.equal(now.replayability, 'provenance-only');
    const reopened = new ResearchStore(f.path, identity()); try { const rebuilt = companyContext(reopened, now.request); assert.deepEqual(rebuilt, now); assert.equal(companyMarkdown(rebuilt), companyMarkdown(now)); } finally { reopened.close(); }
  } finally { f.cleanup(); }
});
test('recorded service time excludes backdated corrections even with a newer watermark', () => {
  const f = fixture(); f.setTime(T1); try {
    f.store.appendEvidence([source(), claim()]); f.store.commit(thesis(), policyFixture());
    const before = companyContext(f.store, request(f.store.watermark()));
    f.setTime(T2); f.store.appendEvidence([claim('backdated', T1, { category: 'correction', supersedes: 'claim:one', reason: 'Synthetic late discovery' })]);
    const laterWatermark = f.store.watermark();
    assert.deepEqual(companyContext(f.store, request(laterWatermark)), { ...before, request: request(laterWatermark) });
    assert.equal(f.store.get('backdated')?.recordedAt, T2);
    assert.ok(companyContext(f.store, { ...request(laterWatermark), cutoff: T3 }).sections.some(section => section.events.some(event => event.id === 'backdated')));
  } finally { f.cleanup(); }
});

test('aggregate context bytes, source/event budgets and continuations expose omissions', () => {
  const f = fixture(); f.setTime(T1); try {
    f.store.appendEvidence([source(), claim()]); f.store.commit(thesis(), policyFixture());
    f.setTime(T2);
    for (let group = 0; group < 4; group += 1) f.store.appendEvidence(Array.from({ length: 50 }, (_, position) => claim(`history:${group}:${position}`, T2, { text: 'Synthetic '.repeat(150) })));
    f.store.appendEvidence([source('source:newest', T2)]);
    const newest = companyContext(f.store, { ...request(f.store.watermark()), cutoff: T3, maxSources: 1, maxEvents: 10 });
    assert.equal(newest.sections.find(section => section.name === 'recentSources')?.events[0]?.id, 'source:newest');
    const bounded = companyContext(f.store, { ...request(f.store.watermark()), cutoff: T3, maxBytes: 2500, maxEvents: 10, maxSources: 0 });
    assert.ok(Buffer.byteLength(JSON.stringify(bounded)) <= 2500); assert.ok(bounded.omitted > 190); assert.notEqual(bounded.next, null);
    const page = f.store.history(entity, T3, f.store.watermark(), bounded.next!, 10); assert.equal(page.events.length, 10);
    assert.throws(() => companyContext(f.store, { ...request(f.store.watermark()), maxBytes: 10 }), /bounds/);
  } finally { f.cleanup(); }
});
test('marketing capability has no mutation tool; explicit selected export redacts internal provenance', () => {
  const f = fixture(); f.setTime(T1); try {
    f.store.appendEvidence([source(), claim()]); f.store.commit(thesis(), policyFixture());
    const reader = marketingResearchReader(f.store); assert.deepEqual(Object.keys(reader), ['context']); assert.ok(Object.isFrozen(reader));
    const copy = reader.context(request(f.store.watermark())); copy.activeThesis!.id = 'changed'; assert.equal(f.store.head(entity), 'thesis:one');
    assert.throws(() => selectedPublicExport(f.store, []), /selection/);
    assert.throws(() => selectedPublicExport(f.store, [{ eventId: 'source:one', clearedFields: ['url'], clearanceRef: 'synthetic:clearance' }]), /redaction/);
    const output = selectedPublicExport(f.store, [{ eventId: 'claim:one', clearedFields: ['value', 'period'], clearanceRef: 'synthetic:clearance' }]);
    assert.deepEqual(output, [{ clearanceRef: 'synthetic:clearance', fields: { period: 'FY2026Q3', value: 10 } }]);
  } finally { f.cleanup(); }
});
test('earnings compares sourced actuals to prior expectations, consensus separately, no fabricated beat', () => {
  const f = fixture(); f.setTime(T1); try {
    f.setTime(T2);
    f.store.appendEvidence([source(), claim('expected', T1, { category: 'expectation', value: 12 }), claim('consensus', T1, { category: 'expectation', value: 11 }), claim('actual', T2, { value: 13 })]);
    const expected = f.store.get('expected')!; const actual = f.store.get('actual')!; const consensus = f.store.get('consensus')!;
    assert.equal(earningsComparison(expected, actual, null).beat, null);
    assert.equal(earningsComparison(expected, actual, consensus).beat, true);
    assert.throws(() => earningsComparison(expected, expected, consensus), /actual_source/);
  } finally { f.cleanup(); }
});
