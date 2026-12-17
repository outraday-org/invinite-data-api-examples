import { sign, verify, type KeyObject } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { canonicalJson, digest, exactKeys, instant, record } from './policy.ts';
import { PACKET_LIMITS, parsePacket, validatePacket, type ResearchRequest, type ResearchResult } from './contracts.ts';
import { MEMORY_LIMITS, id, isEntry, validateEntry, type Event } from './memory/records.ts';
import { currentLifecycle, type CompanyContext } from './memory/company-context.ts';
import type { BoundContext } from './runner.ts';
import { contentDigest } from './data/provenance.ts';
import { RunnerRefusal } from './tools/process-supervisor.ts';

export const RESEARCH_WIRE = 'research-service/1';
export const RESEARCH_WIRE_BYTES = PACKET_LIMITS.bytes * 2 + 4096;
export type ResearchBinding = { request: ResearchRequest; head: string | null; listingId: string; skillHash: string; packetContractHash: string };
export type ResearchOperation = 'context' | 'commit';
export type ResearchCall = { version: typeof RESEARCH_WIRE; operation: ResearchOperation; binding: ResearchBinding; result: ResearchResult | null };
export type ResearchProjection = { context: BoundContext; lifecycle: ReturnType<typeof currentLifecycle> };
export type ResearchAnswer = { version: typeof RESEARCH_WIRE; operation: ResearchOperation; bindingHash: string; resultHash: string | null; issuedAt: string; expiresAt: string; projection: ResearchProjection | null; head: string | null };
const sha = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const nullableId = (value: unknown): value is string | null => value === null || id(value);
function refuse(): never { throw new RunnerRefusal('research_wire_invalid'); }
export function wireEncode(value: unknown): Uint8Array {
  contentDigest(value, RESEARCH_WIRE_BYTES);
  const text = JSON.stringify(value); if (Buffer.byteLength(text) > RESEARCH_WIRE_BYTES) throw new RunnerRefusal('research_wire_bytes'); return Buffer.from(text);
}
export function wireDecode(bytes: Uint8Array): unknown {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > RESEARCH_WIRE_BYTES) throw new RunnerRefusal('research_wire_bytes');
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return refuse(); }
}
export function checkBinding(value: unknown): ResearchBinding {
  if (!record(value) || !exactKeys(value, ['request', 'head', 'listingId', 'skillHash', 'packetContractHash']) || !nullableId(value.head) || !id(value.listingId) || !sha(value.skillHash) || !sha(value.packetContractHash)) return refuse();
  const request = validatePacket(value.request); if (request.kind !== 'request') return refuse();
  return { request, head: value.head, listingId: value.listingId, skillHash: value.skillHash, packetContractHash: value.packetContractHash };
}
function event(value: unknown, company: CompanyContext['request']): Event {
  if (!record(value) || !exactKeys(value, ['seq', 'id', 'entity', 'knownAt', 'recordedAt', 'decisionAt', 'data']) || !Number.isSafeInteger(value.seq) || typeof value.seq !== 'number' || value.seq < 1 || value.seq > company.watermark || !id(value.id) || value.entity !== company.entity || !instant(value.knownAt) || !instant(value.recordedAt) || !instant(value.decisionAt) || value.knownAt > value.decisionAt || value.knownAt > company.cutoff || value.recordedAt > company.cutoff || value.decisionAt > company.cutoff || !isEntry(value.data)) return refuse();
  validateEntry(value.data);
  if (value.data.kind === 'source' && (value.data.issuer !== company.entity || value.data.publicAt > value.data.observedAt || value.data.observedAt > value.knownAt || value.data.availableAt !== null && (value.data.availableAt < value.data.publicAt || value.data.availableAt > value.data.observedAt))) return refuse();
  return { seq: value.seq, id: value.id, entity: company.entity, knownAt: value.knownAt, recordedAt: value.recordedAt, decisionAt: value.decisionAt, data: value.data };
}
/** Pure decoder of the existing canonical result; no database or history computation. */
export function decodeCompanyContext(rawCompany: unknown, expected: { entity: string; cutoff: string; basis: string | null }): CompanyContext {
  if (!record(rawCompany) || !id(expected.entity) || !instant(expected.cutoff) || !nullableId(expected.basis)) return refuse();
  const request = rawCompany.request;
  if (!exactKeys(rawCompany, ['request', 'activeThesis', 'sections', 'omittedRefs', 'next', 'omitted', 'replayability']) || !record(request) || !exactKeys(request, ['entity', 'basis', 'cutoff', 'watermark', 'after', 'maxBytes', 'maxEvents', 'maxSources']) || request.entity !== expected.entity || request.basis !== expected.basis || request.cutoff !== expected.cutoff || typeof request.after !== 'number' || !Number.isSafeInteger(request.after) || request.after < 0 || !Number.isSafeInteger(request.watermark) || typeof request.watermark !== 'number' || request.watermark < request.after || typeof request.maxBytes !== 'number' || !Number.isSafeInteger(request.maxBytes) || request.maxBytes < 1000 || request.maxBytes > MEMORY_LIMITS.contextBytes || typeof request.maxEvents !== 'number' || !Number.isSafeInteger(request.maxEvents) || request.maxEvents < 1 || request.maxEvents > MEMORY_LIMITS.page || typeof request.maxSources !== 'number' || !Number.isSafeInteger(request.maxSources) || request.maxSources < 0 || request.maxSources > MEMORY_LIMITS.refs) return refuse();
  const contextRequest = { entity: expected.entity, basis: expected.basis, cutoff: expected.cutoff, after: request.after, watermark: request.watermark, maxBytes: request.maxBytes, maxEvents: request.maxEvents, maxSources: request.maxSources };
  const activeThesis = rawCompany.activeThesis === null ? null : event(rawCompany.activeThesis, contextRequest);
  if ((activeThesis?.id ?? null) !== expected.basis || activeThesis && activeThesis.data.kind !== 'thesis' || !Array.isArray(rawCompany.sections) || rawCompany.sections.length !== 7 || !Array.isArray(rawCompany.omittedRefs) || rawCompany.omittedRefs.length > MEMORY_LIMITS.page + MEMORY_LIMITS.refs || !rawCompany.omittedRefs.every(id) || !Number.isSafeInteger(rawCompany.omitted) || typeof rawCompany.omitted !== 'number' || rawCompany.omitted < 0 || rawCompany.replayability !== 'provenance-only' || !(rawCompany.next === null || typeof rawCompany.next === 'number' && Number.isSafeInteger(rawCompany.next) && rawCompany.next >= 0 && rawCompany.next <= request.watermark)) return refuse();
  const sectionNames = ['basisClaims', 'recentSources', 'corrections', 'expectations', 'questions', 'publicPosts', 'otherHistory'];
  const sections = rawCompany.sections.map((section, index) => {
    if (!record(section) || !exactKeys(section, ['name', 'events', 'omitted']) || section.name !== sectionNames[index] || !Array.isArray(section.events) || section.events.length > MEMORY_LIMITS.page || !Number.isSafeInteger(section.omitted) || typeof section.omitted !== 'number' || section.omitted < 0) return refuse();
    return { name: sectionNames[index], events: section.events.map(row => event(row, contextRequest)), omitted: section.omitted };
  });
  const allEvents = [...(activeThesis ? [activeThesis] : []), ...sections.flatMap(section => section.events)];
  const sourceRefs = new Set(allEvents.flatMap(row => row.data.kind === 'source' ? [row.id] : row.data.kind === 'claim' ? row.data.sources : []));
  if (sourceRefs.size > contextRequest.maxSources || allEvents.length > contextRequest.maxEvents || new Set(allEvents.map(row => row.id)).size !== allEvents.length) return refuse();
  const company: CompanyContext = { request: contextRequest, activeThesis, sections, omittedRefs: rawCompany.omittedRefs, next: rawCompany.next, omitted: rawCompany.omitted, replayability: 'provenance-only' };
  if (Buffer.byteLength(canonicalJson(company)) > contextRequest.maxBytes) return refuse();
  return company;
}
/** Validate the canonical projection, NEVER query/reconstruct history on the Pi side. */
export function checkProjection(value: unknown, binding: ResearchBinding): ResearchProjection {
  if (!record(value) || !exactKeys(value, ['context', 'lifecycle']) || !record(value.context)) return refuse();
  const context = value.context;
  if (!exactKeys(context, ['basisVersion', 'company', 'snapshot', 'posts', 'provenance']) || context.basisVersion !== binding.request.versions.basisThesis) return refuse();
  const company = decodeCompanyContext(context.company, { entity: binding.request.identity.entityKey, cutoff: binding.request.cutoffAt, basis: binding.head });
  if (company.request.after !== 0 || company.request.maxBytes !== MEMORY_LIMITS.contextBytes || company.request.maxEvents !== MEMORY_LIMITS.page || company.request.maxSources !== MEMORY_LIMITS.refs) return refuse();
  if (!record(context.snapshot) || !exactKeys(context.snapshot, ['reference', 'data']) || !isDeepStrictEqual(context.snapshot.reference, binding.request.snapshot) || digest(context.snapshot.data) !== binding.request.snapshot.sha256 || !Array.isArray(context.posts) || context.posts.length !== binding.request.postContext.length || !record(context.provenance) || !exactKeys(context.provenance, ['sources', 'manifests']) || !Array.isArray(context.provenance.sources) || !Array.isArray(context.provenance.manifests)) return refuse();
  const posts = context.posts.map((post, index) => {
    if (!record(post) || !exactKeys(post, ['reference', 'data']) || !isDeepStrictEqual(post.reference, binding.request.postContext[index]) || digest(post.data) !== binding.request.postContext[index].sha256) return refuse();
    return { reference: binding.request.postContext[index], data: post.data };
  });
  const evidenceAt = new Date().toISOString();
  const sourcePacket = parsePacket(canonicalJson({ schemaVersion: 1, kind: 'result', jobId: binding.request.jobId, requestDigest: digest(binding.request), completedAt: evidenceAt, decisionAt: evidenceAt, sources: context.provenance.sources, claims: [], interpretations: [], thesisCandidates: [], proposedChanges: [], coverage: [], numericAnalysis: [], artifacts: [] }));
  if (sourcePacket.kind !== 'result') return refuse();
  const manifests = context.provenance.manifests.map(manifest => { if (!record(manifest) || !exactKeys(manifest, ['id', 'sha256']) || !id(manifest.id) || !sha(manifest.sha256)) return refuse(); return { id: manifest.id, sha256: manifest.sha256 }; });
  if (manifests.length > 32 || new Set(manifests.map(row => row.id)).size !== manifests.length || sourcePacket.sources.some(source => source.availableAt !== null && source.availableAt > binding.request.cutoffAt || !manifests.some(manifest => isDeepStrictEqual(manifest, source.reference)))) return refuse();
  const projected: BoundContext = { basisVersion: context.basisVersion, company, snapshot: { reference: binding.request.snapshot, data: context.snapshot.data }, posts, provenance: { sources: sourcePacket.sources, manifests } };
  const lifecycle = currentLifecycle(company, binding.listingId);
  if (!isDeepStrictEqual(value.lifecycle, lifecycle)) return refuse();
  return { context: projected, lifecycle };
}
export function decodeResearchCall(bytes: Uint8Array, expected: ResearchBinding): ResearchCall {
  const raw = wireDecode(bytes);
  if (!record(raw) || !exactKeys(raw, ['version', 'operation', 'binding', 'result']) || raw.version !== RESEARCH_WIRE || !['context', 'commit'].includes(String(raw.operation))) return refuse();
  const binding = checkBinding(raw.binding); if (!isDeepStrictEqual(binding, expected)) throw new RunnerRefusal('research_scope_mismatch');
  const result = raw.result === null ? null : validatePacket(raw.result);
  if (raw.operation === 'context' && result !== null || raw.operation === 'commit' && (!result || result.kind !== 'result' || result.jobId !== binding.request.jobId || result.requestDigest !== digest(binding.request))) return refuse();
  if (result?.kind === 'result' && (result.completedAt >= binding.request.deadlineAt || result.completedAt > new Date().toISOString() || result.decisionAt < binding.request.requestedAt || result.sources.some(source => source.availableAt !== null && source.availableAt > binding.request.cutoffAt) || result.thesisCandidates.some(candidate => candidate.basisVersion !== binding.request.versions.basisThesis) || result.proposedChanges.some(change => change.symbol !== binding.request.identity.symbol))) return refuse();
  return { version: RESEARCH_WIRE, operation: raw.operation === 'context' ? 'context' : 'commit', binding, result: result?.kind === 'result' ? result : null };
}
const signedDigest = (value: unknown) => Buffer.from(`${RESEARCH_WIRE}\n${contentDigest(value, RESEARCH_WIRE_BYTES)}`);
export function signResearchAnswer(answer: ResearchAnswer, key: KeyObject): Uint8Array {
  if (key.type !== 'private' || key.asymmetricKeyType !== 'ed25519') return refuse();
  return wireEncode({ answer, signature: sign(null, signedDigest(answer), key).toString('base64') });
}
export function verifyResearchAnswer(bytes: Uint8Array, call: ResearchCall, publicKey: KeyObject, now = new Date().toISOString()): ResearchAnswer {
  const raw = wireDecode(bytes); if (!record(raw) || !exactKeys(raw, ['answer', 'signature']) || !record(raw.answer) || typeof raw.signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/u.test(raw.signature) || publicKey.type !== 'public' || publicKey.asymmetricKeyType !== 'ed25519') return refuse();
  if (!verify(null, signedDigest(raw.answer), publicKey, Buffer.from(raw.signature, 'base64'))) throw new RunnerRefusal('research_signature_invalid');
  const answer = raw.answer;
  if (!exactKeys(answer, ['version', 'operation', 'bindingHash', 'resultHash', 'issuedAt', 'expiresAt', 'projection', 'head']) || answer.version !== RESEARCH_WIRE || answer.operation !== call.operation || answer.bindingHash !== digest(call.binding) || answer.resultHash !== (call.result ? digest(call.result) : null) || !instant(answer.issuedAt) || !instant(answer.expiresAt) || answer.issuedAt < call.binding.request.requestedAt || answer.issuedAt > now || answer.expiresAt <= now || Date.parse(answer.expiresAt) - Date.parse(answer.issuedAt) > 5000 || answer.expiresAt > call.binding.request.deadlineAt || !nullableId(answer.head)) return refuse();
  const projection = answer.projection === null ? null : checkProjection(answer.projection, call.binding);
  const expectedHead = call.result?.thesisCandidates[0] ? digest({ jobId: call.binding.request.jobId, request: call.result.requestDigest, candidate: call.result.thesisCandidates[0] }) : call.binding.head;
  if (call.operation === 'context' && (!projection || answer.head !== call.binding.head) || call.operation === 'commit' && (projection !== null || answer.head !== expectedHead)) return refuse();
  return { version: RESEARCH_WIRE, operation: call.operation, bindingHash: digest(call.binding), resultHash: call.result ? digest(call.result) : null, issuedAt: answer.issuedAt, expiresAt: answer.expiresAt, projection, head: answer.head };
}
