import { digest } from '../policy.ts';
import { policyFixture } from '../policy-fixture.ts';
import type { PaperBook, PaperProposalInput } from './proposal.ts';
import type { PricedOpen } from './price-rule.ts';
import type { LifecyclePlan, ProposedAction, ScenarioName } from '../memory/lifecycle.ts';
import type { Thesis } from '../memory/records.ts';
/** Invented references only; no source or approval authority is supplied by this fixture. */
export function paperResearchPlanFixture(listingId = 'synthetic-A', reviewedAt = '2026-11-25T12:00:00.000Z', nextReviewAt = '2026-12-01T12:00:00.000Z') {
  const scenarios: ScenarioName[] = ['bear', 'base', 'bull']; const actions: ProposedAction[] = ['hold', 'reassess', 'add', 'reduce', 'exit'];
  const lifecycle: LifecyclePlan = { schemaVersion: 1, listingId, reviewedAt, nextReviewAt, reviewReason: 'Synthetic sourced-case fixture only', horizon: { minMonths: 12, maxMonths: 36, rationale: 'Synthetic working horizon, no forced liquidation', forcedLiquidation: false }, scenarios: scenarios.map(name => ({ name, lowClaimId: `synthetic-low:${name}`, highClaimId: `synthetic-high:${name}`, assumptionClaimIds: ['synthetic-condition'], conditionClaimIds: ['synthetic-condition'], action: 'reassess', reason: 'Synthetic scenario for exact later review only' })), thesisInvalidationClaimIds: ['synthetic-invalidation'], priceRisk: { method: 'close-below-level', levelClaimId: 'synthetic-risk-level', conditionClaimIds: ['synthetic-risk-condition'], context: 'Synthetic exact listing/date risk reference', automaticOrder: false }, entry: { conditionClaimIds: ['synthetic-condition'], stabilizationClaimIds: ['synthetic-stabilization'], labReceipt: null }, actions: actions.map(action => ({ action, conditionClaimIds: ['synthetic-condition'], reason: `Synthetic ${action} condition` })), earnings: null };
  const thesis: Thesis = { kind: 'thesis', basis: null, policyDigest: digest(policyFixture()), title: 'Synthetic quality/valuation thesis', reason: 'Synthetic fixture only', support: ['synthetic-condition'], counter: [], expectations: [], questions: [], invalidations: [], catalysts: [], lifecycle: [lifecycle] };
  return { thesisVersion: 'thesis-1', thesis };
}
/** Synthetic regular-open evidence, never an available live quote/calendar witness. */
export function paperProposalFixture(): PaperProposalInput {
 const policy = policyFixture(); policy.effectiveAt = '2026-11-01T00:00:00.000Z'; policy.expiresAt = '2026-12-30T00:00:00.000Z'; policy.fields.friction = { status: 'approved', value: { feePerTradeUsd: 1, slippageBps: 0, rationale: 'Synthetic only' } };
 const evidence = { listingId: 'synthetic-A', symbol: 'SYNTH', currency: 'USD' as const, session: '2026-11-27', price: 100, priceAt: '2026-11-27T14:30:00.000Z', availableAt: '2026-11-27T14:30:01.000Z', observedAt: '2026-11-27T14:30:02.000Z', adjustments: 'as-traded' as const, source: 'synthetic-open', sourceId: 'synthetic-quote', route: 'verified-regular-open' as const };
 const body = { status: 'priced_proposal' as const, hypothetical: true as const, listing: { listingId: evidence.listingId, symbol: evidence.symbol, issuerId: 'synthetic-issuer', exchange: 'XNYS' as const, currency: 'USD' as const, source: 'synthetic-directory', availableAt: '2026-10-01T00:00:00.000Z' }, cutoffAt: '2026-11-26T12:00:00.000Z', session: { day: evidence.session, openAt: evidence.priceAt, closeAt: '2026-11-27T18:00:00.000Z' }, referencePrice: 100, currency: 'USD' as const, adjustments: 'as-traded' as const, evidence, calendarDigest: 'a'.repeat(64), calendarSource: 'Fixture calendar', calendarExchange: 'XNYS' as const };
 const price: PricedOpen = { ...body, binding: digest(body) };
 const book: PaperBook = { snapshotId: 'synthetic-sheet', fingerprint: 'b'.repeat(64), mappingDigest: 'c'.repeat(64), observedAt: '2026-11-27T14:30:30.000Z', expiresAt: '2026-11-27T14:32:00.000Z', currency: 'USD', cash: 10000, actionDigest: 'd'.repeat(64), actionIssues: [], positions: [] };
 return { policy, book, price, now: '2026-11-27T14:31:00.000Z', expectedFingerprint: book.fingerprint, side: 'buy', requestedShares: 9.9, sector: 'synthetic-sector', researchPlan: paperResearchPlanFixture() };
}
