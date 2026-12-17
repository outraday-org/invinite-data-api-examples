import { DatabaseSync } from 'node:sqlite';
import { chmodSync, existsSync, lstatSync, realpathSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { canonicalJson, digest, instant, validatePolicy, record, exactKeys } from '../policy.ts';
import type { Policy } from '../policy.ts';
import { verify, createPublicKey } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import type { MembershipReceipt } from './records.ts';
import { MEMORY_LIMITS, ResearchRefusal, id, validateEntry } from './records.ts';
import type { Entry, Event, Thesis } from './records.ts';
import { lifecycleRefs, checkLifecycleEvidence } from './lifecycle.ts';
import type { LifecyclePlan } from './lifecycle.ts';

export type StoreIdentity = { researchUid: number; marketingUid: number };
export type Append = { id: string; entity: string; knownAt: string; decisionAt: string; data: Entry };
function validateAppend(input: Append): void {
  if (!record(input) || !exactKeys(input, ['id', 'entity', 'knownAt', 'decisionAt', 'data']) || !id(input.id) || !id(input.entity) || !instant(input.knownAt) || !instant(input.decisionAt) || input.knownAt > input.decisionAt) throw new ResearchRefusal('research_identity_or_time_invalid');
  validateEntry(input.data);
}
const stringOf = (value: unknown): string => { if (typeof value !== 'string') throw new ResearchRefusal('store_corrupt'); return value; };
const numberOf = (value: unknown): number => { if (typeof value !== 'number') throw new ResearchRefusal('store_corrupt'); return value; };
function inGit(folder: string): boolean { for (let current = folder;; current = dirname(current)) { if (existsSync(resolve(current, '.git'))) return true; if (current === dirname(current)) return false; } }
/** Only the research OS user may construct this service. Never give it to marketing. */
export class ResearchStore {
  #db: DatabaseSync;
  #receiptKey: KeyObject | null;
  #clock: () => string;
  #verifyLabReceipt: ((reference: NonNullable<LifecyclePlan['entry']['labReceipt']>) => boolean) | null;
  constructor(path: string, identity: StoreIdentity, receiptPublicKey?: string, clock: () => string = () => new Date().toISOString(), verifyLabReceipt: ((reference: NonNullable<LifecyclePlan['entry']['labReceipt']>) => boolean) | null = null) {
    this.#verifyLabReceipt = verifyLabReceipt;
    this.#clock = clock;
    this.#receiptKey = receiptPublicKey ? createPublicKey(receiptPublicKey) : null;
    if (this.#receiptKey && this.#receiptKey.asymmetricKeyType !== 'ed25519') throw new ResearchRefusal('receipt_key_invalid');
    const uid = process.getuid?.();
    if (uid === undefined || uid !== identity.researchUid || identity.researchUid === identity.marketingUid) throw new ResearchRefusal('research_process_identity_required');
    if (process.versions.node !== '24.19.0' || !isAbsolute(path)) throw new ResearchRefusal('research_runtime_or_path_invalid');
    const parent = dirname(path);
    const info = lstatSync(parent);
    if (realpathSync(parent) !== parent || !info.isDirectory() || info.uid !== uid || (info.mode & 0o777) !== 0o700 || inGit(parent)) throw new ResearchRefusal('research_private_mount_required');
    if (existsSync(path)) { const file = lstatSync(path); if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || file.uid !== uid || (file.mode & 0o777) !== 0o600) throw new ResearchRefusal('research_file_permissions'); }
    this.#db = new DatabaseSync(path, { timeout: 250, enableForeignKeyConstraints: true });
    chmodSync(path, 0o600);
    try {
      if (this.#db.prepare('SELECT sqlite_version() AS v').get()?.v !== '3.53.3') throw new ResearchRefusal('research_sqlite_unsupported');
      this.#db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON');
      if (this.#db.prepare('PRAGMA journal_mode').get()?.journal_mode !== 'wal' || this.#db.prepare('PRAGMA synchronous').get()?.synchronous !== 2) throw new ResearchRefusal('research_durability_unavailable');
      this.transaction(() => { const version = numberOf(this.#db.prepare('PRAGMA user_version').get()?.user_version); if (version > 1) throw new ResearchRefusal('research_schema_newer'); if (version === 0) { this.#db.exec(readFileSync(new URL('./migrations/001-initial.sql', import.meta.url), 'utf8')); this.#db.exec('PRAGMA user_version=1'); } });
    } catch (error) { this.#db.close(); throw error; }
  }
  close() { this.#db.close(); }
  private transaction<T>(work: () => T): T {
    this.#db.exec('BEGIN IMMEDIATE');
    try { const result = work(); this.#db.exec('COMMIT'); return result; } catch (error) { try { this.#db.exec('ROLLBACK'); } catch { /* Preserve original failure. */ } throw error; }
  }
  watermark(): number { return numberOf(this.#db.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM events').get()?.n); }
  get(eventId: string): Event | null {
    if (!id(eventId)) throw new ResearchRefusal('research_id_invalid');
    const row = this.#db.prepare('SELECT * FROM events WHERE id=?').get(eventId); if (!row) return null;
    const data: Entry = JSON.parse(stringOf(row.data)); validateEntry(data);
    return { seq: numberOf(row.seq), id: stringOf(row.id), entity: stringOf(row.entity), knownAt: stringOf(row.known_at), recordedAt: stringOf(row.recorded_at), decisionAt: stringOf(row.decision_at), data };
  }
  head(entity: string): string | null { const row = this.#db.prepare('SELECT version FROM heads WHERE entity=?').get(entity); return row ? stringOf(row.version) : null; }
  private insert(input: Append): Event {
    validateAppend(input);
    const previous = this.get(input.id);
    if (previous) { const { seq: ignored, recordedAt: ignoredRecorded, ...existing } = previous; if (digest(existing) !== digest(input)) throw new ResearchRefusal('research_id_conflict'); return previous; }
    const data = input.data;
    const links = data.kind === 'claim' ? [...data.sources, ...data.lineage, ...(data.supersedes ? [data.supersedes] : [])] : data.kind === 'thesis' ? [...data.support, ...data.counter, ...data.expectations, ...data.questions, ...data.invalidations, ...data.catalysts, ...(data.lifecycle ? data.lifecycle.flatMap(lifecycleRefs) : []), ...(data.basis ? [data.basis] : [])] : data.kind === 'watchProposal' ? data.evidence : data.kind === 'source' && data.supersedes ? [data.supersedes] : [];
    for (const link of links) { const target = this.get(link); if (!target || target.entity !== input.entity || target.knownAt > input.decisionAt || target.decisionAt > input.decisionAt) throw new ResearchRefusal('research_basis_missing_or_future'); }
    if (data.kind === 'source' && (data.issuer !== input.entity || data.publicAt > data.observedAt || data.observedAt > input.knownAt || (data.availableAt !== null && (data.availableAt < data.publicAt || data.availableAt > data.observedAt)))) throw new ResearchRefusal('source_temporal_identity_invalid');
    if (data.kind === 'source' && data.supersedes) { const priorVintage = this.get(data.supersedes)?.data; if (priorVintage?.kind !== 'source' || priorVintage.vintage === data.vintage || priorVintage.provider !== data.provider || priorVintage.providerEntityId !== data.providerEntityId) throw new ResearchRefusal('source_vintage_invalid'); }
    if (data.kind === 'claim') {
      if (data.supersedes && this.get(data.supersedes)?.data.kind !== 'claim') throw new ResearchRefusal('claim_supersession_invalid');
      if (data.sources.some(sourceId => this.get(sourceId)?.data.kind !== 'source') || data.lineage.some(claimId => this.get(claimId)?.data.kind !== 'claim')) throw new ResearchRefusal('claim_source_missing');
      if (data.listing) { const listing = this.#db.prepare('SELECT entity FROM listings WHERE id=?').get(data.listing); if (listing?.entity !== input.entity) throw new ResearchRefusal('listing_identity_invalid'); }
    }
    if (data.kind === 'publicPost' && data.publishedAt > input.knownAt) throw new ResearchRefusal('publication_not_yet_known');
    const recordedAt = this.#clock();
    if (!instant(recordedAt) || input.knownAt > recordedAt || input.decisionAt > recordedAt) throw new ResearchRefusal('research_future_record');
    this.#db.prepare('INSERT INTO events(id,entity,known_at,recorded_at,decision_at,data) VALUES(?,?,?,?,?,?)').run(input.id, input.entity, input.knownAt, recordedAt, input.decisionAt, canonicalJson(data));
    return this.get(input.id)!;
  }
  appendEvidence(inputs: Append[]): Event[] {
    if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > MEMORY_LIMITS.batch || Buffer.byteLength(canonicalJson(inputs)) > 128_000 || inputs.some(input => { validateAppend(input); return input.data.kind === 'thesis' || input.data.kind === 'membershipReceipt'; })) throw new ResearchRefusal('evidence_batch_invalid');
    return this.transaction(() => inputs.map(input => this.insert(input)));
  }
  registerListing(listing: string, entity: string, providerMapping: string) {
    if (!id(listing) || !id(entity) || !providerMapping.trim() || providerMapping.length > 2000) throw new ResearchRefusal('listing_identity_invalid');
    this.transaction(() => { const prior = this.#db.prepare('SELECT entity,mapping FROM listings WHERE id=?').get(listing); if (prior && (prior.entity !== entity || prior.mapping !== providerMapping)) throw new ResearchRefusal('listing_identity_conflict'); this.#db.prepare('INSERT OR IGNORE INTO listings VALUES(?,?,?)').run(listing, entity, providerMapping); });
  }
  proposal(candidateId: string): string | null { const row = this.#db.prepare('SELECT data FROM candidates WHERE id=?').get(candidateId); return row ? stringOf(row.data) : null; }
  assertEvidenceAt(entity: string, references: readonly string[], cutoffAt: string): void {
    if (!instant(cutoffAt)) throw new ResearchRefusal('research_cutoff_invalid');
    const pending = [...references]; const seen = new Set<string>();
    while (pending.length) {
      const reference = pending.pop()!;
      if (seen.has(reference)) continue;
      seen.add(reference);
      if (seen.size > 256) throw new ResearchRefusal('research_provenance_budget');
      const evidence = this.get(reference);
      if (!evidence || evidence.entity !== entity) throw new ResearchRefusal('research_basis_missing_or_future');
      if (evidence.data.kind === 'source' && (evidence.data.availableAt === null || evidence.data.availableAt > cutoffAt)) throw new ResearchRefusal('research_source_availability_unverified');
      if (evidence.data.kind === 'claim') pending.push(...evidence.data.sources, ...evidence.data.lineage);
    }
  }
  commit(input: Append & { data: Thesis }, policy: Policy): Event {
    validateAppend(input);
    const encoded = canonicalJson(input);
    this.transaction(() => { const priorProposal = this.proposal(input.id); if (priorProposal !== null && priorProposal !== encoded) throw new ResearchRefusal('research_id_conflict'); this.#db.prepare('INSERT OR IGNORE INTO candidates VALUES(?,?)').run(input.id, encoded); });
    if (validatePolicy(policy, Date.parse(input.decisionAt)).length) throw new ResearchRefusal('research_policy_invalid');
    const policyDigest = digest(policy);
    return this.transaction(() => {
      const prior = this.get(input.id); if (prior) { const { seq: ignored, recordedAt: ignoredRecorded, ...existing } = prior; if (digest(existing) !== digest(input)) throw new ResearchRefusal('research_id_conflict'); return prior; }
      if (input.data.policyDigest !== policyDigest) throw new ResearchRefusal('research_policy_moved');
      if (this.head(input.entity) !== input.data.basis) throw new ResearchRefusal('thesis_basis_moved');
      for (const lifecycle of input.data.lifecycle ?? []) {
        const listing = this.#db.prepare('SELECT entity FROM listings WHERE id=?').get(lifecycle.listingId);
        if (listing?.entity !== input.entity) throw new ResearchRefusal('listing_identity_invalid');
        checkLifecycleEvidence(lifecycle, input.entity, input.decisionAt, reference => this.get(reference), this.#verifyLabReceipt);
        const comparison = lifecycle.earnings?.comparison;
        if (comparison) {
          const basisEvent = input.data.basis ? this.get(input.data.basis) : null;
          const previousReview = basisEvent?.data.kind === 'thesis' ? basisEvent.data.lifecycle?.find(plan => plan.listingId === lifecycle.listingId) : null;
          if (comparison.priorThesisId !== input.data.basis && previousReview?.earnings?.comparison?.priorThesisId !== comparison.priorThesisId) throw new ResearchRefusal('earnings_prior_plan_moved');
        }
      }
      this.assertEvidenceAt(input.entity, [...input.data.support, ...input.data.counter, ...input.data.expectations, ...input.data.questions, ...input.data.invalidations, ...input.data.catalysts, ...(input.data.lifecycle ? input.data.lifecycle.flatMap(lifecycleRefs) : [])], input.decisionAt);
      const result = this.insert(input);
      for (const reference of [...input.data.support, ...input.data.counter, ...input.data.expectations, ...input.data.questions, ...input.data.invalidations, ...input.data.catalysts]) if (this.get(reference)?.data.kind !== 'claim') throw new ResearchRefusal('thesis_claim_required');
      this.#db.prepare('INSERT INTO heads VALUES(?,?) ON CONFLICT(entity) DO UPDATE SET version=excluded.version').run(input.entity, input.id);
      return result;
    });
  }
  history(entity: string, cutoff: string, watermark: number, after = 0, limit = MEMORY_LIMITS.page): { events: Event[]; omitted: number; next: number | null } {
    if (!id(entity) || !instant(cutoff) || ![watermark, after, limit].every(Number.isSafeInteger) || watermark < 0 || watermark > this.watermark() || after < 0 || limit < 1 || limit > MEMORY_LIMITS.page) throw new ResearchRefusal('history_bounds_invalid');
    const rows = this.#db.prepare('SELECT id FROM events WHERE entity=? AND seq>? AND seq<=? AND known_at<=? AND decision_at<=? AND recorded_at<=? ORDER BY seq LIMIT ?').all(entity, after, watermark, cutoff, cutoff, cutoff, limit);
    const events = rows.map(row => this.get(stringOf(row.id))!);
    const last = events.at(-1)?.seq ?? after;
    const omitted = numberOf(this.#db.prepare('SELECT COUNT(*) AS n FROM events WHERE entity=? AND seq>? AND seq<=? AND known_at<=? AND decision_at<=? AND recorded_at<=?').get(entity, last, watermark, cutoff, cutoff, cutoff)?.n);
    return { events, omitted, next: omitted ? last : null };
  }
  recentSources(entity: string, cutoff: string, watermark: number, limit: number): Event[] {
    // Reuse the same bounds as paginated history; source bodies are never read here.
    this.history(entity, cutoff, watermark, 0, 1);
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > MEMORY_LIMITS.refs) throw new ResearchRefusal('source_bounds_invalid');
    return this.#db.prepare("SELECT id FROM events WHERE entity=? AND seq<=? AND known_at<=? AND decision_at<=? AND recorded_at<=? AND json_extract(data,'$.kind')='source' ORDER BY seq DESC LIMIT ?").all(entity, watermark, cutoff, cutoff, cutoff, limit).map(row => this.get(stringOf(row.id))!);
  }
  observeReconciledMembership(input: Append & { data: MembershipReceipt }, signature: string): Event {
    // Key provisioning is the service operator's responsibility, never a request field.
    if (!this.#receiptKey || typeof signature !== 'string' || signature.length > 256 || !verify(null, Buffer.from(canonicalJson(input)), this.#receiptKey, Buffer.from(signature, 'base64'))) throw new ResearchRefusal('reconciled_executor_receipt_required');
    return this.transaction(() => this.insert(input));
  }
  retainExcerpt(sourceId: string, body: string, expiresAt: string, retentionGrant: string) {
    const now = this.#clock();
    if (this.get(sourceId)?.data.kind !== 'source' || typeof body !== 'string' || Buffer.byteLength(body) > MEMORY_LIMITS.excerptBytes || !id(retentionGrant) || !instant(expiresAt) || !instant(now) || expiresAt <= now) throw new ResearchRefusal('excerpt_rights_invalid');
    this.transaction(() => this.#db.prepare('INSERT INTO payloads VALUES(?,?,?,?,?) ON CONFLICT(source) DO UPDATE SET body=excluded.body,expires=excluded.expires,grant_ref=excluded.grant_ref,tombstone=0').run(sourceId, body, expiresAt, retentionGrant, 0));
  }
  excerpt(sourceId: string): { body: string | null; replayable: boolean } {
    this.purge();
    const row = this.#db.prepare('SELECT body FROM payloads WHERE source=?').get(sourceId); return { body: typeof row?.body === 'string' ? row.body : null, replayable: typeof row?.body === 'string' };
  }
  purge(): number {
    const now = this.#clock();
    if (!instant(now)) throw new ResearchRefusal('time_invalid');
    const count = this.transaction(() => { const result = this.#db.prepare('UPDATE payloads SET body=NULL,tombstone=1 WHERE expires<=? AND tombstone=0').run(now); return Number(result.changes); });
    const checkpoint = this.#db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    if (checkpoint?.busy !== 0) throw new ResearchRefusal('payload_purge_checkpoint_busy');
    return count;
  }
}
