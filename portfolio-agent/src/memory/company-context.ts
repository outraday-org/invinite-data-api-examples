import { canonicalJson, instant } from '../policy.ts';
import { MEMORY_LIMITS, ResearchRefusal, id } from './records.ts';
import type { Event } from './records.ts';
import type { ResearchStore } from './store.ts';
import { lifecycleReview, lifecycleRefs } from './lifecycle.ts';

export type ContextRequest = { entity: string; basis: string | null; cutoff: string; watermark: number; after: number; maxBytes: number; maxEvents: number; maxSources: number };
export type CompanyContext = { request: ContextRequest; activeThesis: Event | null; sections: { name: string; events: Event[]; omitted: number }[]; omittedRefs: string[]; next: number | null; omitted: number; replayability: 'provenance-only'; };
const visible = (event: Event, request: ContextRequest) => event.entity === request.entity && event.seq <= request.watermark && event.knownAt <= request.cutoff && event.recordedAt <= request.cutoff && event.decisionAt <= request.cutoff;
export function companyContext(store: ResearchStore, request: ContextRequest): CompanyContext {
  if (!id(request.entity) || !instant(request.cutoff) || ![request.maxBytes, request.maxEvents, request.maxSources].every(Number.isSafeInteger) || request.maxBytes < 1000 || request.maxBytes > MEMORY_LIMITS.contextBytes || request.maxEvents < 1 || request.maxEvents > MEMORY_LIMITS.page || request.maxSources < 0 || request.maxSources > MEMORY_LIMITS.refs) throw new ResearchRefusal('context_bounds_invalid');
  const page = store.history(request.entity, request.cutoff, request.watermark, request.after, request.maxEvents);
  const activeThesis = request.basis === null ? null : store.get(request.basis);
  if (request.basis !== null && (!activeThesis || activeThesis.data.kind !== 'thesis' || !visible(activeThesis, request))) throw new ResearchRefusal('context_basis_not_visible');
  const referenced = activeThesis?.data.kind === 'thesis' ? [...activeThesis.data.support, ...activeThesis.data.counter, ...activeThesis.data.expectations, ...activeThesis.data.questions, ...activeThesis.data.invalidations, ...activeThesis.data.catalysts, ...(activeThesis.data.lifecycle ? activeThesis.data.lifecycle.flatMap(lifecycleRefs) : [])] : [];
  const sections: CompanyContext['sections'] = ['basisClaims', 'recentSources', 'corrections', 'expectations', 'questions', 'publicPosts', 'otherHistory'].map(name => ({ name, events: [], omitted: 0 }));
  const context: CompanyContext = { request, activeThesis, sections, omittedRefs: [], next: page.next, omitted: page.omitted - (activeThesis && activeThesis.seq > (page.events.at(-1)?.seq ?? request.after) ? 1 : 0), replayability: 'provenance-only' };
  if (Buffer.byteLength(canonicalJson(context)) > request.maxBytes) throw new ResearchRefusal('context_basis_exceeds_budget');
  const recentSources = store.recentSources(request.entity, request.cutoff, request.watermark, request.maxSources);
  const entries = [...new Set([...recentSources.map(event => event.id), ...referenced, ...page.events.map(event => event.id)])].map(eventId => store.get(eventId)).filter(event => event !== null && event.id !== request.basis && visible(event, request));
  const pageIds = new Set(page.events.map(event => event.id));
  const pageLast = page.events.at(-1)?.seq ?? request.after;
  const sourceRefs = new Set<string>();
  let eventCount = activeThesis ? 1 : 0;
  for (const entry of entries) {
    const name = referenced.includes(entry.id) ? 'basisClaims' : entry.data.kind === 'source' ? 'recentSources' : entry.data.kind === 'publicPost' ? 'publicPosts' : entry.data.kind === 'claim' && entry.data.category === 'correction' ? 'corrections' : entry.data.kind === 'claim' && entry.data.category === 'expectation' ? 'expectations' : entry.data.kind === 'claim' && entry.data.category === 'question' ? 'questions' : 'otherHistory';
    const section = sections.find(candidate => candidate.name === name)!;
    const entrySources = entry.data.kind === 'source' ? [entry.id] : entry.data.kind === 'claim' ? entry.data.sources : [];
    const nextSources = new Set([...sourceRefs, ...entrySources]);
    const sourceLimited = nextSources.size > request.maxSources;
    section.events.push(entry);
    const alreadyCountedOmitted = !pageIds.has(entry.id) && entry.seq > pageLast;
    if (sourceLimited || eventCount >= request.maxEvents || Buffer.byteLength(canonicalJson(context)) > request.maxBytes) { section.events.pop(); section.omitted += 1; if (!alreadyCountedOmitted) context.omitted += 1; context.omittedRefs.push(entry.id); }
    else { if (alreadyCountedOmitted) context.omitted -= 1; eventCount += 1; for (const sourceRef of nextSources) sourceRefs.add(sourceRef); }
  }
  // Continuations always refer to canonical events, not a summary rewritten to fit.
  if (context.omitted && context.next === null) context.next = request.after;
  if (Buffer.byteLength(canonicalJson(context)) > request.maxBytes) throw new ResearchRefusal('context_envelope_exceeds_budget');
  return context;
}
export function currentLifecycle(context: CompanyContext, listingId: string) {
  const plan = context.activeThesis?.data.kind === 'thesis' ? context.activeThesis.data.lifecycle?.find(candidate => candidate.listingId === listingId) ?? null : null;
  return { plan: structuredClone(plan), review: lifecycleReview(plan, context.request.cutoff, 'periodic'), financialAuthority: 'none' as const };
}
export function paperResearchPlan(context: CompanyContext) {
  const thesis = context.activeThesis;
  if (!thesis || thesis.data.kind !== 'thesis') throw new ResearchRefusal('case_plan_missing');
  return { thesisVersion: thesis.id, thesis: structuredClone(thesis.data) };
}
export function companyMarkdown(context: CompanyContext): string {
  const line = (event: Event) => `${event.id} · ${event.knownAt} · ${canonicalJson(event.data)}`;
  const reviews = context.activeThesis?.data.kind === 'thesis' && context.activeThesis.data.lifecycle ? context.activeThesis.data.lifecycle.map(plan => ({ listingId: plan.listingId, review: currentLifecycle(context, plan.listingId).review })) : [{ listingId: null, review: lifecycleReview(null, context.request.cutoff, 'periodic') }];
  const markdown = [`# ${context.request.entity}`, `Cutoff ${context.request.cutoff}; watermark ${context.request.watermark}; provenance only (raw payload replay is not promised).`, ...(context.activeThesis ? ['## Active thesis', line(context.activeThesis)] : []), '## Lifecycle review (no financial authority)', canonicalJson(reviews), ...context.sections.flatMap(section => [`## ${section.name}`, ...section.events.map(line), `Omitted: ${section.omitted}`]), `History omitted: ${context.omitted}; continuation: ${context.next ?? 'none'}; omitted references: ${context.omittedRefs.join(', ') || 'none'}`].join('\n\n');
  if (Buffer.byteLength(markdown) > context.request.maxBytes) throw new ResearchRefusal('markdown_exceeds_budget');
  return markdown;
}
/** A closure of narrow calls, not a database path, connection, or mutation authority. */
export function marketingResearchReader(store: ResearchStore) {
  return Object.freeze({ context: (request: ContextRequest) => companyContext(store, request) });
}
export function selectedPublicExport(store: ResearchStore, selections: { eventId: string; clearedFields: string[]; clearanceRef: string }[]) {
  if (!Array.isArray(selections) || selections.length < 1 || selections.length > 20) throw new ResearchRefusal('explicit_export_selection_required');
  const output = selections.map(selection => {
    if (!id(selection.eventId) || !id(selection.clearanceRef) || !Array.isArray(selection.clearedFields) || selection.clearedFields.length > 8 || !selection.clearedFields.every(field => ['kind', 'title', 'text', 'value', 'period', 'unit', 'currency', 'calculation'].includes(field))) throw new ResearchRefusal('export_redaction_invalid');
    const event = store.get(selection.eventId); if (!event) throw new ResearchRefusal('export_event_missing');
    return { clearanceRef: selection.clearanceRef, fields: Object.fromEntries(Object.entries(event.data).filter(([key]) => selection.clearedFields.includes(key))) };
  });
  if (Buffer.byteLength(canonicalJson(output)) > MEMORY_LIMITS.contextBytes) throw new ResearchRefusal('export_too_large');
  return output;
}
export function earningsComparison(previous: Event, actual: Event, consensus: Event | null) {
  if (previous.entity !== actual.entity || previous.data.kind !== 'claim' || previous.data.category !== 'expectation' || actual.data.kind !== 'claim' || actual.data.category !== 'fact' || actual.data.calculation !== 'reported' || !actual.data.sources.length || previous.data.value === null || actual.data.value === null || previous.data.period !== actual.data.period || previous.data.unit !== actual.data.unit || previous.data.currency !== actual.data.currency || previous.knownAt > actual.knownAt) throw new ResearchRefusal('earnings_actual_source_required');
  if (consensus && (consensus.entity !== actual.entity || consensus.data.kind !== 'claim' || consensus.data.category !== 'expectation' || consensus.data.value === null || !consensus.data.sources.length || consensus.data.period !== actual.data.period || consensus.data.currency !== actual.data.currency || consensus.data.unit !== actual.data.unit || consensus.knownAt > actual.knownAt)) throw new ResearchRefusal('consensus_not_comparable');
  return { previousExpectation: previous.data.value, actual: actual.data.value, actualSources: actual.data.sources, expectationDelta: actual.data.value - previous.data.value, consensus: consensus?.data.kind === 'claim' ? consensus.data.value : null, beat: consensus?.data.kind === 'claim' && consensus.data.value !== null ? actual.data.value > consensus.data.value : null };
}
