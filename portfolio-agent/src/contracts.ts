import { canonicalJson, instant, record } from './policy.ts';
import { validLifecycleSet } from './memory/lifecycle.ts';
import type { LifecyclePlan } from './memory/lifecycle.ts';

export const PACKET_LIMITS = Object.freeze({ bytes: 262144, depth: 12, stringBytes: 4096, collection: 128, sources: 64, manifests: 32, questionBytes: 2048 });
export type Reference = { id: string; sha256: string };
export type ResearchRequest = {
  schemaVersion: 1; kind: 'request'; jobId: string;
  identity: { entityKey: string; assetType: 'us_stock'; symbol: string; exchange: string };
  cutoffAt: string; requestedAt: string; deadlineAt: string;
  versions: { policy: string; tools: string; basisThesis: string };
  question: string; snapshot: Reference; postContext: Reference[];
};
/** First independently evidenced customer availability of the exact referenced source vintage; null is unknown.
 * Never infer it from publication, receipt or retrieval. It proves no other revision was available then.
 * retrievedAt is this read's receipt, observedAt its local evidence consumption (both <= decisionAt).
 * The rich manifest separately retains source publication, pipeline first observation and revision chronology. */
export type Source = { id: string; reference: Reference; availableAt: string | null; retrievedAt: string; observedAt: string };
export type ResearchResult = {
  schemaVersion: 1; kind: 'result'; jobId: string; requestDigest: string;
  completedAt: string; decisionAt: string; sources: Source[];
  claims: { id: string; text: string; sourceIds: string[] }[];
  interpretations: { text: string; claimIds: string[] }[];
  thesisCandidates: { basisVersion: string; text: string; claimIds: string[]; lifecycle: LifecyclePlan[] | null }[];
  proposedChanges: { kind: 'trade' | 'watch'; action: 'add' | 'remove' | 'reduce' | 'move'; symbol: string; rationale: string }[];
  coverage: { topic: string; status: 'covered' | 'refused' | 'unavailable'; code: string }[];
  numericAnalysis: { name: string; value: number; unit: string; sourceIds: string[]; observedAt: string }[];
  artifacts: { reference: Reference; mediaType: 'image/png' | 'video/mp4' | 'application/json'; bytes: number }[];
};
export type ResearchError = { schemaVersion: 1; kind: 'error'; jobId: string; occurredAt: string; code: 'blocked_policy' | 'deadline' | 'data_unavailable' | 'capability_unavailable' | 'invalid_request'; retryableRead: boolean };
export type ResearchPacket = ResearchRequest | ResearchResult | ResearchError;
export class PacketRefusal extends Error { readonly code: string; constructor(code: string) { super(code); this.code = code; } }
type Rule = (value: unknown) => boolean;
const string: Rule = value => typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= PACKET_LIMITS.stringBytes && !/[\u0000-\u001f]/.test(value);
const identifier: Rule = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value);
const hash: Rule = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const finite: Rule = value => typeof value === 'number' && Number.isFinite(value);
const count: Rule = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const choice = (...options: unknown[]): Rule => value => options.includes(value);
const array = (rule: Rule, max = PACKET_LIMITS.collection): Rule => value => Array.isArray(value) && value.length <= max && value.every(rule);
function object(fields: Record<string, Rule>): Rule {
  return value => {
    if (!record(value)) return false;
    for (const key of Object.keys(value)) if (!Object.hasOwn(fields, key)) throw new PacketRefusal('unknown_field');
    return Object.keys(value).length === Object.keys(fields).length && Object.entries(fields).every(([name, rule]) => rule(value[name]));
  };
}
const reference = object({ id: identifier, sha256: hash });
const request = object({ schemaVersion: choice(1), kind: choice('request'), jobId: identifier,
  identity: object({ entityKey: identifier, assetType: choice('us_stock'), symbol: identifier, exchange: identifier }),
  cutoffAt: instant, requestedAt: instant, deadlineAt: instant,
  versions: object({ policy: hash, tools: hash, basisThesis: identifier }),
  question: value => string(value) && typeof value === 'string' && Buffer.byteLength(value) <= PACKET_LIMITS.questionBytes,
  snapshot: reference, postContext: array(reference),
});
const result = object({ schemaVersion: choice(1), kind: choice('result'), jobId: identifier, requestDigest: hash, completedAt: instant, decisionAt: instant,
  sources: array(object({ id: identifier, reference, availableAt: value => value === null || instant(value), retrievedAt: instant, observedAt: instant }), PACKET_LIMITS.sources),
  claims: array(object({ id: identifier, text: string, sourceIds: array(identifier) })),
  interpretations: array(object({ text: string, claimIds: array(identifier) })),
  thesisCandidates: array(object({ basisVersion: identifier, text: string, claimIds: array(identifier), lifecycle: validLifecycleSet })),
  proposedChanges: array(object({ kind: choice('trade', 'watch'), action: choice('add', 'remove', 'reduce', 'move'), symbol: identifier, rationale: string })),
  coverage: array(object({ topic: string, status: choice('covered', 'refused', 'unavailable'), code: identifier })),
  numericAnalysis: array(object({ name: identifier, value: finite, unit: identifier, sourceIds: array(identifier), observedAt: instant })),
  artifacts: array(object({ reference, mediaType: choice('image/png', 'video/mp4', 'application/json'), bytes: count }), PACKET_LIMITS.manifests),
});
const error = object({ schemaVersion: choice(1), kind: choice('error'), jobId: identifier, occurredAt: instant,
  code: choice('blocked_policy', 'deadline', 'data_unavailable', 'capability_unavailable', 'invalid_request'), retryableRead: value => typeof value === 'boolean' });
