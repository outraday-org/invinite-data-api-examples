import { createHash } from 'node:crypto';
import { instant, text } from '../policy.ts';
import { DataRefusal } from '@invinite-examples/research-data/budget';
export type Rights = { reference: string; provider: 'data-mcp' | 'massive' | 'data-news'; privateCompute: boolean; privateCache: boolean; retainUntil: string; derivedText: { x: boolean; bluesky: boolean }; image: { x: boolean; bluesky: boolean } };
export function requireRights(rights: Rights, provider: Rights['provider'], now: string, channel?: 'x' | 'bluesky', medium: 'derivedText' | 'image' = 'derivedText') {
  if (!instant(now) || rights?.provider !== provider || !text(rights.reference) || rights.privateCompute !== true || rights.privateCache !== true || !instant(rights.retainUntil) || rights.retainUntil <= now || !rights.derivedText || !rights.image || (channel && rights[medium][channel] !== true)) throw new DataRefusal('rights_required');
}
export function safeSourceUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2000) throw new DataRefusal('source_url');
  try { const parsed = new URL(value); if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash || /^localhost$|\.local$|^[\d.]+$|:/iu.test(parsed.hostname)) throw new Error(); return parsed.href; }
  catch { throw new DataRefusal('source_url'); }
}
export type Vintage = { publishedAt: string | null; publicationPrecision: 'instant' | 'day' | 'unknown'; pipelineAvailableAt: string | null; pipelinePublishedAt: string | null; receivedAt: string; observedAt: string; readAt: string; revision: string; contentHash: string };
export function validateVintage(value: Vintage, cutoff: string) {
  if (!instant(cutoff) || !value || !instant(value.receivedAt) || !instant(value.observedAt) || !instant(value.readAt) || !text(value.revision) || !/^[a-f0-9]{64}$/u.test(value.contentHash) || !['instant', 'day', 'unknown'].includes(value.publicationPrecision)) throw new DataRefusal('vintage_invalid');
  for (const time of [value.publishedAt, value.pipelineAvailableAt, value.pipelinePublishedAt]) if (time !== null && !instant(time)) throw new DataRefusal('vintage_invalid');
  if (value.publicationPrecision !== 'unknown' && value.publishedAt === null) throw new DataRefusal('vintage_invalid');
  if (value.receivedAt > value.observedAt || value.observedAt > value.readAt || value.readAt > cutoff || [value.publishedAt, value.pipelineAvailableAt, value.pipelinePublishedAt].some(time => time !== null && time > cutoff)) throw new DataRefusal('source_not_known_at_cutoff');
}
export function assertCurrent(expected: Pick<Vintage, 'revision' | 'contentHash'>, current: Pick<Vintage, 'revision' | 'contentHash'> | null, visible: boolean) {
  if (!visible || !current) throw new DataRefusal('source_withdrawn');
  if (expected.revision !== current.revision || expected.contentHash !== current.contentHash) throw new DataRefusal('source_revised');
}
export type NumericEvidence = { issuer: string; listing: string | null; period: string; unit: string; currency: string | null; value: number; classification: 'reported' | 'calculated' | 'guidance' | 'consensus'; namedSource?: string; accession: string; locator: string; lineage: unknown[]; vintage: Vintage };
export function compareNumeric(left: NumericEvidence, right: NumericEvidence) {
  if (left.issuer !== right.issuer || left.period !== right.period || left.unit !== right.unit || left.currency !== right.currency || left.classification !== right.classification) throw new DataRefusal('financial_basis_mismatch');
  for (const evidence of [left, right]) {
    if (!Number.isFinite(evidence.value) || !text(evidence.period) || !text(evidence.unit) || !['reported', 'calculated', 'guidance', 'consensus'].includes(evidence.classification) || evidence.currency !== null && !/^[A-Z]{3}$/u.test(evidence.currency)) throw new DataRefusal('financial_value_invalid');
    if (!Array.isArray(evidence.lineage) || evidence.classification === 'calculated' && evidence.lineage.length === 0 || ['guidance', 'consensus'].includes(evidence.classification) && !text(evidence.namedSource)) throw new DataRefusal('financial_lineage_invalid');
  }
  const difference = left.value - right.value;
  if (!Number.isFinite(difference)) throw new DataRefusal('financial_value_invalid');
  return difference;
}
const DATASET_MAX_BYTES = 192 * 1024 * 1024;
export function contentDigest(value: unknown, maxBytes = DATASET_MAX_BYTES): string {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > DATASET_MAX_BYTES) throw new DataRefusal('dataset_size');
  const hash = createHash('sha256'); let bytes = 0; let nodes = 0;
  const write = (part: string) => { bytes += Buffer.byteLength(part); if (bytes > maxBytes) throw new DataRefusal('dataset_size'); hash.update(part); };
  const walk = (entry: unknown, depth: number) => {
    nodes += 1; if (depth > 32 || nodes > 10_000_000) throw new DataRefusal('dataset_structure');
    if (Array.isArray(entry)) { if (entry.length > 25000) throw new DataRefusal('dataset_structure'); write('['); entry.forEach((child, index) => { if (index) write(','); walk(child, depth + 1); }); write(']'); return; }
    if (entry !== null && typeof entry === 'object') {
      if (Object.getPrototypeOf(entry) !== Object.prototype || Object.keys(entry).length > 25000) throw new DataRefusal('dataset_structure');
      write('{'); Object.keys(entry).sort().forEach((key, index) => { if (index) write(','); write(JSON.stringify(key)); write(':'); walk(Reflect.get(entry, key), depth + 1); }); write('}'); return;
    }
    if (entry !== null && !['string', 'boolean', 'number'].includes(typeof entry) || typeof entry === 'number' && !Number.isFinite(entry)) throw new DataRefusal('dataset_structure');
    // Scalar JSON has no key-order question. Do not accidentally apply the
    // policy serializer's smaller envelope to one permitted source string.
    const scalar = JSON.stringify(entry);
    if (typeof scalar !== 'string') throw new DataRefusal('dataset_structure');
    write(scalar);
  };
  walk(value, 0); return hash.digest('hex');
}
