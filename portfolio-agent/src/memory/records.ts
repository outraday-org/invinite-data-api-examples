import { shape, text, instant, oneOf, canonicalJson } from '../policy.ts';
import { validLifecycleSet } from './lifecycle.ts';
import type { LifecyclePlan } from './lifecycle.ts';

export const MEMORY_LIMITS = Object.freeze({ eventBytes: 24_000, batch: 64, refs: 32, excerptBytes: 8_000, page: 100, contextBytes: 48_000, sections: 8 });
export class ResearchRefusal extends Error { readonly code: string; constructor(code: string) { super(code); this.code = code; } }
export const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value);
export const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const refs = (value: unknown): value is string[] => Array.isArray(value) && value.length <= MEMORY_LIMITS.refs && value.every(id) && new Set(value).size === value.length;
export const nullableId = (value: unknown) => value === null || id(value);
export type Source = { kind: 'source'; issuer: string; provider: string; providerEntityId: string; identityMapping: string; url: string; document: string; accession: string; vintage: string; locator: string; fiscalPeriod: string; publicAt: string; availableAt: string | null; observedAt: string; provenanceHash: string; supersedes: string | null };
export type Claim = { kind: 'claim'; category: 'fact' | 'interpretation' | 'expectation' | 'counterevidence' | 'correction' | 'question' | 'catalyst' | 'invalidation'; text: string; value: number | null; period: string; unit: string; currency: string; calculation: 'reported' | 'calculated' | 'not-numeric'; sources: string[]; lineage: string[]; supersedes: string | null; reason: string; listing: string | null };
export type Thesis = { kind: 'thesis'; basis: string | null; policyDigest: string; title: string; reason: string; support: string[]; counter: string[]; expectations: string[]; questions: string[]; invalidations: string[]; catalysts: string[]; lifecycle: LifecyclePlan[] | null };
export type WatchProposal = { kind: 'watchProposal'; action: 'candidateCold' | 'candidateHot' | 'proposedRemoval' | 'proposedMove'; sheetFingerprint: string; reason: string; evidence: string[] };
export type MembershipReceipt = { kind: 'membershipReceipt'; operationId: string; sheetFingerprint: string; publicationRef: string; reconciliationRef: string; before: 'cold' | 'hot' | 'absent'; after: 'cold' | 'hot' | 'absent' };
export type PublicPost = { kind: 'publicPost'; url: string; text: string; publishedAt: string };
export type Entry = Source | Claim | Thesis | WatchProposal | MembershipReceipt | PublicPost;
export type Event = { seq: number; id: string; entity: string; knownAt: string; recordedAt: string; decisionAt: string; data: Entry };
const url = (value: unknown) => { try { if (typeof value !== 'string' || value.length > 2000) return false; const parsed = new URL(value); return parsed.protocol === 'https:' && !parsed.username && !parsed.password; } catch { return false; } };
const finite = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value));
const validators = {
  source: shape({ kind: oneOf('source'), issuer: id, provider: id, providerEntityId: id, identityMapping: text, url, document: text, accession: text, vintage: id, locator: text, fiscalPeriod: text, publicAt: instant, availableAt: value => value === null || instant(value), observedAt: instant, provenanceHash: hash, supersedes: nullableId }),
  claim: shape({ kind: oneOf('claim'), category: oneOf('fact', 'interpretation', 'expectation', 'counterevidence', 'correction', 'question', 'catalyst', 'invalidation'), text, value: finite, period: text, unit: text, currency: value => typeof value === 'string' && /^(?:[A-Z]{3}|N\/A)$/.test(value), calculation: oneOf('reported', 'calculated', 'not-numeric'), sources: refs, lineage: refs, supersedes: nullableId, reason: text, listing: nullableId }),
  thesis: shape({ kind: oneOf('thesis'), basis: nullableId, policyDigest: hash, title: text, reason: text, support: refs, counter: refs, expectations: refs, questions: refs, invalidations: refs, catalysts: refs, lifecycle: validLifecycleSet }),
  watchProposal: shape({ kind: oneOf('watchProposal'), action: oneOf('candidateCold', 'candidateHot', 'proposedRemoval', 'proposedMove'), sheetFingerprint: hash, reason: text, evidence: refs }),
  membershipReceipt: shape({ kind: oneOf('membershipReceipt'), operationId: id, sheetFingerprint: hash, publicationRef: text, reconciliationRef: text, before: oneOf('cold', 'hot', 'absent'), after: oneOf('cold', 'hot', 'absent') }),
  publicPost: shape({ kind: oneOf('publicPost'), url, text, publishedAt: instant }),
};
export function isEntry(value: unknown): value is Entry {
  if (!value || typeof value !== 'object' || !('kind' in value)) return false;
  switch (value.kind) {
    case 'source': return validators.source(value);
    case 'claim': return validators.claim(value);
    case 'thesis': return validators.thesis(value);
    case 'watchProposal': return validators.watchProposal(value);
    case 'membershipReceipt': return validators.membershipReceipt(value);
    case 'publicPost': return validators.publicPost(value);
    default: return false;
  }
}
export function validateEntry(data: Entry): void {
  if (!data || !Object.hasOwn(validators, data.kind) || !validators[data.kind](data) || Buffer.byteLength(canonicalJson(data)) > MEMORY_LIMITS.eventBytes) throw new ResearchRefusal('research_record_invalid');
  if (data.kind === 'claim' && ((data.value === null) !== (data.calculation === 'not-numeric') || (data.calculation === 'calculated' && data.lineage.length === 0) || (data.calculation === 'reported' && data.sources.length === 0) || (data.category === 'correction' && (!data.supersedes || !data.reason)))) throw new ResearchRefusal('claim_lineage_invalid');
}
