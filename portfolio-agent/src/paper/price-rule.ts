import { selectDailyListing } from '../data/lab-input.ts';
import { digest, instant, record } from '../policy.ts';

export class PaperRefusal extends Error { readonly code: string; constructor(code: string) { super(code); this.code = code; } }
export const refuse = (code: string): never => { throw new PaperRefusal(code); };
export const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
export const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
export type Listing = { listingId: string; symbol: string; issuerId: string; exchange: 'XNYS' | 'XNAS'; currency: 'USD'; source: string; availableAt: string };
export type Session = { day: string; openAt: string; closeAt: string };
export type Calendar = { revision: string; authority: string; timeZone: 'America/New_York'; from: string; through: string; availableAt: string; sessions: Session[] };
export type CalendarInput = { calendar: unknown; exchange: Listing['exchange']; coverage: 'complete' | 'unknown'; source: string; digest: string };
export type OpenEvidence = { listingId: string; symbol: string; currency: 'USD'; session: string; price: number; priceAt: string; availableAt: string | null; observedAt: string; adjustments: 'as-traded' | 'split-only'; source: string; sourceId: string; route: 'verified-regular-open' | 'massive-prior-daily' | 'last-trade' };
export type PriceRequest = { listing: Listing; cutoffAt: string; now: string; maxAgeSeconds: number; approvedCalendarSource: string; calendar: CalendarInput; evidence: OpenEvidence | null };
export type PricedOpen = { status: 'priced_proposal'; hypothetical: true; listing: Listing; cutoffAt: string; session: Session; referencePrice: number; currency: 'USD'; adjustments: 'as-traded'; evidence: OpenEvidence; calendarDigest: string; calendarSource: string; calendarExchange: Listing['exchange']; binding: string };
export type PriceResult = PricedOpen | { status: 'price_pending' | 'price_rule_unsupported'; code: string };

/** Resolve identity from the SAME Task7 frozen listing directory; this does not use its adjusted bars as an open. */
export function resolvePaperListing(snapshot: Record<string, unknown>, listingId: string, issuerId: string, cutoffAt: string): Listing {
  const selected = selectDailyListing(snapshot, listingId, issuerId); const row = selected.listing; const source = selected.source;
  if (!instant(cutoffAt) || typeof row.listingId !== 'string' || row.listingId !== listingId || typeof row.issuerId !== 'string' || row.issuerId !== issuerId || typeof row.symbol !== 'string' || !row.symbol || (row.exchange !== 'XNYS' && row.exchange !== 'XNAS') || row.usListed !== true || row.kind !== 'common' || !instant(row.availableAt) || row.availableAt > cutoffAt || !source || typeof source.dataset !== 'string' || typeof source.revision !== 'string') refuse('listing_identity_unverified');
  return { listingId: row.listingId, symbol: row.symbol, issuerId: row.issuerId, exchange: row.exchange, currency: 'USD', availableAt: row.availableAt, source: `${source.provider}:${source.dataset}@${source.revision}` };
}
/** normalize MUST be the host's pinned Lab normalizeCalendar, never model-supplied code. */
export function priceNextOpen(request: PriceRequest, normalize: (raw: unknown) => Calendar): PriceResult {
  const { listing, cutoffAt, now, calendar: input, evidence } = request;
  if (!instant(cutoffAt) || !instant(now) || now < cutoffAt || !Number.isSafeInteger(request.maxAgeSeconds) || request.maxAgeSeconds <= 0 || !record(listing) || !['XNYS', 'XNAS'].includes(listing.exchange) || listing.currency !== 'USD' || !listing.listingId || !listing.symbol || !listing.issuerId || !listing.source || !instant(listing.availableAt) || listing.availableAt > cutoffAt) refuse('listing_or_time_invalid');
  if (input.coverage !== 'complete' || input.exchange !== listing.exchange || !input.source || input.source !== request.approvedCalendarSource || !hash(input.digest) || digest(input.calendar) !== input.digest) return { status: 'price_rule_unsupported', code: 'authoritative_calendar_required' };
  let calendar: Calendar;
  try { calendar = normalize(input.calendar); } catch { return { status: 'price_rule_unsupported', code: 'calendar_invalid' }; }
  if (calendar.authority !== input.source || calendar.availableAt > cutoffAt || calendar.from > cutoffAt.slice(0, 10) || calendar.through < cutoffAt.slice(0, 10)) return { status: 'price_rule_unsupported', code: 'calendar_coverage' };
  const session = calendar.sessions.find(candidate => candidate.openAt > cutoffAt);
  if (!session) return { status: 'price_rule_unsupported', code: 'future_calendar_coverage' };
  if (!evidence) return { status: 'price_pending', code: 'regular_open_unobserved' };
  if (evidence.route !== 'verified-regular-open') return { status: 'price_rule_unsupported', code: 'current_open_route_unsupported' };
  if (evidence.adjustments !== 'as-traded') return { status: 'price_rule_unsupported', code: 'as_traded_basis_required' };
  if (evidence.listingId !== listing.listingId || evidence.symbol !== listing.symbol || evidence.currency !== listing.currency) refuse('listing_mismatch');
  if (evidence.session !== session.day || evidence.priceAt !== session.openAt || !instant(evidence.priceAt) || evidence.priceAt <= cutoffAt) refuse('ineligible_open');
  if (!finite(evidence.price) || evidence.price <= 0 || !evidence.source || !evidence.sourceId || !instant(evidence.observedAt) || evidence.availableAt === null || !instant(evidence.availableAt) || evidence.availableAt < evidence.priceAt || evidence.availableAt > evidence.observedAt || evidence.observedAt > now) return { status: 'price_pending', code: 'open_evidence_incomplete' };
  if (Date.parse(now) - Date.parse(evidence.priceAt) > request.maxAgeSeconds * 1000) return { status: 'price_pending', code: 'open_evidence_stale' };
  const body = { status: 'priced_proposal' as const, hypothetical: true as const, listing, cutoffAt, session, referencePrice: evidence.price, currency: 'USD' as const, adjustments: 'as-traded' as const, evidence, calendarDigest: input.digest, calendarSource: input.source, calendarExchange: input.exchange };
  return structuredClone({ ...body, binding: digest(body) });
}
export function verifyPricedOpen(price: PricedOpen): void {
  const { binding, ...body } = price;
  if (price.status !== 'priced_proposal' || price.hypothetical !== true || price.adjustments !== 'as-traded' || price.currency !== 'USD' || !hash(binding) || digest(body) !== binding || !finite(price.referencePrice) || price.referencePrice <= 0 || price.evidence.price !== price.referencePrice || price.evidence.listingId !== price.listing.listingId || price.evidence.symbol !== price.listing.symbol || price.evidence.adjustments !== 'as-traded' || price.evidence.currency !== 'USD' || price.evidence.route !== 'verified-regular-open' || !instant(price.cutoffAt) || !instant(price.session.openAt) || price.session.openAt <= price.cutoffAt || price.evidence.priceAt !== price.session.openAt || price.evidence.session !== price.session.day || price.evidence.availableAt === null || !instant(price.evidence.availableAt) || !instant(price.evidence.observedAt) || price.evidence.availableAt < price.evidence.priceAt || price.evidence.availableAt > price.evidence.observedAt) refuse('price_binding_changed');
}
