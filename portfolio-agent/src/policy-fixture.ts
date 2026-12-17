import type { Policy, Decision, Json } from './policy.ts';

// Synthetic validation fixture only; never owner approval or an operational policy.
export function policyFixture(): Policy {
  const approved = (value: Json): Decision => ({ status: 'approved', value });
  return { schemaVersion: 1, version: 'fixture-1', effectiveAt: '2026-12-15T00:00:00.000Z', expiresAt: '2027-01-01T00:00:00.000Z', fields: {
    objective: approved({ purpose: 'Test prospective experiment', mode: 'prospective-paper', noReturnGuarantee: true }),
    startingState: approved({ capital: 10000, currency: 'USD', existingHoldings: 'Synthetic empty state', startConvention: 'First fixture entry' }),
    universe: approved({ listings: ['XNYS daily common stock'], shareClassRule: 'Exact listing identity', exclusions: 'No derivatives' }),
    entryEvidence: approved('Dated source and thesis'), invalidation: approved('Explicit close invalidation'), exits: approved('Invalid thesis'), additions: approved('Fresh exact bundle'), partialReductions: approved('Fresh exact bundle'),
    risk: approved({ maxPositionFraction: 0.1, maxPositions: 12, maxGrossExposure: 0.9, maxSectorFraction: 0.3, minCashFraction: 0.1, leverage: 'none', shorting: false }),
    friction: approved({ feePerTradeUsd: 1, slippageBps: 5, rationale: 'Synthetic test assumptions, not owner-approved' }),
    lots: approved({ minimumShares: 1, rounding: 'floor', fractional: false }),
    price: approved({ reference: 'Next regular open after decision', session: 'regular', maxAgeSeconds: 900, availabilityRule: 'Block unavailable price' }),
    calendar: approved({ exchange: 'XNYS', timezone: 'America/New_York', source: 'Fixture calendar', holidays: 'Skip holiday', earlyCloses: 'Use actual session end', missingCalendar: 'block' }),
    corporateActions: approved({ splits: 'Adjust quantity/basis', dividends: 'Credit on pay date', delistings: 'Block and review', symbolChanges: 'Stable listing mapping', missingData: 'Block' }),
    performance: approved({ basis: 'Total return', benchmark: 'SPY total return', cashFlows: 'No external flows', returnMethod: 'Time weighted', comparisonWindow: 'Identical timestamps' }),
    pointInTime: approved({ availability: 'Published before cutoff', revisions: 'Keep original vintage', fiscalPeriods: 'Actual fiscal dates' }),
    watches: approved({ cold: 'Evidence pending', hot: 'Complete entry thesis', transitions: 'Reasoned approved bundle', materialUpdate: 'Invalidation changes' }),
    launch: approved({ scope: 'Fixture only', disclosures: 'Paper only', attribution: 'Per actual licence', corrections: 'Append correction' }),
  } };
}
