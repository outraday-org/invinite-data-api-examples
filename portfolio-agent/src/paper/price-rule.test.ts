import assert from 'node:assert/strict';
import { test } from 'node:test';
import { digest } from '../policy.ts';
import { policyFixture } from '../policy-fixture.ts';
import { proposePaperTrade } from './proposal.ts';
import { paperResearchPlanFixture } from './proposal-fixture.ts';
import { pinFor } from '../../test/lab-pin.ts';
import { loadPaperCalendarValidator } from './calendar-loader.ts';
import { priceNextOpen, resolvePaperListing, type PriceRequest, type Calendar } from './price-rule.ts';

// Supplied synthetic holiday/DST/early-close calendar. No holiday computation.
export const calendar: Calendar = { revision: 'synthetic-r1', authority: 'synthetic-exchange', timeZone: 'America/New_York', from: '2026-11-01', through: '2026-11-30', availableAt: '2026-10-01T00:00:00.000Z', sessions: [{ day: '2026-11-25', openAt: '2026-11-25T14:30:00.000Z', closeAt: '2026-11-25T21:00:00.000Z' }, { day: '2026-11-27', openAt: '2026-11-27T14:30:00.000Z', closeAt: '2026-11-27T18:00:00.000Z' }, { day: '2026-11-30', openAt: '2026-11-30T14:30:00.000Z', closeAt: '2026-11-30T21:00:00.000Z' }] };
export function request(): PriceRequest { return { listing: { listingId: 'synthetic-A', symbol: 'SYNTH', issuerId: 'synthetic-issuer', exchange: 'XNYS', currency: 'USD', source: 'synthetic-directory', availableAt: '2026-10-01T00:00:00.000Z' }, cutoffAt: '2026-11-25T21:01:00.000Z', now: '2026-11-27T14:31:00.000Z', maxAgeSeconds: 300, approvedCalendarSource: 'synthetic-exchange', calendar: { calendar, exchange: 'XNYS', coverage: 'complete', source: 'synthetic-exchange', digest: digest(calendar) }, evidence: { listingId: 'synthetic-A', symbol: 'SYNTH', currency: 'USD', session: '2026-11-27', price: 100, priceAt: '2026-11-27T14:30:00.000Z', availableAt: '2026-11-27T14:30:01.000Z', observedAt: '2026-11-27T14:30:02.000Z', adjustments: 'as-traded', source: 'synthetic-open', sourceId: 'synthetic-quote', route: 'verified-regular-open' } }; }
async function validator() { if (!process.env.LAB_SOURCE_ROOT) throw new Error('LAB_SOURCE_ROOT required'); return loadPaperCalendarValidator(process.env.LAB_SOURCE_ROOT, await pinFor(process.env.LAB_SOURCE_ROOT)); }
test('listing resolver consumes Task7 frozen identity without using its split-adjusted bars as an execution price', () => {
 const listing = { ...request().listing, usListed: true, kind: 'common' };
 const snapshot = { source: { provider: 'chartlang-lab', dataset: 'synthetic', revision: 'synthetic-r1' }, basis: { currency: 'USD', prices: 'split-only' }, selection: { ranked: [listing] }, series: [{ listingId: listing.listingId, bars: [] }] };
 const resolved = resolvePaperListing(snapshot, listing.listingId, listing.issuerId, request().cutoffAt); assert.equal(resolved.listingId, listing.listingId); assert.equal(resolved.symbol, listing.symbol);
 assert.throws(() => resolvePaperListing(snapshot, 'other-class', listing.issuerId, request().cutoffAt), { code: 'supplemental_listing_unsupported' });
 listing.availableAt = '2026-11-26T00:00:00.000Z'; assert.throws(() => resolvePaperListing(snapshot, listing.listingId, listing.issuerId, request().cutoffAt), { code: 'listing_identity_unverified' });
});
test('supplied holiday and early-close coverage goes through actual Lab validator without generating sessions', async () => {
 const normalize = await validator(); const result = priceNextOpen(request(), normalize); assert.equal(result.status, 'priced_proposal'); if (result.status === 'priced_proposal') assert.equal(result.session.closeAt, '2026-11-27T18:00:00.000Z');
 const late = request(); late.cutoffAt = '2026-11-27T18:01:00.000Z'; late.now = '2026-11-30T14:31:00.000Z'; late.evidence = null; assert.equal(priceNextOpen(late, normalize).status, 'price_pending');
 const end = request(); end.cutoffAt = '2026-11-30T21:01:00.000Z'; end.now = end.cutoffAt; assert.deepEqual(priceNextOpen(end, normalize), { status: 'price_rule_unsupported', code: 'future_calendar_coverage' });
});
test('actual Lab accepts supplied DST sessions; strict open after cutoff prevents known-close lookahead', async () => {
 const normalize = await validator(); const dst = { ...calendar, from: '2026-03-01', through: '2026-03-10', availableAt: '2026-02-01T00:00:00.000Z', sessions: [{ day: '2026-03-06', openAt: '2026-03-06T14:30:00.000Z', closeAt: '2026-03-06T21:00:00.000Z' }, { day: '2026-03-09', openAt: '2026-03-09T13:30:00.000Z', closeAt: '2026-03-09T20:00:00.000Z' }] };
 assert.equal(normalize(dst).sessions[1].openAt, dst.sessions[1].openAt);
 const input = request(); input.cutoffAt = input.evidence!.priceAt; assert.throws(() => priceNextOpen(input, normalize), { code: 'ineligible_open' });
});
test('actual pinned calendar/open output feeds only a proposal under the same calendar policy and observed book', async () => {
 const input = request(); const price = priceNextOpen(input, await validator()); assert.equal(price.status, 'priced_proposal'); if (price.status !== 'priced_proposal') return;
 const policy = policyFixture(); policy.effectiveAt = '2026-11-01T00:00:00.000Z'; policy.fields.calendar = { status: 'approved', value: { exchange: 'XNYS', timezone: 'America/New_York', source: 'synthetic-exchange', holidays: 'Supplied complete fixture coverage', earlyCloses: 'Supplied close', missingCalendar: 'block' } }; policy.fields.friction = { status: 'approved', value: { feePerTradeUsd: 1, slippageBps: 0, rationale: 'Synthetic fixture' } };
 const book = { snapshotId: 'synthetic-book', fingerprint: 'b'.repeat(64), mappingDigest: 'c'.repeat(64), observedAt: input.now, expiresAt: '2026-11-27T14:32:00.000Z', currency: 'USD' as const, cash: 10000, actionDigest: 'd'.repeat(64), actionIssues: [], positions: [] };
 const proposalInput = { policy, book, price, now: input.now, expectedFingerprint: book.fingerprint, side: 'buy' as const, requestedShares: 9, sector: 'synthetic-sector', researchPlan: paperResearchPlanFixture() };
 assert.equal(proposePaperTrade(proposalInput).cashDelta, -901);
 policy.fields.calendar = { status: 'approved', value: { exchange: 'XNAS', timezone: 'America/New_York', source: 'synthetic-exchange', holidays: 'Supplied coverage', earlyCloses: 'Supplied', missingCalendar: 'block' } };
 assert.throws(() => proposePaperTrade(proposalInput), { code: 'calendar_policy_mismatch' });
});
test('missing price/availability/stale and prior-session/adjusted/last-trade sources stay pending or unsupported', async () => {
 const normalize = await validator();
 for (const route of ['massive-prior-daily', 'last-trade'] as const) { const input = request(); input.evidence!.route = route; assert.equal(priceNextOpen(input, normalize).status, 'price_rule_unsupported'); }
 const adjusted = request(); adjusted.evidence!.adjustments = 'split-only'; assert.equal(priceNextOpen(adjusted, normalize).status, 'price_rule_unsupported');
 const missing = request(); missing.evidence = null; assert.equal(priceNextOpen(missing, normalize).status, 'price_pending');
 const unknown = request(); unknown.evidence!.availableAt = null; assert.equal(priceNextOpen(unknown, normalize).status, 'price_pending');
 const stale = request(); stale.now = '2026-11-27T14:36:00.000Z'; assert.equal(priceNextOpen(stale, normalize).status, 'price_pending');
 const coverage = request(); coverage.calendar.coverage = 'unknown'; assert.equal(priceNextOpen(coverage, normalize).status, 'price_rule_unsupported');
 const wrongClass = request(); wrongClass.evidence!.listingId = 'synthetic-B'; assert.throws(() => priceNextOpen(wrongClass, normalize), { code: 'listing_mismatch' });
});
