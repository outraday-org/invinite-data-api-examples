import { canonicalJson, digest, exactKeys, shape, oneOf, record, text, instant } from './policy.ts';
import { proposePaperTrade, type PaperProposal } from './paper/proposal.ts';
import { newsContentDigest } from './data/news-evidence.ts';

export type BasisCell = { sheetId: number; row: number; column: number; kind: 'blank' | 'text' | 'number' | 'percent' | 'date-serial' | 'boolean'; value: string | number | boolean | null; formula: string | null };
export type SheetBasis = { snapshotId: string; spreadsheetId: string; mappingVersion: string; mappingDigest: string; schemaDigest: string; contentFingerprint: string; structureFingerprint: string; actionDigest: string; windowDigest: string; observedAt: number; expiresAt: number; cells: BasisCell[] };
export type BundleDelta = { kind: 'none' } | { kind: 'intent'; intentDigest: string } | { kind: 'watch'; symbol: string; from: 'absent' | 'cold' | 'hot'; to: 'absent' | 'cold' | 'hot' } | { kind: 'trade'; proposal: PaperProposal };
export type BundlePart = { id: string; text: string; media: { sha256: string; bytes: number; mediaType: 'image/png' | 'video/mp4'; altText: string }[] };
export type BundleVariant = { platform: 'x' | 'bluesky'; accountId: string; mode: 'api' | 'manual'; target: { kind: 'original' } | { kind: 'reply' | 'quote'; id: string }; parts: BundlePart[] };
export type ExactBundle = {
  schemaVersion: 1; bundleId: string; revisionId: string; revision: number; ownerId: string; policyVersion: string; policyDigest: string;
  purpose: 'original' | 'reply' | 'news'; publicReason: string; thesis: { version: string; digest: string };
  claims: { id: string; text: string; sourceIds: string[] }[]; sources: { id: string; revision: string; digest: string; availableAt: string }[]; cutoffAt: string;
  sheet: SheetBasis | null; delta: BundleDelta; variants: BundleVariant[]; primary: 'x' | 'bluesky'; completeness: 'all-primary-parts';
  dueAt: number; expiresAt: number; rights: { version: string; digest: string }[];
  news: { candidateId: string; revision: number; metadataHash: string; textHash: string; contentDigest: string; sourceDigest: string; reviewDigest: string; expiresAt: number } | null;
  repair: { priorBundleHash: string; reason: string; preserve: { operationId: string; platform: 'x' | 'bluesky'; state: 'confirmed' | 'unknown' | 'needs-reconciliation'; receiptDigest: string | null }[] } | null;
};
export class BundleRefusal extends Error { readonly code: string; constructor(code: string) { super(code); this.code = code; } }
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value);
const time = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const positive = (value: unknown) => time(value) && value > 0;
const array = (rule: (value: unknown) => boolean, max = 100) => (value: unknown): boolean => Array.isArray(value) && value.length <= max && value.every(rule);
const reference = shape({ version: id, digest: hash });
const cell = shape({ sheetId: time, row: time, column: time, kind: oneOf('blank', 'text', 'number', 'percent', 'date-serial', 'boolean'), value: value => value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value), formula: value => value === null || text(value) });
const sheet = shape({ snapshotId: id, spreadsheetId: id, mappingVersion: id, mappingDigest: hash, schemaDigest: hash, contentFingerprint: hash, structureFingerprint: hash, actionDigest: hash, windowDigest: hash, observedAt: time, expiresAt: time, cells: array(cell) });
const target = (value: unknown) => shape({ kind: oneOf('original') })(value) || shape({ kind: oneOf('reply', 'quote'), id: text })(value);
const part = shape({ id, text: value => typeof value === 'string' && value.trim().length > 0 && Buffer.byteLength(value) <= 16000, media: array(shape({ sha256: hash, bytes: positive, mediaType: oneOf('image/png', 'video/mp4'), altText: text }), 4) });
const variant = shape({ platform: oneOf('x', 'bluesky'), accountId: id, mode: oneOf('api', 'manual'), target, parts: value => array(part, 25)(value) && Array.isArray(value) && value.length > 0 });
function validDelta(value: unknown): boolean {
  if (shape({ kind: oneOf('none') })(value) || shape({ kind: oneOf('intent'), intentDigest: hash })(value) || shape({ kind: oneOf('watch'), symbol: id, from: oneOf('absent', 'cold', 'hot'), to: oneOf('absent', 'cold', 'hot') })(value)) return true;
  if (!shape({ kind: oneOf('trade'), proposal: record })(value) || !record(value) || !record(value.proposal)) return false;
  const inputs = value.proposal.inputs;
  const hasKeys = (candidate: unknown, fields: string[]) => record(candidate) && exactKeys(candidate, fields);
  if (!record(inputs) || !hasKeys(inputs, ['policy', 'book', 'price', 'now', 'expectedFingerprint', 'side', 'requestedShares', 'sector', 'researchPlan']) || !shape({ thesisVersion: id, thesis: record })(inputs.researchPlan) || !record(inputs.book) || !hasKeys(inputs.book, ['snapshotId', 'fingerprint', 'mappingDigest', 'observedAt', 'expiresAt', 'currency', 'cash', 'actionDigest', 'actionIssues', 'positions']) || !Array.isArray(inputs.book.positions) || !inputs.book.positions.every(position => hasKeys(position, ['listingId', 'symbol', 'sector', 'quantity', 'mark', 'basis'])) || !record(inputs.price) || !hasKeys(inputs.price, ['status', 'hypothetical', 'listing', 'cutoffAt', 'session', 'referencePrice', 'currency', 'adjustments', 'evidence', 'calendarDigest', 'calendarSource', 'calendarExchange', 'binding']) || !hasKeys(inputs.price.listing, ['listingId', 'symbol', 'issuerId', 'exchange', 'currency', 'source', 'availableAt']) || !hasKeys(inputs.price.session, ['day', 'openAt', 'closeAt']) || !hasKeys(inputs.price.evidence, ['listingId', 'symbol', 'currency', 'session', 'price', 'priceAt', 'availableAt', 'observedAt', 'adjustments', 'source', 'sourceId', 'route'])) return false;
  try { const replayed: unknown = Reflect.apply(proposePaperTrade, undefined, [inputs]); return canonicalJson(replayed) === canonicalJson(value.proposal); } catch { return false; }
}
const bundle = shape({ schemaVersion: oneOf(1), bundleId: id, revisionId: id, revision: positive, ownerId: id, policyVersion: id, policyDigest: hash, purpose: oneOf('original', 'reply', 'news'), publicReason: text, thesis: reference,
  claims: array(shape({ id, text, sourceIds: array(id, 64) })), sources: array(shape({ id, revision: id, digest: hash, availableAt: instant }), 64), cutoffAt: instant,
  sheet: value => value === null || sheet(value), delta: validDelta, variants: value => array(variant, 2)(value) && Array.isArray(value) && value.length > 0, primary: oneOf('x', 'bluesky'), completeness: oneOf('all-primary-parts'), dueAt: time, expiresAt: time,
  rights: value => array(reference)(value) && Array.isArray(value) && value.length > 0,
  news: value => value === null || shape({ candidateId: id, revision: positive, metadataHash: hash, textHash: hash, contentDigest: hash, sourceDigest: hash, reviewDigest: hash, expiresAt: time })(value),
  repair: value => value === null || shape({ priorBundleHash: hash, reason: text, preserve: array(shape({ operationId: id, platform: oneOf('x', 'bluesky'), state: oneOf('confirmed', 'unknown', 'needs-reconciliation'), receiptDigest: value => value === null || hash(value) })) })(value),
});
function isBundle(value: unknown): value is ExactBundle { return bundle(value); }
export function validateBundle(value: unknown): ExactBundle {
  canonicalJson(value);
  if (!isBundle(value)) throw new BundleRefusal('bundle_shape_invalid');
  if (value.dueAt >= value.expiresAt || Date.parse(value.cutoffAt) > value.dueAt) throw new BundleRefusal('bundle_window_invalid');
  if (!value.variants.some(item => item.platform === value.primary) || new Set(value.variants.map(item => item.platform)).size !== value.variants.length) throw new BundleRefusal('primary_invalid');
  const sourceIds = new Set(value.sources.map(item => item.id));
  if (sourceIds.size !== value.sources.length || new Set(value.claims.map(item => item.id)).size !== value.claims.length || value.claims.some(item => item.sourceIds.length === 0 || item.sourceIds.some(sourceId => !sourceIds.has(sourceId))) || value.sources.some(item => item.availableAt > value.cutoffAt)) throw new BundleRefusal('source_binding_invalid');
  for (const item of value.variants) {
    if (new Set(item.parts.map(entry => entry.id)).size !== item.parts.length || item.platform === 'bluesky' && item.mode !== 'api') throw new BundleRefusal('variant_invalid');
    if (item.platform === 'x' && item.parts.some(entry => /(?:https?:\/\/|www\.)/iu.test(entry.text)) && item.mode !== 'manual') throw new BundleRefusal('x_url_requires_manual');
    if (value.purpose === 'reply' ? item.target.kind !== 'reply' : item.target.kind === 'reply') throw new BundleRefusal('publication_kind_mismatch');
  }
  if (value.delta.kind === 'trade' || value.delta.kind === 'watch') {
    if (!value.sheet || value.purpose !== 'original' || !value.sources.length || !value.claims.length || value.variants.some(item => item.target.kind !== 'original')) throw new BundleRefusal('reasoned_original_required');
    if (value.delta.kind === 'watch' && value.delta.from === value.delta.to) throw new BundleRefusal('watch_transition_invalid');
    if (value.delta.kind === 'trade') {
      const proposal = value.delta.proposal;
      if (proposal.inputs.researchPlan.thesisVersion !== value.thesis.version || digest(proposal.inputs.researchPlan.thesis) !== value.thesis.digest) throw new BundleRefusal('trade_research_plan_mismatch');
      if (proposal.cutoffAt !== value.cutoffAt || proposal.snapshot.id !== value.sheet.snapshotId || proposal.snapshot.fingerprint !== value.sheet.contentFingerprint || proposal.snapshot.mappingDigest !== value.sheet.mappingDigest || proposal.inputs.book.actionDigest !== value.sheet.actionDigest) throw new BundleRefusal('trade_basis_mismatch');
    }
  }
  if (value.sheet) {
    if (value.sheet.observedAt >= value.sheet.expiresAt || value.sheet.cells.length === 0 || new Set(value.sheet.cells.map(entry => `${entry.sheetId}:${entry.row}:${entry.column}`)).size !== value.sheet.cells.length) throw new BundleRefusal('sheet_basis_invalid');
    for (const entry of value.sheet.cells) {
      if ((entry.kind === 'blank' && entry.value !== null) || (entry.kind === 'text' && typeof entry.value !== 'string') || (entry.kind === 'boolean' && typeof entry.value !== 'boolean') || (['number', 'percent', 'date-serial'].includes(entry.kind) && typeof entry.value !== 'number')) throw new BundleRefusal('sheet_cell_type_invalid');
    }
  }
  if (value.purpose === 'news' ? !value.news : value.news !== null) throw new BundleRefusal('news_binding_required');
  if (value.news && (value.news.contentDigest !== newsContentDigest(value.news.metadataHash, value.news.textHash) || value.news.expiresAt < value.expiresAt)) throw new BundleRefusal('news_binding_invalid');
  // Return a detached JSON tree. Callers cannot change the canonical stored revision through aliases.
  return JSON.parse(canonicalJson(value));
}
export const bundleHash = (value: unknown): string => digest(validateBundle(value));
export function makeBundle(input: Omit<ExactBundle, 'primary' | 'completeness'> & { primary?: 'x' | 'bluesky' }): ExactBundle { return validateBundle({ ...input, primary: input.primary ?? 'x', completeness: 'all-primary-parts' }); }