function structural(value: unknown, depth = 0): void {
  if (depth > PACKET_LIMITS.depth) throw new PacketRefusal('packet_too_deep');
  if (typeof value === 'string' && Buffer.byteLength(value) > PACKET_LIMITS.stringBytes) throw new PacketRefusal('string_too_large');
  if (Array.isArray(value)) {
    if (value.length > PACKET_LIMITS.collection) throw new PacketRefusal('collection_too_large');
    for (const item of value) structural(item, depth + 1);
  } else if (record(value)) {
    if (Object.keys(value).length > PACKET_LIMITS.collection) throw new PacketRefusal('collection_too_large');
    for (const [key, item] of Object.entries(value)) { structural(key, depth + 1); structural(item, depth + 1); }
  } else if (value !== null && !['string', 'boolean', 'number'].includes(typeof value)) throw new PacketRefusal('packet_not_json');
}
function isPacket(value: unknown): value is ResearchPacket {
  if (!record(value)) return false;
  if (value.schemaVersion !== 1) throw new PacketRefusal('unsupported_schema_version');
  return value.kind === 'request' ? request(value) : value.kind === 'result' ? result(value) : value.kind === 'error' ? error(value) : false;
}
export function validatePacket(value: unknown): ResearchPacket {
  structural(value);
  if (!isPacket(value)) throw new PacketRefusal('packet_shape_invalid');
  if (value.kind === 'request' && (value.cutoffAt > value.requestedAt || value.requestedAt >= value.deadlineAt)) throw new PacketRefusal('packet_time_invalid');
  if (value.kind === 'result') {
    const sourceIds = new Set(value.sources.map(source => source.id));
    const claimIds = new Set(value.claims.map(claim => claim.id));
    if (sourceIds.size !== value.sources.length || claimIds.size !== value.claims.length || new Set(value.coverage.map(row => row.topic)).size !== value.coverage.length) throw new PacketRefusal('duplicate_reference');
    if (value.sources.some(source => source.availableAt !== null && source.availableAt > source.retrievedAt || source.retrievedAt > source.observedAt || source.observedAt > value.decisionAt) || value.decisionAt > value.completedAt) throw new PacketRefusal('packet_time_invalid');
    if (value.claims.some(claim => claim.sourceIds.some(id => !sourceIds.has(id))) || value.numericAnalysis.some(analysis => analysis.sourceIds.some(id => !sourceIds.has(id)) || analysis.observedAt > value.decisionAt) || [...value.interpretations, ...value.thesisCandidates].some(interpretation => interpretation.claimIds.some(id => !claimIds.has(id)))) throw new PacketRefusal('reference_missing');
  }
  if (Buffer.byteLength(canonicalJson(value)) > PACKET_LIMITS.bytes) throw new PacketRefusal('packet_too_large');
  return value;
}
export function parsePacket(input: Uint8Array | string): ResearchPacket {
  if (Buffer.byteLength(input) > PACKET_LIMITS.bytes) throw new PacketRefusal('packet_too_large');
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(typeof input === 'string' ? Buffer.from(input) : input)); }
  catch { throw new PacketRefusal('packet_malformed'); }
  return validatePacket(value);
}
export const encodePacket = (value: ResearchPacket): string => canonicalJson(validatePacket(value));
