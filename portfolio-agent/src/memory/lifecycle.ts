import { canonicalJson, instant, record, shape, text, oneOf, integer } from '../policy.ts';
import { id, refs, ResearchRefusal } from './records.ts';
import type { Event } from './records.ts';

/** Delegated research mechanics, not signed policy or authority for an effect. */
export const LIFECYCLE_DEFAULTS = Object.freeze({ minHorizonMonths: 12, maxHorizonMonths: 36, reviewDays: 7, preEarningsSessions: 3, noAutomaticOrders: true });
export const EARNINGS_TOPICS = ['company-kpis', 'revenue-quality', 'eps-quality', 'margins', 'fcf-capex', 'debt', 'guidance', 'expectations-valuation', 'countercase', 'chart-stabilization'] as const;
export type EarningsTopic = typeof EARNINGS_TOPICS[number];
export type ScenarioName = 'bear' | 'base' | 'bull';
export type ProposedAction = 'hold' | 'reassess' | 'add' | 'reduce' | 'exit';
export type Scenario = { name: ScenarioName; lowClaimId: string; highClaimId: string; assumptionClaimIds: string[]; conditionClaimIds: string[]; action: ProposedAction; reason: string };
export type EarningsChecklist = { topic: EarningsTopic; question: string; claimIds: string[]; missingReason: string | null };
export type EarningsPlan = { eventId: string; calendarRevision: string; eventAt: string; availableAt: string; calendarSourceId: string; preparedAt: string; scenarios: Scenario[]; checklist: EarningsChecklist[]; comparison: null | { priorThesisId: string; reportSourceIds: string[]; actualClaimIds: string[]; decision: ProposedAction; reason: string } };
export type LifecyclePlan = {
  schemaVersion: 1; listingId: string; reviewedAt: string; nextReviewAt: string; reviewReason: string;
  horizon: { minMonths: number; maxMonths: number; rationale: string; forcedLiquidation: false };
  scenarios: Scenario[]; thesisInvalidationClaimIds: string[];
  priceRisk: { method: 'close-below-level' | 'named-condition-review'; levelClaimId: string | null; conditionClaimIds: string[]; context: string; automaticOrder: false };
  entry: { conditionClaimIds: string[]; stabilizationClaimIds: string[]; labReceipt: null | { digest: string; reference: string } };
  actions: { action: ProposedAction; conditionClaimIds: string[]; reason: string }[];
  earnings: EarningsPlan | null;
};
const nonemptyRefs = (value: unknown) => refs(value) && value.length > 0;
const nullableText = (value: unknown) => value === null || text(value);
const action = (value: unknown) => oneOf('hold', 'reassess', 'add', 'reduce', 'exit')(value);
const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
// Build validators when invoked: records.ts and this module share types, not a second record vocabulary.
export function validLifecycle(value: unknown): value is LifecyclePlan {
  const checklist = shape({ topic: oneOf(...EARNINGS_TOPICS), question: text, claimIds: refs, missingReason: nullableText });
  const scenario = shape({ name: oneOf('bear', 'base', 'bull'), lowClaimId: id, highClaimId: id, assumptionClaimIds: nonemptyRefs, conditionClaimIds: nonemptyRefs, action, reason: text });
  const earnings = shape({ eventId: id, calendarRevision: text, eventAt: instant, availableAt: instant, calendarSourceId: id, preparedAt: instant, scenarios: incoming => Array.isArray(incoming) && incoming.length === 3 && incoming.every(scenario) && new Set(incoming.map(item => item.name)).size === 3, checklist: incoming => Array.isArray(incoming) && incoming.length === EARNINGS_TOPICS.length && incoming.every(checklist) && new Set(incoming.map(item => item.topic)).size === EARNINGS_TOPICS.length, comparison: incoming => incoming === null || shape({ priorThesisId: id, reportSourceIds: nonemptyRefs, actualClaimIds: nonemptyRefs, decision: action, reason: text })(incoming) });
  const valid = shape({ schemaVersion: oneOf(1), listingId: id, reviewedAt: instant, nextReviewAt: instant, reviewReason: text,
    horizon: shape({ minMonths: integer, maxMonths: integer, rationale: text, forcedLiquidation: oneOf(false) }),
    scenarios: incoming => Array.isArray(incoming) && incoming.length === 3 && incoming.every(scenario) && new Set(incoming.map(item => item.name)).size === 3,
    thesisInvalidationClaimIds: nonemptyRefs,
    priceRisk: shape({ method: oneOf('close-below-level', 'named-condition-review'), levelClaimId: incoming => incoming === null || id(incoming), conditionClaimIds: nonemptyRefs, context: text, automaticOrder: oneOf(false) }),
    entry: shape({ conditionClaimIds: nonemptyRefs, stabilizationClaimIds: nonemptyRefs, labReceipt: incoming => incoming === null || shape({ digest: hash, reference: text })(incoming) }),
    actions: incoming => Array.isArray(incoming) && incoming.length === 5 && incoming.every(shape({ action, conditionClaimIds: nonemptyRefs, reason: text })) && new Set(incoming.map(item => item.action)).size === 5,
    earnings: incoming => incoming === null || earnings(incoming),
  })(value);
  if (!valid || !record(value) || !record(value.horizon) || typeof value.horizon.minMonths !== 'number' || typeof value.horizon.maxMonths !== 'number' || typeof value.reviewedAt !== 'string' || typeof value.nextReviewAt !== 'string') return false;
  return value.horizon.minMonths <= value.horizon.maxMonths && value.nextReviewAt > value.reviewedAt && Date.parse(value.nextReviewAt) - Date.parse(value.reviewedAt) <= LIFECYCLE_DEFAULTS.reviewDays * 86400000 && Buffer.byteLength(canonicalJson(value)) <= 18000;
}
export function validLifecycleSet(value: unknown): value is LifecyclePlan[] | null {
  return value === null || Array.isArray(value) && value.length > 0 && value.length <= 32 && value.every(validLifecycle) && value.every((item, index) => index === 0 || value[index - 1].listingId < item.listingId);
}
export function mergeLifecycleSets(previous: LifecyclePlan[] | null, incoming: LifecyclePlan[] | null): LifecyclePlan[] | null {
  if (!validLifecycleSet(previous) || !validLifecycleSet(incoming)) throw new ResearchRefusal('lifecycle_set_invalid');
  if (incoming === null) return structuredClone(previous);
  const plans = new Map((previous ?? []).map(plan => [plan.listingId, plan]));
  for (const plan of incoming) plans.set(plan.listingId, plan);
  const merged = [...plans.values()].sort((left, right) => left.listingId < right.listingId ? -1 : left.listingId > right.listingId ? 1 : 0);
  if (!validLifecycleSet(merged)) throw new ResearchRefusal('lifecycle_set_invalid');
  return structuredClone(merged);
}
function lifecycleClaimRefs(plan: LifecyclePlan): string[] {
  return [...new Set([
    ...plan.scenarios.flatMap(item => [item.lowClaimId, item.highClaimId, ...item.assumptionClaimIds, ...item.conditionClaimIds]),
    ...plan.thesisInvalidationClaimIds, ...(plan.priceRisk.levelClaimId ? [plan.priceRisk.levelClaimId] : []), ...plan.priceRisk.conditionClaimIds,
    ...plan.entry.conditionClaimIds, ...plan.entry.stabilizationClaimIds, ...plan.actions.flatMap(item => item.conditionClaimIds),
    ...(plan.earnings ? [...plan.earnings.scenarios.flatMap(item => [item.lowClaimId, item.highClaimId, ...item.assumptionClaimIds, ...item.conditionClaimIds]), ...plan.earnings.checklist.flatMap(item => item.claimIds), ...(plan.earnings.comparison ? plan.earnings.comparison.actualClaimIds : [])] : []),
  ])];
}
export function lifecycleRefs(plan: LifecyclePlan): string[] {
  return [...new Set([...lifecycleClaimRefs(plan), ...(plan.earnings ? [plan.earnings.calendarSourceId, ...(plan.earnings.comparison?.reportSourceIds ?? [])] : [])])];
}
export function checkLifecycleEvidence(plan: LifecyclePlan, entity: string, decisionAt: string, get: (reference: string) => Event | null, verifyLabReceipt: ((reference: NonNullable<LifecyclePlan['entry']['labReceipt']>) => boolean) | null = null): void {
  if (!validLifecycle(plan) || plan.reviewedAt > decisionAt) throw new ResearchRefusal('lifecycle_plan_invalid');
  for (const reference of lifecycleRefs(plan)) {
    const entry = get(reference);
    if (!entry || entry.entity !== entity || !['source', 'claim'].includes(entry.data.kind) || entry.knownAt > decisionAt || entry.knownAt > plan.reviewedAt) throw new ResearchRefusal('lifecycle_evidence_missing_or_future');
  }
  for (const reference of lifecycleClaimRefs(plan)) {
    const claim = get(reference);
    if (!claim || claim.data.kind !== 'claim' || claim.data.sources.length + claim.data.lineage.length === 0) throw new ResearchRefusal('lifecycle_sourced_claim_required');
  }
  const numericClaim = (reference: string) => {
    const entry = get(reference);
    if (!entry || entry.data.kind !== 'claim' || entry.data.value === null || entry.data.value <= 0 || entry.data.currency !== 'USD' || entry.data.unit !== 'USD/share' || entry.data.listing !== plan.listingId) throw new ResearchRefusal('lifecycle_numeric_listing_required');
    return entry.data;
  };
  for (const scenario of plan.scenarios) {
    const low = numericClaim(scenario.lowClaimId); const high = numericClaim(scenario.highClaimId);
    if (low.value! > high.value! || low.unit !== high.unit || low.period !== high.period) throw new ResearchRefusal('valuation_range_invalid');
  }
  const orderedRanges = (['bear', 'base', 'bull'] as const).map(name => plan.scenarios.find(item => item.name === name)!);
  const numericRanges = orderedRanges.map(item => ({ low: numericClaim(item.lowClaimId), high: numericClaim(item.highClaimId) }));
  if (numericRanges.some((item, index) => item.low.unit !== numericRanges[0].low.unit || item.low.period !== numericRanges[0].low.period || index > 0 && (item.low.value! < numericRanges[index - 1].low.value! || item.high.value! < numericRanges[index - 1].high.value!))) throw new ResearchRefusal('valuation_scenarios_not_comparable');
  if (plan.priceRisk.levelClaimId !== null) numericClaim(plan.priceRisk.levelClaimId);
  if (plan.entry.labReceipt && (!verifyLabReceipt || !verifyLabReceipt(plan.entry.labReceipt))) throw new ResearchRefusal('optional_lab_receipt_unverified');
  if (plan.earnings) {
    const earnings = plan.earnings;
    const calendar = get(earnings.calendarSourceId);
    if (!calendar || calendar.data.kind !== 'source' || calendar.data.vintage !== earnings.calendarRevision || calendar.data.availableAt === null || calendar.data.availableAt > earnings.preparedAt || earnings.availableAt !== calendar.data.availableAt || earnings.preparedAt > earnings.eventAt || earnings.preparedAt > plan.reviewedAt) throw new ResearchRefusal('earnings_calendar_or_preplan_invalid');
    if (!earnings.comparison) {
      if (canonicalJson(plan.scenarios) !== canonicalJson(earnings.scenarios)) throw new ResearchRefusal('earnings_scenario_snapshot_mismatch');
      for (const reference of lifecycleRefs(plan)) { const known = get(reference); if (known && known.knownAt > earnings.preparedAt) throw new ResearchRefusal('earnings_plan_backdated'); }
    } else {
      const prior = get(earnings.comparison.priorThesisId);
      const priorPlan = prior?.data.kind === 'thesis' ? prior.data.lifecycle?.find(candidate => candidate.listingId === plan.listingId) : null;
      if (!prior || prior.entity !== entity || !priorPlan?.earnings || priorPlan.earnings.comparison !== null || priorPlan.earnings.eventId !== earnings.eventId || priorPlan.earnings.preparedAt !== earnings.preparedAt || priorPlan.earnings.calendarRevision !== earnings.calendarRevision || priorPlan.earnings.eventAt !== earnings.eventAt || canonicalJson(priorPlan.earnings.scenarios) !== canonicalJson(earnings.scenarios) || canonicalJson(priorPlan.earnings.checklist) !== canonicalJson(earnings.checklist)) throw new ResearchRefusal('earnings_prior_plan_required');
      if (earnings.comparison.reportSourceIds.some(reference => { const report = get(reference); return !report || report.data.kind !== 'source' || report.data.publicAt < earnings.eventAt || report.data.availableAt === null || report.data.availableAt > decisionAt; })) throw new ResearchRefusal('earnings_report_availability_required');
      if (earnings.comparison.actualClaimIds.some(reference => { const claim = get(reference); return !claim || claim.data.kind !== 'claim' || claim.data.category !== 'fact' || claim.data.calculation !== 'reported' || !claim.data.sources.some(sourceId => earnings.comparison!.reportSourceIds.includes(sourceId)); })) throw new ResearchRefusal('earnings_reported_actual_required');
    }
  }
}
export function lifecycleReview(plan: LifecyclePlan | null, now: string, trigger: 'periodic' | 'material-event' | 'price-break' | 'fundamental-break' | 'valuation-reached' | 'reward-risk-deteriorated' | 'superior-case-or-cash', forEntry = false) {
  if (!instant(now)) throw new ResearchRefusal('review_time_invalid');
  const missing: string[] = [];
  if (!plan || !validLifecycle(plan)) return { status: 'research-review-required' as const, reasons: ['case_plan_missing'], financialEffect: 'none' as const, proposal: 'reassess' as const };
  if (now < plan.reviewedAt) missing.push('plan_not_yet_known');
  if (now >= plan.nextReviewAt) missing.push('periodic_review_due');
  if (forEntry && plan.priceRisk.method === 'close-below-level' && plan.priceRisk.levelClaimId === null) missing.push('sourced_price_risk_level_missing');
  if (plan.earnings?.comparison === null && plan.earnings.checklist.some(item => item.missingReason !== null || item.claimIds.length === 0)) missing.push('earnings_company_metrics_missing');
  if (trigger !== 'periodic') missing.push(trigger);
  const proposal = trigger === 'fundamental-break' ? 'exit' as const : trigger === 'valuation-reached' || trigger === 'reward-risk-deteriorated' ? 'reduce' as const : 'reassess' as const;
  return { status: missing.length ? 'research-review-required' as const : 'current-plan' as const, reasons: missing, financialEffect: 'none' as const, proposal, distinction: trigger === 'price-break' ? 'price-break-is-not-business-failure' : 'scenario-is-not-an-order' };
}
/** Explicitly selected public research view, not the canonical/private ledger or membership. */
export function publicLifecycleSelection(plan: LifecyclePlan, fields: readonly ('horizon' | 'reviewedAt' | 'nextReviewAt' | 'reviewReason')[]) {
  if (!validLifecycle(plan) || !fields.length || new Set(fields).size !== fields.length || fields.some(key => !['horizon', 'reviewedAt', 'nextReviewAt', 'reviewReason'].includes(key))) throw new ResearchRefusal('lifecycle_public_selection_invalid');
  return Object.fromEntries(fields.map(key => [key, structuredClone(plan[key])]));
}
