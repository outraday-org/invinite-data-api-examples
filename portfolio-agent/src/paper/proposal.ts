import { digest, instant, record, validatePolicy, type Policy } from '../policy.ts';
import { finite, hash, refuse, verifyPricedOpen, type PricedOpen } from './price-rule.ts';
import { lifecycleReview, validLifecycle } from '../memory/lifecycle.ts';
import { validateEntry } from '../memory/records.ts';
import type { Thesis } from '../memory/records.ts';

export type PaperBook = { snapshotId: string; fingerprint: string; mappingDigest: string; observedAt: string; expiresAt: string; currency: 'USD'; cash: number; actionDigest: string; actionIssues: string[]; positions: { listingId: string; symbol: string; sector: string; quantity: number; mark: number; basis: 'as-traded' }[] };
export type PaperRules = { digest: string; feePerTradeUsd: number; slippageBps: number; minimumShares: number; maxPositionFraction: number; maxPositions: number; maxGrossExposure: number; maxSectorFraction: number; minCashFraction: number; maxAgeSeconds: number; calendarSource: string; calendarExchange: string };
/** Full field dispositions/current window are checked, but this is NOT a signed policy receipt. */
export function paperRules(policy: Policy, now: string): PaperRules {
  if (!instant(now) || validatePolicy(policy, Date.parse(now)).length) refuse('paper_policy_incomplete');
  const value = (name: string) => { const field = policy.fields[name]; if (field.status !== 'approved' || !record(field.value)) return refuse('paper_policy_incomplete'); return field.value; };
  const risk = value('risk'); const friction = value('friction'); const lots = value('lots'); const price = value('price');
  if (risk.leverage !== 'none' || risk.shorting !== false || lots.fractional !== false || lots.rounding !== 'floor' || price.reference !== 'Next regular open after decision' || price.session !== 'regular' || value('startingState').currency !== 'USD') refuse('paper_policy_unsupported');
  const number = (input: unknown) => finite(input) ? input : refuse('paper_policy_invalid');
  return { digest: digest(policy), feePerTradeUsd: number(friction.feePerTradeUsd), slippageBps: number(friction.slippageBps), minimumShares: number(lots.minimumShares), maxPositionFraction: number(risk.maxPositionFraction), maxPositions: number(risk.maxPositions), maxGrossExposure: number(risk.maxGrossExposure), maxSectorFraction: number(risk.maxSectorFraction), minCashFraction: number(risk.minCashFraction), maxAgeSeconds: number(price.maxAgeSeconds), calendarSource: String(value('calendar').source), calendarExchange: String(value('calendar').exchange) };
}
export type PaperProposalInput = { policy: Policy; book: PaperBook; price: PricedOpen; now: string; expectedFingerprint: string; side: 'buy' | 'sell'; requestedShares: number; sector: string; researchPlan: { thesisVersion: string; thesis: Thesis } };
export type PaperProposal = { state: 'priced_proposal'; hypothetical: true; policyDigest: string; snapshot: { id: string; fingerprint: string; mappingDigest: string }; cutoffAt: string; priceBinding: string; listingId: string; symbol: string; side: 'buy' | 'sell'; quantity: number; referencePrice: number; proposedPrice: number; feeUsd: number; slippageBps: number; rounding: 'whole-shares-floor; cash-debit-ceil-cent; credit-floor-cent'; cashDelta: number; quantityDelta: number; resultingCash: number; resultingQuantity: number; inputsDigest: string; inputs: PaperProposalInput; approval: 'new_exact_priced_bundle_required'; digest: string };
// Decimal rationals keep a 0.29 × 100 sale from becoming 28.99 through
// binary floating-point floor. Source decimals are preserved, not tick-rounded.
function decimal(value: number): [bigint, bigint] {
  const [mantissa, power = '0'] = value.toString().toLowerCase().split('e');
  const [whole, fractional = ''] = mantissa.split('.');
  const exponent = Number(power) - fractional.length;
  const numerator = BigInt(whole + fractional);
  return exponent >= 0 ? [numerator * 10n ** BigInt(exponent), 1n] : [numerator, 10n ** BigInt(-exponent)];
}
function settledCash(quantity: number, reference: number, slippage: number, fee: number, side: 'buy' | 'sell'): number {
  const [priceN, priceD] = decimal(reference); const [slipN, slipD] = decimal(slippage); const [feeN, feeD] = decimal(fee);
  const multiplier = 10000n * slipD + (side === 'buy' ? slipN : -slipN);
  const denominator = priceD * 10000n * slipD * feeD;
  const numerator = (BigInt(quantity) * priceN * multiplier * feeD + (side === 'buy' ? feeN : -feeN) * priceD * 10000n * slipD) * 100n;
  let cents = numerator / denominator;
  if (numerator % denominator !== 0n) { if (side === 'buy' && numerator > 0n) cents += 1n; else if (side === 'sell' && numerator < 0n) cents -= 1n; }
  const amount = Number(cents);
  if (!Number.isSafeInteger(amount)) refuse('cash_precision_unsupported');
  const dollars = (side === 'buy' ? -amount : amount) / 100;
  const [encodedN, encodedD] = decimal(dollars);
  if (encodedN * 100n !== (side === 'buy' ? -cents : cents) * encodedD) refuse('cash_precision_unsupported');
  return dollars;
}
export function proposePaperTrade(input: PaperProposalInput): PaperProposal {
  const { book, price, now } = input; const rules = paperRules(input.policy, now); verifyPricedOpen(price);
  if (price.calendarSource !== rules.calendarSource || price.calendarExchange !== rules.calendarExchange || price.listing.exchange !== rules.calendarExchange) refuse('calendar_policy_mismatch');
  if (!instant(book.observedAt) || !instant(book.expiresAt) || book.observedAt > now || book.expiresAt <= now || input.expectedFingerprint !== book.fingerprint || !hash(book.fingerprint) || !hash(book.mappingDigest) || !book.snapshotId) refuse('snapshot_stale');
  if (price.evidence.observedAt > now || Date.parse(now) - Date.parse(price.evidence.priceAt) > rules.maxAgeSeconds * 1000) refuse('price_stale');
  if (book.currency !== 'USD' || !finite(book.cash) || book.cash < 0 || !hash(book.actionDigest) || book.actionIssues.length || book.positions.length > 128 || !input.sector) refuse('book_incomplete');
  const [cashN, cashD] = decimal(book.cash);
  if ((cashN * 100n) % cashD !== 0n || !Number.isSafeInteger(Number(cashN * 100n / cashD))) refuse('cash_units_ambiguous');
  if (new Set(book.positions.map(position => position.listingId)).size !== book.positions.length || book.positions.some(position => !position.listingId || !position.symbol || !position.sector || position.basis !== 'as-traded' || !finite(position.quantity) || !Number.isSafeInteger(position.quantity) || position.quantity < 0 || !finite(position.mark) || position.mark <= 0)) refuse('book_basis_or_mark');
  if (!finite(input.requestedShares) || input.requestedShares <= 0 || !['buy', 'sell'].includes(input.side)) refuse('invalid_quantity');
  if (input.side === 'buy') {
    const research = input.researchPlan;
    if (!research || !research.thesisVersion || research.thesis?.kind !== 'thesis') refuse('research_review_required');
    try { validateEntry(research.thesis); } catch { refuse('research_review_required'); }
    const lifecycle = research.thesis.lifecycle?.find(plan => plan.listingId === price.listing.listingId) ?? null;
    if (lifecycle === null || !validLifecycle(lifecycle) || lifecycle.listingId !== price.listing.listingId || lifecycle.reviewedAt > price.cutoffAt || lifecycleReview(lifecycle, now, 'periodic', true).status !== 'current-plan') refuse('research_review_required');
  }
  const quantity = Math.floor(input.requestedShares);
  if (!Number.isSafeInteger(quantity) || quantity < rules.minimumShares) refuse('below_minimum_lot');
  const held = book.positions.find(position => position.listingId === price.listing.listingId);
  if (held && (held.symbol !== price.listing.symbol || held.sector !== input.sector)) refuse('listing_mismatch');
  if (input.side === 'sell' && (!held || quantity > held.quantity)) refuse('invalid_reduction');
  const proposedPrice = price.referencePrice * (1 + (input.side === 'buy' ? 1 : -1) * rules.slippageBps / 10000);
  if (!finite(proposedPrice) || proposedPrice <= 0) refuse('invalid_proposed_price');
  const cashDelta = settledCash(quantity, price.referencePrice, rules.slippageBps, rules.feePerTradeUsd, input.side);
  const [deltaN, deltaD] = decimal(cashDelta);
  const resultingCents = cashN * 100n / cashD + deltaN * 100n / deltaD;
  if (!Number.isSafeInteger(Number(resultingCents))) refuse('cash_precision_unsupported');
  const resultingCash = Number(resultingCents) / 100;
  const [nextCashN, nextCashD] = decimal(resultingCash);
  if (nextCashN * 100n !== resultingCents * nextCashD) refuse('cash_precision_unsupported');
  const resultingQuantity = (held?.quantity ?? 0) + (input.side === 'buy' ? quantity : -quantity);
  if (resultingCash < 0) refuse('insufficient_cash');
  const other = book.positions.filter(position => position.listingId !== price.listing.listingId);
  const otherValue = other.reduce((sum, position) => sum + position.quantity * position.mark, 0);
  const positionValue = resultingQuantity * price.referencePrice;
  const gross = otherValue + positionValue; const equity = gross + resultingCash;
  if (![gross, equity, cashDelta].every(finite) || equity <= 0) refuse('invalid_equity');
  // Reductions remain possible when an inherited portfolio already breaches limits.
  if (input.side === 'buy') {
    if (positionValue / equity > rules.maxPositionFraction || gross / equity > rules.maxGrossExposure || resultingCash / equity < rules.minCashFraction || other.filter(position => position.quantity > 0).length + 1 > rules.maxPositions || (other.filter(position => position.sector === input.sector).reduce((sum, position) => sum + position.quantity * position.mark, 0) + positionValue) / equity > rules.maxSectorFraction) refuse('risk_limit');
  }
  const body = { state: 'priced_proposal' as const, hypothetical: true as const, policyDigest: rules.digest, snapshot: { id: book.snapshotId, fingerprint: book.fingerprint, mappingDigest: book.mappingDigest }, cutoffAt: price.cutoffAt, priceBinding: price.binding, listingId: price.listing.listingId, symbol: price.listing.symbol, side: input.side, quantity, referencePrice: price.referencePrice, proposedPrice, feeUsd: rules.feePerTradeUsd, slippageBps: rules.slippageBps, rounding: 'whole-shares-floor; cash-debit-ceil-cent; credit-floor-cent' as const, cashDelta, quantityDelta: input.side === 'buy' ? quantity : -quantity, resultingCash, resultingQuantity, inputsDigest: digest(input), inputs: structuredClone(input), approval: 'new_exact_priced_bundle_required' as const };
  return { ...body, digest: digest(body) };
}
/** Facts, not an executor or approval verifier. Task11 must verify exact trusted approval. */
export type PaperLifecycle =
  | { state: 'research_proposal' | 'approved_public_intent' | 'price_pending'; intentDigest: string; executedDelta: null }
  | PaperProposal
  | { state: 'confirmed_publication'; proposalDigest: string; exactPricedBundleDigest: string; publicationId: string; bookkeeping: 'pending'; executedDelta: null }
  | { state: 'sheet_applied'; proposalDigest: string; exactPricedBundleDigest: string; publicationId: string; operationId: string; observedSnapshotFingerprint: string };
export function paperIntent(state: 'research_proposal' | 'approved_public_intent' | 'price_pending', intent: unknown): PaperLifecycle {
  if (!['research_proposal', 'approved_public_intent', 'price_pending'].includes(state)) refuse('intent_cannot_execute');
  return { state, intentDigest: digest(intent), executedDelta: null };
}
